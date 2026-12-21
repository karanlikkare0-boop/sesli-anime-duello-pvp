#!/usr/bin/env node
// Sesli Anime Düello - 1v1 oda kodlu WebSocket röle sunucusu (bağımlılık: ws)
// Protokol (kontrol mesajları = JSON metin çerçevesi, oyun/ses = ikili çerçeve, olduğu gibi karşı tarafa aktarılır):
//   İstemci -> Sunucu : {"t":"create"}                      -> {"t":"created","code":"1234","rol":"host"}
//                       {"t":"join","code":"1234"}          -> {"t":"joined","code":"1234","rol":"guest"} ; host'a {"t":"peer_joined"}
//                       {"t":"ping","ts":...}               -> {"t":"pong","ts":...}
//                       ikili çerçeve (0x53 durum / 0x56 ses / başka) -> karşı eşe aynen
//                       JSON ama kontrol olmayan metin      -> karşı eşe aynen
//   Sunucu -> İstemci : {"t":"peer_left"} (eş ayrıldı, oda host için açık kalır), {"t":"error","code":"..."}
// Sağlık: GET /health -> {"ok":true,"rooms":N,"clients":M}
"use strict";
const http = require("http");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = Number(process.env.PORT || process.env.SERVER_PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const MAX_FRAME = 16 * 1024;          // ses paketi ~160-320 B, durum 26 B; kötüye kullanımı sınırla
const ROOM_IDLE_MS = 10 * 60 * 1000;  // host beklerken boş oda ömrü
const HEARTBEAT_MS = 25 * 1000;
const MAX_ROOMS = 5000;

const rooms = new Map(); // code -> { code, host, guest, touched }

function send(ws, obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function other(room, ws) { return room.host === ws ? room.guest : room.host; }

function newCode() {
  for (let i = 0; i < 50; i++) {
    const c = String(crypto.randomInt(1000, 10000));
    if (!rooms.has(c)) return c;
  }
  return null;
}

function leaveRoom(ws) {
  const code = ws.roomCode;
  if (!code) return;
  ws.roomCode = null;
  const room = rooms.get(code);
  if (!room) return;
  if (room.host === ws) {
    // host ayrıldı: oda kapanır
    if (room.guest) { room.guest.roomCode = null; send(room.guest, { t: "room_closed", code }); }
    rooms.delete(code);
  } else if (room.guest === ws) {
    room.guest = null;
    room.touched = Date.now();
    send(room.host, { t: "peer_left", code });
  }
}

const server = http.createServer((req, res) => {
  if (req.url === "/health" || req.url === "/") {
    res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
    res.end(JSON.stringify({ ok: true, service: "sad-pvp-relay", rooms: rooms.size, clients: wss.clients.size, uptimeSec: Math.round(process.uptime()) }));
    return;
  }
  res.writeHead(404); res.end();
});

const wss = new WebSocketServer({ server, maxPayload: MAX_FRAME });

wss.on("connection", (ws) => {
  ws.isAlive = true;
  ws.roomCode = null;
  ws.on("pong", () => { ws.isAlive = true; });

  ws.on("message", (data, isBinary) => {
    if (isBinary) {
      const room = rooms.get(ws.roomCode);
      if (!room) return send(ws, { t: "error", code: "not_in_room" });
      const peer = other(room, ws);
      room.touched = Date.now();
      if (peer && peer.readyState === 1) peer.send(data, { binary: true });
      return;
    }
    const text = data.toString("utf8");
    let msg = null;
    try { msg = JSON.parse(text); } catch { msg = null; }
    const isControl = msg && typeof msg === "object" && ["create", "join", "ping", "leave"].includes(msg.t);
    if (!isControl) {
      // kontrol olmayan metin çerçevesi: oyun verisi olarak aktar
      const room = rooms.get(ws.roomCode);
      if (!room) return send(ws, { t: "error", code: "not_in_room" });
      const peer = other(room, ws);
      room.touched = Date.now();
      if (peer && peer.readyState === 1) peer.send(text);
      return;
    }
    if (msg.t === "ping") return send(ws, { t: "pong", ts: msg.ts });
    if (msg.t === "leave") { leaveRoom(ws); return send(ws, { t: "left" }); }
    if (msg.t === "create") {
      if (ws.roomCode) leaveRoom(ws);
      if (rooms.size >= MAX_ROOMS) return send(ws, { t: "error", code: "server_full" });
      const code = newCode();
      if (!code) return send(ws, { t: "error", code: "server_full" });
      rooms.set(code, { code, host: ws, guest: null, touched: Date.now() });
      ws.roomCode = code;
      return send(ws, { t: "created", code, rol: "host" });
    }
    if (msg.t === "join") {
      const code = String(msg.code || "").replace(/\D/g, "");
      const room = rooms.get(code);
      if (!room) return send(ws, { t: "error", code: "room_not_found" });
      if (room.host === ws) return send(ws, { t: "error", code: "own_room" });
      if (room.guest && room.guest.readyState === 1) return send(ws, { t: "error", code: "room_full" });
      if (ws.roomCode) leaveRoom(ws);
      room.guest = ws;
      room.touched = Date.now();
      ws.roomCode = code;
      send(ws, { t: "joined", code, rol: "guest" });
      send(room.host, { t: "peer_joined", code });
      return;
    }
  });

  ws.on("close", () => leaveRoom(ws));
  ws.on("error", () => {});
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (room.host.readyState !== 1) { rooms.delete(code); continue; }
    if (!room.guest && now - room.touched > ROOM_IDLE_MS) {
      room.host.roomCode = null;
      send(room.host, { t: "room_closed", code, reason: "idle" });
      rooms.delete(code);
    }
  }
}, HEARTBEAT_MS).unref();

server.listen(PORT, HOST, () => console.log("[sad-pvp-relay] listening on " + HOST + ":" + PORT));
