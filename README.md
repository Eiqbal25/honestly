# Honestly

Honesty games for two phones: open a room, share the 6-character code or link, play.
Plain HTML/CSS/JS with no build step. Edit `questions.js` to change the questions.

Phones sync through public MQTT brokers. Everything sent is encrypted with a key derived from the room code,
so anyone who has the code can read the room. `mqtt.min.js` is MQTT.js 5.10.1 (MIT).
