const path = require('path');
const express = require('express');
const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

// Serves your existing Capacitor www/ folder directly
app.use(express.static(path.join(__dirname, 'www')));
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'www', 'index.html'));
});

const rooms = new Map();
const makeCode = () => crypto.randomBytes(2).toString('hex').toUpperCase(); // e.g. 4F9A

function broadcastLobby(room) {
  io.to(room.code).emit('LOBBY_UPDATE', {
    code: room.code,
    started: room.started,
    players: room.players.map((p, seat) => ({
      seat,
      name: p.name,
      connected: p.connected,
      isHost: seat === 0
    }))
  });
}

io.on('connection', (socket) => {
  let currentCode = null;
  let mySession = null;

  socket.on('CREATE_ROOM', ({ name, deckMode = 'classic' }) => {
    const code = makeCode();
    mySession = crypto.randomUUID();
    const room = {
      code,
      started: false,
      deckMode,
      players: [{
        sessionId: mySession,
        socketId: socket.id,
        name: String(name || 'Host').slice(0, 20),
        connected: true
      }]
    };
    rooms.set(code, room);
    currentCode = code;
    socket.join(code);
    socket.emit('ROOM_JOINED', { code, sessionId: mySession, seat: 0 });
    broadcastLobby(room);
  });

  socket.on('JOIN_ROOM', ({ code, name, sessionId }) => {
    const room = rooms.get(String(code || '').toUpperCase().trim());
    if (!room) return socket.emit('ROOM_ERR', 'Room not found');

    let p = sessionId ? room.players.find(x => x.sessionId === sessionId) : null;
    if (p) {
      p.socketId = socket.id;
      p.connected = true;
      mySession = p.sessionId;
    } else {
      if (room.players.length >= 10) return socket.emit('ROOM_ERR', 'Room full');
      mySession = crypto.randomUUID();
      p = {
        sessionId: mySession,
        socketId: socket.id,
        name: String(name || `Player ${room.players.length + 1}`).slice(0, 20),
        connected: true
      };
      room.players.push(p);
    }
    currentCode = room.code;
    socket.join(room.code);
    socket.emit('ROOM_JOINED', { code: room.code, sessionId: mySession, seat: room.players.indexOf(p) });
    broadcastLobby(room);
  });

  socket.on('GAME_ACTION', (payload) => {
    if (!currentCode) return;
    socket.to(currentCode).emit('GAME_ACTION', payload);
  });

  socket.on('SEND_EMOJI', ({ icon }) => {
    const room = rooms.get(currentCode);
    if (!room) return;
    const seat = room.players.findIndex(p => p.sessionId === mySession);
    if (seat >= 0) io.to(room.code).emit('EMOJI_BURST', { seat, icon });
  });

  socket.on('disconnect', () => {
    const room = rooms.get(currentCode);
    if (!room) return;
    const p = room.players.find(x => x.sessionId === mySession);
    if (p) {
      p.connected = false;
      p.socketId = null;
      broadcastLobby(room);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`MR. UNO running at http://localhost:${PORT}`));
