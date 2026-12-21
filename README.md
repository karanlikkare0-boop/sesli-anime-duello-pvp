# Sesli Anime Düello – PvP oda kodlu WebSocket röle

- `server.js`  : röle (Node 18+, tek bağımlılık `ws`). Port: PORT / SERVER_PORT / 8787. Sağlık: GET /health
- `test_istemci.js <ws://|wss://url>` : iki sahte istemciyle uçtan uca test (15 kontrol)
- `package.json` : `npm start`

## Protokol
Kontrol = JSON metin çerçevesi:
- `{"t":"create"}` → `{"t":"created","code":"1234","rol":"host"}`
- `{"t":"join","code":"1234"}` → katılana `{"t":"joined",...}`, host'a `{"t":"peer_joined"}`
- hatalar: `room_not_found`, `room_full`, `own_room`, `not_in_room`, `server_full`
- `{"t":"ping"}` → `{"t":"pong"}`; `{"t":"leave"}`
- misafir ayrılırsa host `{"t":"peer_left"}` alır, oda aynı kodla açık kalır (10 dk boşta kalırsa kapanır); host ayrılırsa misafir `{"t":"room_closed"}` alır.
Oyun/ses = ikili çerçeve, olduğu gibi karşı eşe aktarılır:
- `0x53` + x,z,rotY,can,enerji (float32 LE) + olaySeq (uint32) + yetenek (sbyte) = 26 bayt, 20 Hz
- `0x56` + 8 kHz u-law ses (20 ms = 160 bayt)
Kontrol olmayan JSON metin çerçeveleri de aktarılır. En büyük çerçeve 16 KB.

## Geçici genel adres (bu kutu üzerinde, kalıcı değil)
cloudflared hızlı tünel (`--protocol http2` şart; QUIC/UDP bu kutuda zaman aşımına uğruyor):
`cloudflared tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:8787`
Adres her yeniden başlatmada değişir; kutu/süreç kapanınca düşer.

## Unity tarafı (yapılacak)
AgDuello1v1 şu an UDP + IP ile çalışıyor; internet/NAT için ClientWebSocket'e geçirilmeli, "Oda Kur" → create, "Koda Katıl" → join.
