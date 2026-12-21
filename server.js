'use strict';

const path = require('path');
const express = require('express');
const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  transports: ['websocket', 'polling']
});

app.use(express.static(path.join(__dirname, 'www')));
app.get('/health', (_req, res) => res.status(200).json({ ok: true }));
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'www', 'index.html'));
});

const rooms = new Map();
const MAX_PLAYERS = 10;

function makeCode() {
  let code = '';
  do {
    code = crypto.randomBytes(2).toString('hex').toUpperCase();
  } while (rooms.has(code));
  return code;
}

function cleanName(raw, fallback) {
  const s = String(raw || '').trim().slice(0, 20);
  return s || fallback;
}

function cleanMode(raw) {
  return raw === 'minecraft' ? 'minecraft' : 'classic';
}

function broadcastLobby(room) {
  io.to(room.code).emit('LOBBY_UPDATE', {
    code: room.code,
    started: room.started,
    deckMode: room.deckMode,
    players: room.players.map((p, seat) => ({
      seat,
      name: p.name,
      connected: p.connected,
      isHost: seat === 0
    }))
  });
}

function markDisconnected(room, socketId) {
  if (!room) return;
  const p = room.players.find((x) => x.socketId === socketId);
  if (!p) return;
  p.connected = false;
  p.socketId = null;
  broadcastLobby(room);
  if (!room.players.some((x) => x.connected) && !room.cleanupTimer) {
    room.cleanupTimer = setTimeout(() => {
      if (!room.players.some((x) => x.connected)) rooms.delete(room.code);
    }, 10 * 60 * 1000);
  }
}

io.on('connection', (socket) => {
  let currentCode = null;
  let mySession = null;

  socket.on('CREATE_ROOM', ({ name, deckMode = 'classic' } = {}) => {
    if (currentCode) {
      socket.leave(currentCode);
      markDisconnected(rooms.get(currentCode), socket.id);
    }

    const code = makeCode();
    mySession = crypto.randomUUID();
    const room = {
      code,
      started: false,
      deckMode: cleanMode(deckMode),
      lastGameState: null,
      cleanupTimer: null,
      players: [{
        sessionId: mySession,
        socketId: socket.id,
        name: cleanName(name, 'Host'),
        connected: true
      }]
    };
    rooms.set(code, room);
    currentCode = code;
    socket.join(code);
    socket.emit('ROOM_JOINED', { code, sessionId: mySession, seat: 0 });
    broadcastLobby(room);
  });

  socket.on('JOIN_ROOM', ({ code, name, sessionId } = {}) => {
    const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const room = rooms.get(clean);
    if (!room) return socket.emit('ROOM_ERR', 'Room not found');

    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
      room.cleanupTimer = null;
    }

    let p = sessionId ? room.players.find((x) => x.sessionId === sessionId) : null;
    if (p) {
      const oldSocketId = p.socketId;
      p.socketId = socket.id;
      p.connected = true;
      if (name) p.name = cleanName(name, p.name);
      mySession = p.sessionId;
      if (oldSocketId && oldSocketId !== socket.id) {
        const oldSock = io.sockets.sockets.get(oldSocketId);
        if (oldSock) oldSock.disconnect(true);
      }
    } else {
      if (room.started) return socket.emit('ROOM_ERR', 'Match already started');
      if (room.players.length >= MAX_PLAYERS) return socket.emit('ROOM_ERR', 'Room full');
      mySession = crypto.randomUUID();
      p = {
        sessionId: mySession,
        socketId: socket.id,
        name: cleanName(name, `Player ${room.players.length + 1}`),
        connected: true
      };
      room.players.push(p);
    }

    if (currentCode && currentCode !== room.code) {
      socket.leave(currentCode);
      markDisconnected(rooms.get(currentCode), socket.id);
    }

    currentCode = room.code;
    socket.join(room.code);
    const seat = room.players.indexOf(p);
    socket.emit('ROOM_JOINED', { code: room.code, sessionId: mySession, seat });
    broadcastLobby(room);

    if (room.started && room.lastGameState) {
      socket.emit('GAME_ACTION', {
        type: 'STATE_SYNC',
        seat: 0,
        code: room.code,
        state: room.lastGameState
      });
    }
  });

  socket.on('GAME_ACTION', (payload = {}) => {
    if (!currentCode) return;
    const room = rooms.get(currentCode);
    if (!room) return;
    const seat = room.players.findIndex((p) => p.sessionId === mySession);
    if (seat < 0) return;

    const action = { ...payload, code: room.code, seat };

    if (action.type === 'START_GAME') {
      if (seat !== 0) return socket.emit('ROOM_ERR', 'Only the host can start the game');
      if (room.players.length < 2) return socket.emit('ROOM_ERR', 'Need at least 2 players to start');
      room.started = true;
      room.lastGameState = null;
      if (action.deckMode) room.deckMode = cleanMode(action.deckMode);
      // Host triggers gameStarted locally in net.js; send to other players only.
      socket.to(room.code).emit('GAME_ACTION', action);
      broadcastLobby(room);
      return;
    }

    if (action.type === 'STATE_SYNC' && action.state) {
      room.lastGameState = action.state;
    }

    if (action.type === 'REQUEST_SYNC') {
      if (room.lastGameState) {
        socket.emit('GAME_ACTION', {
          type: 'STATE_SYNC',
          seat: 0,
          code: room.code,
          state: room.lastGameState
        });
      } else {
        const host = room.players[0];
        if (host && host.socketId && host.socketId !== socket.id) {
          io.to(host.socketId).emit('GAME_ACTION', action);
        }
      }
      return;
    }

    socket.to(room.code).emit('GAME_ACTION', action);
  });

  socket.on('SEND_EMOJI', ({ icon } = {}) => {
    const room = rooms.get(currentCode);
    if (!room) return;
    const seat = room.players.findIndex((p) => p.sessionId === mySession);
    const cleanIcon = String(icon || '').slice(0, 12);
    if (seat >= 0 && cleanIcon) {
      io.to(room.code).emit('EMOJI_BURST', { seat, icon: cleanIcon });
    }
  });

  socket.on('disconnect', () => {
    markDisconnected(rooms.get(currentCode), socket.id);
  });
});

const PORT = Number(process.env.PORT || 3000);
server.listen(PORT, () => console.log(`MR. UNO running on http://localhost:${PORT}`));
