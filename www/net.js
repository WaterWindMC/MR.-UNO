/* =====================================================================
   MR. UNO — net.js (Socket.IO Client + Pluggable Transport Layer)
   Put inside: www/net.js (loaded after /socket.io/socket.io.js & icons.js)
   Offline-safe: Play vs AI and Pass & Play keep working when disconnected.
   ===================================================================== */
(() => {
  'use strict';

  const PREFS_KEY = 'mr_uno_v5_data';
  const SERVER_KEY = 'mr_uno_server_url';
  const NAME_KEY = 'mr_uno_net_name';

  // Edit these if your server.js uses a hosted URL or different event names.
  const CONFIG = {
    serverUrl: (() => {
      try { return (localStorage.getItem(SERVER_KEY) || '').trim(); } catch (e) { return ''; }
    })(),
    events: {
      // Client -> Server
      createRoom: 'CREATE_ROOM',
      joinRoom:   'JOIN_ROOM',
      leaveRoom:  'LEAVE_ROOM',
      startGame:  'START_GAME',
      playCard:   'PLAY_CARD',
      drawCard:   'DRAW_CARD',
      passTurn:   'PASS_TURN',
      callUno:    'CALL_UNO',
      catchUno:   'CATCH_UNO',
      challenge:  'CHALLENGE',
      sendEmoji:  'SEND_EMOJI',
      // Server -> Client
      roomUpdate:  'ROOM_UPDATE',
      gameStarted: 'GAME_STARTED',
      stateUpdate: 'STATE_UPDATE',
      gameOver:    'GAME_OVER',
      emoji:       'EMOJI_RECEIVED',
      error:       'ERROR_MSG'
    }
  };

  const TXT = {
    en: {
      onlineBtn: 'ONLINE MULTIPLAYER', modalTitle: 'Online Lobby',
      statusOff: 'Offline', statusConn: 'Connecting...', statusOn: 'Connected',
      statusNoLib: 'Socket.IO not loaded (offline mode)',
      nameLbl: 'Your Name', namePh: 'Player',
      serverLbl: 'Server URL (optional)', serverPh: 'Same server (leave blank)',
      roomLbl: 'Room Code', roomPh: 'e.g. AB12',
      createBtn: 'CREATE ROOM', joinBtn: 'JOIN',
      playersHdr: 'Players in Room', hostTag: 'HOST', youTag: 'YOU',
      copyBtn: 'COPY', copied: 'Copied!',
      startBtn: 'START GAME', leaveBtn: 'LEAVE',
      waitHost: 'Waiting for host to start...',
      needName: 'Enter your name first.', needCode: 'Enter a room code.',
      need2: 'Need at least 2 players to start.', close: 'Close',
      emojiHdr: 'Quick Reactions', connErr: 'Could not reach server.',
      matchLive: 'Match started! Room {c}'
    },
    fr: {
      onlineBtn: 'MULTIJOUEUR EN LIGNE', modalTitle: 'Salon en ligne',
      statusOff: 'Hors ligne', statusConn: 'Connexion...', statusOn: 'Connecté',
      statusNoLib: 'Socket.IO absent (mode hors ligne)',
      nameLbl: 'Ton pseudo', namePh: 'Joueur',
      serverLbl: 'URL du serveur (optionnel)', serverPh: 'Même serveur (laisser vide)',
      roomLbl: 'Code du salon', roomPh: 'ex: AB12',
      createBtn: 'CRÉER UN SALON', joinBtn: 'REJOINDRE',
      playersHdr: 'Joueurs dans le salon', hostTag: 'HÔTE', youTag: 'TOI',
      copyBtn: 'COPIER', copied: 'Copié !',
      startBtn: 'LANCER LA PARTIE', leaveBtn: 'QUITTER',
      waitHost: "En attente de l'hôte...",
      needName: 'Entre ton pseudo.', needCode: 'Entre un code de salon.',
      need2: 'Il faut au moins 2 joueurs.', close: 'Fermer',
      emojiHdr: 'Réactions rapides', connErr: 'Serveur inaccessible.',
      matchLive: 'Partie lancée ! Salon {c}'
    }
  };

  const QUICK_EMOJIS = ['😂', '🔥', '😈', '👍', '😭', 'GG'];

  const readLocal = (k, d = '') => { try { return localStorage.getItem(k) || d; } catch (e) { return d; } };
  const saveLocal = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  const readPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {}; } catch (e) { return {}; } };
  const t = (key, vars = {}) => {
    const lang = readPrefs().lang === 'fr' ? 'fr' : 'en';
    let s = (TXT[lang] && TXT[lang][key]) || TXT.en[key] || key;
    for (const k of Object.keys(vars)) s = s.replace(`{${k}}`, String(vars[k]));
    return s;
  };
  const cleanCode = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const cleanName = v => String(v || '').trim().slice(0, 20);

  // Tiny event emitter
  const listeners = new Map();
  const emitLocal = (evt, payload) => {
    (listeners.get(evt) || []).slice().forEach(fn => {
      try { fn(payload); } catch (e) { console.error('[net.js]', evt, e); }
    });
  };
  const on = (evt, fn) => {
    if (typeof fn !== 'function') return () => {};
    if (!listeners.has(evt)) listeners.set(evt, []);
    listeners.get(evt).push(fn);
    return () => off(evt, fn);
  };
  const off = (evt, fn) => {
    const list = listeners.get(evt);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i !== -1) list.splice(i, 1);
  };

  // Shared state & pluggable transports (Socket.IO now, Bluetooth later)
  const netState = {
    transport: 'socket', connected: false, connecting: false,
    socketId: null, roomCode: null, isHost: false,
    players: [], gameState: null, lastError: ''
  };
  const transports = new Map();
  let socket = null;

  function applyRoomPayload(data) {
    if (!data || typeof data !== 'object') return;
    const code = data.roomCode || data.code || data.room || netState.roomCode;
    if (code) netState.roomCode = cleanCode(code);
    if (Array.isArray(data.players)) netState.players = data.players;

    const me = netState.socketId
      ? netState.players.find(p => p && typeof p === 'object' && p.id === netState.socketId)
      : null;
    const hostId = data.hostId || (data.host && data.host.id);
    if (me && typeof me.isHost === 'boolean') netState.isHost = me.isHost;
    else if (hostId && netState.socketId) netState.isHost = hostId === netState.socketId;
    else if (typeof data.isHost === 'boolean') netState.isHost = data.isHost;
    else if (netState.players.length && netState.socketId && typeof netState.players[0] === 'object') {
      netState.isHost = netState.players[0].id === netState.socketId;
    }

    emitLocal('roomUpdate', { ...netState });
    renderLobby();
  }

  const socketTransport = {
    connect(url) {
      if (typeof window.io !== 'function') {
        netState.connected = false;
        netState.connecting = false;
        netState.lastError = t('statusNoLib');
        renderLobby();
        return null;
      }
      const target = typeof url === 'string' ? url.trim() : CONFIG.serverUrl;
      if (socket && socket.connected && target === CONFIG.serverUrl) return socket;
      if (socket) { try { socket.disconnect(); } catch (e) {} socket = null; }

      CONFIG.serverUrl = target;
      saveLocal(SERVER_KEY, target);
      netState.connecting = true;
      netState.lastError = '';
      renderLobby();

      const opts = { transports: ['websocket', 'polling'], reconnection: true, reconnectionAttempts: 5, timeout: 8000 };
      socket = target ? window.io(target, opts) : window.io(opts);
      const ev = CONFIG.events;

      socket.on('connect', () => {
        netState.connected = true;
        netState.connecting = false;
        netState.socketId = socket.id;
        netState.lastError = '';
        emitLocal('connect', { id: socket.id });
        renderLobby();
      });
      socket.on('disconnect', reason => {
        netState.connected = false;
        netState.connecting = false;
        emitLocal('disconnect', { reason });
        renderLobby();
      });
      socket.on('connect_error', () => {
        netState.connected = false;
        netState.connecting = false;
        netState.lastError = t('connErr');
        emitLocal('error', { message: netState.lastError });
        renderLobby();
      });
      socket.on(ev.roomUpdate, applyRoomPayload);
      socket.on(ev.gameStarted, data => {
        netState.gameState = data || netState.gameState;
        showFlash(t('matchLive', { c: netState.roomCode || '' }));
        emitLocal('gameStarted', data);
        renderLobby();
      });
      socket.on(ev.stateUpdate, data => {
        netState.gameState = data;
        emitLocal('stateUpdate', data);
      });
      socket.on(ev.gameOver, data => emitLocal('gameOver', data));
      socket.on(ev.emoji, data => {
        emitLocal('emoji', data);
        if (data && data.emoji) {
          const who = data.name || data.from || '';
          showFlash(who ? `${who}: ${data.emoji}` : String(data.emoji));
        }
      });
      socket.on(ev.error, data => {
        const msg = typeof data === 'string' ? data : (data && data.message) || t('connErr');
        netState.lastError = msg;
        showFlash(msg);
        emitLocal('error', { message: msg });
        renderLobby();
      });
      return socket;
    },
    disconnect() {
      if (socket) { try { socket.disconnect(); } catch (e) {} socket = null; }
      Object.assign(netState, {
        connected: false, connecting: false, socketId: null,
        roomCode: null, isHost: false, players: [], gameState: null
      });
      renderLobby();
    },
    send(eventName, payload, ack) {
      if (!socket || !socket.connected) {
        if (typeof ack === 'function') ack({ ok: false, message: t('connErr') });
        return false;
      }
      if (typeof ack === 'function') socket.emit(eventName, payload, ack);
      else socket.emit(eventName, payload);
      return true;
    }
  };
  transports.set('socket', socketTransport);
  const activeTransport = () => transports.get(netState.transport) || socketTransport;

  function ensureConnected(cb) {
    if (netState.connected) { cb(true); return; }
    if (netState.transport === 'socket' && typeof window.io !== 'function') {
      netState.lastError = t('statusNoLib');
      renderLobby();
      cb(false);
      return;
    }
    const s = activeTransport().connect(CONFIG.serverUrl);
    if (!s || typeof s.once !== 'function') { cb(Boolean(s)); return; }
    let done = false;
    const finish = ok => { if (!done) { done = true; cb(ok); } };
    const timer = setTimeout(() => finish(false), 8500);
    s.once('connect', () => { clearTimeout(timer); finish(true); });
    s.once('connect_error', () => { clearTimeout(timer); finish(false); });
  }

  // Room & gameplay actions
  function createRoom(name, rules) {
    const playerName = cleanName(name) || t('namePh');
    saveLocal(NAME_KEY, playerName);
    const roomRules = rules || readPrefs().rules || { stack: false, swap70: false, drawToMatch: false, challenge4: true };
    ensureConnected(ok => {
      if (!ok) { netState.lastError = netState.lastError || t('connErr'); renderLobby(); return; }
      activeTransport().send(CONFIG.events.createRoom, { name: playerName, rules: roomRules }, res => {
        if (!res) return;
        if (res.error || res.ok === false) { netState.lastError = res.error || res.message || t('connErr'); renderLobby(); return; }
        netState.isHost = true;
        applyRoomPayload(res);
      });
    });
  }

  function joinRoom(code, name) {
    const roomCode = cleanCode(code);
    const playerName = cleanName(name) || t('namePh');
    if (!roomCode) { netState.lastError = t('needCode'); renderLobby(); return; }
    saveLocal(NAME_KEY, playerName);
    ensureConnected(ok => {
      if (!ok) { netState.lastError = netState.lastError || t('connErr'); renderLobby(); return; }
      activeTransport().send(CONFIG.events.joinRoom, { roomCode, code: roomCode, name: playerName }, res => {
        if (!res) return;
        if (res.error || res.ok === false) { netState.lastError = res.error || res.message || t('connErr'); renderLobby(); return; }
        applyRoomPayload(res);
      });
    });
  }

  function leaveRoom() {
    if (netState.roomCode && netState.connected) {
      activeTransport().send(CONFIG.events.leaveRoom, { roomCode: netState.roomCode });
    }
    Object.assign(netState, { roomCode: null, isHost: false, players: [], gameState: null, lastError: '' });
    renderLobby();
  }

  function startGame(options = {}) {
    if (!netState.roomCode) return;
    if (netState.players.length > 0 && netState.players.length < 2) {
      netState.lastError = t('need2');
      renderLobby();
      return;
    }
    activeTransport().send(CONFIG.events.startGame, { roomCode: netState.roomCode, ...options });
  }

  const sendRoom = (evKey, extra = {}) =>
    netState.roomCode ? activeTransport().send(CONFIG.events[evKey], { roomCode: netState.roomCode, ...extra }) : false;

  const playCard = (card, color = null, targetId = null) =>
    sendRoom('playCard', { cardId: typeof card === 'object' && card ? card.id : card, color, targetId });
  const drawCard = () => sendRoom('drawCard');
  const passTurn = () => sendRoom('passTurn');
  const callUno = () => sendRoom('callUno');
  const catchUno = targetId => sendRoom('catchUno', { targetId });
  const challenge = (accept = true) => sendRoom('challenge', { challenge: Boolean(accept) });
  const sendEmoji = emoji => emoji ? sendRoom('sendEmoji', { emoji: String(emoji).slice(0, 8) }) : false;

  // Reuse index.html's #toastBanner for quick feedback
  let flashTimer = null;
  function showFlash(msg) {
    const banner = document.getElementById('toastBanner');
    if (!banner) return;
    if (flashTimer) clearTimeout(flashTimer);
    banner.textContent = msg;
    banner.classList.add('comic-dark');
    banner.classList.remove('hidden', 'toast-anim');
    void banner.offsetWidth;
    banner.classList.add('toast-anim');
    flashTimer = setTimeout(() => { banner.classList.add('hidden'); flashTimer = null; }, 1400);
  }

  // Minimal Online Lobby UI (reuses index.html classes)
  const ui = { btn: null, modal: null, refs: {} };
  const el = (tag, attrs = {}, text = '') => {
    const n = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => {
      if (k === 'className') n.className = v;
      else if (k === 'style') n.style.cssText = v;
      else n.setAttribute(k, v);
    });
    if (text) n.textContent = text;
    return n;
  };

  function injectStyles() {
    if (document.getElementById('mrUnoNetStyles')) return;
    const s = document.createElement('style');
    s.id = 'mrUnoNetStyles';
    s.textContent =
      '.net-online-btn{width:100%;padding:10px 12px;font-size:.88rem;letter-spacing:.04em;border-color:rgba(92,194,255,.65)}' +
      '.net-status{display:flex;align-items:center;justify-content:center;gap:7px;font-size:.8rem;font-weight:800;color:#c7d2fe;margin-bottom:8px}' +
      '.net-dot{width:9px;height:9px;border-radius:50%;background:#ff5e5b;box-shadow:0 0 8px rgba(255,94,91,.7)}' +
      '.net-dot.on{background:#3ee674;box-shadow:0 0 8px rgba(62,230,116,.8)}' +
      '.net-dot.wait{background:#ffe84d;box-shadow:0 0 8px rgba(255,232,77,.7)}' +
      '.net-input{width:100%;box-sizing:border-box;background:rgba(0,0,0,.36);color:#fff;border:2px solid rgba(255,255,255,.22);border-radius:13px;padding:10px 12px;font:inherit;font-weight:800;font-size:.92rem;outline:none}' +
      '.net-input:focus{border-color:#5cc2ff}' +
      '.net-code-box{display:flex;align-items:center;justify-content:space-between;gap:10px;background:rgba(0,0,0,.36);border:2.5px dashed rgba(255,232,77,.65);border-radius:16px;padding:10px 14px;margin:8px 0 12px}' +
      '.net-code-val{font-size:1.5rem;font-weight:900;letter-spacing:.14em;color:#ffe84d}' +
      '.net-player-row{display:flex;align-items:center;justify-content:space-between;background:rgba(0,0,0,.26);border-radius:12px;padding:8px 11px;margin-bottom:6px;font-weight:800;font-size:.88rem;text-align:left}' +
      '.net-tag{font-size:.68rem;padding:2px 7px;border-radius:99px;background:rgba(255,232,77,.2);color:#ffe84d;margin-left:6px}' +
      '.net-err{color:#ff8b8b;font-size:.8rem;font-weight:800;min-height:1.1em;margin:4px 0}' +
      '.net-emojis{display:grid;grid-template-columns:repeat(6,1fr);gap:6px;margin-top:6px}' +
      '.net-emoji-btn{padding:7px 0;font-size:1rem;border-radius:11px}';
    document.head.appendChild(s);
  }

  function buildUI() {
    injectStyles();
    const menuActions = document.querySelector('#startScreen .menu-actions');
    if (menuActions && !document.getElementById('playOnlineBtn')) {
      ui.btn = el('button', { id: 'playOnlineBtn', type: 'button', className: 'btn btn-pill net-online-btn' }, t('onlineBtn'));
      ui.btn.addEventListener('click', openModal);
      menuActions.appendChild(ui.btn);
    }
    if (document.getElementById('onlineModal')) return;

    const modal = el('div', { id: 'onlineModal', className: 'hidden modal-bg' });
    const box = el('div', { className: 'modal-box', style: 'max-width:380px;' });

    const hdr = el('div', { style: 'display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;' });
    const title = el('h3', { style: 'margin:0;font-size:1.35rem;font-weight:900;' }, t('modalTitle'));
    const closeBtn = el('button', { type: 'button', className: 'btn btn-round', 'aria-label': t('close') }, '×');
    closeBtn.addEventListener('click', closeModal);
    hdr.append(title, closeBtn);

    const statusRow = el('div', { className: 'net-status' });
    const dot = el('span', { className: 'net-dot' });
    const statusText = el('span', {}, t('statusOff'));
    statusRow.append(dot, statusText);
    const errEl = el('div', { className: 'net-err' });

    // Setup view
    const setupView = el('div');
    const nameLbl = el('div', { className: 'sec-hdr' }, t('nameLbl'));
    const nameInput = el('input', { className: 'net-input', type: 'text', maxlength: '20', placeholder: t('namePh') });
    nameInput.value = readLocal(NAME_KEY, '');
    const serverLbl = el('div', { className: 'sec-hdr' }, t('serverLbl'));
    const serverInput = el('input', { className: 'net-input', type: 'url', placeholder: t('serverPh') });
    serverInput.value = CONFIG.serverUrl;
    const createBtn = el('button', { type: 'button', className: 'btn btn-cta', style: 'width:100%;padding:12px;margin-top:12px;font-size:.98rem;' }, t('createBtn'));
    createBtn.addEventListener('click', () => {
      const nm = cleanName(nameInput.value);
      if (!nm) { netState.lastError = t('needName'); renderLobby(); return; }
      CONFIG.serverUrl = serverInput.value.trim();
      saveLocal(SERVER_KEY, CONFIG.serverUrl);
      createRoom(nm);
    });
    const roomLbl = el('div', { className: 'sec-hdr' }, t('roomLbl'));
    const joinRow = el('div', { style: 'display:flex;gap:8px;' });
    const codeInput = el('input', { className: 'net-input', type: 'text', maxlength: '8', placeholder: t('roomPh'), style: 'text-transform:uppercase;letter-spacing:.1em;' });
    const joinBtn = el('button', { type: 'button', className: 'btn btn-blue', style: 'padding:0 18px;font-size:.92rem;flex-shrink:0;' }, t('joinBtn'));
    joinBtn.addEventListener('click', () => {
      const nm = cleanName(nameInput.value);
      if (!nm) { netState.lastError = t('needName'); renderLobby(); return; }
      CONFIG.serverUrl = serverInput.value.trim();
      saveLocal(SERVER_KEY, CONFIG.serverUrl);
      joinRoom(codeInput.value, nm);
    });
    joinRow.append(codeInput, joinBtn);
    setupView.append(nameLbl, nameInput, serverLbl, serverInput, createBtn, roomLbl, joinRow);

    // Room lobby view
    const lobbyView = el('div', { className: 'hidden' });
    const codeBox = el('div', { className: 'net-code-box' });
    const codeVal = el('span', { className: 'net-code-val' }, '----');
    const copyBtn = el('button', { type: 'button', className: 'btn btn-pill', style: 'padding:7px 12px;font-size:.78rem;' }, t('copyBtn'));
    copyBtn.addEventListener('click', () => {
      if (!netState.roomCode) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(netState.roomCode).then(() => showFlash(t('copied'))).catch(() => showFlash(netState.roomCode));
      } else showFlash(netState.roomCode);
    });
    codeBox.append(codeVal, copyBtn);

    const playersHdr = el('div', { className: 'sec-hdr' }, t('playersHdr'));
    const playersList = el('div');
    const emojiHdr = el('div', { className: 'sec-hdr' }, t('emojiHdr'));
    const emojiRow = el('div', { className: 'net-emojis' });
    QUICK_EMOJIS.forEach(em => {
      const eb = el('button', { type: 'button', className: 'btn btn-pill net-emoji-btn' }, em);
      eb.addEventListener('click', () => sendEmoji(em));
      emojiRow.appendChild(eb);
    });
    const waitHint = el('div', { style: 'font-size:.8rem;color:#c7d2fe;font-weight:800;margin:10px 0 4px;' }, t('waitHost'));
    const actionRow = el('div', { className: 'seg-2', style: 'margin-top:10px;' });
    const startBtn = el('button', { type: 'button', className: 'btn btn-cta', style: 'padding:11px;font-size:.9rem;' }, t('startBtn'));
    startBtn.addEventListener('click', () => startGame());
    const leaveBtn = el('button', { type: 'button', className: 'btn btn-danger', style: 'padding:11px;font-size:.9rem;' }, t('leaveBtn'));
    leaveBtn.addEventListener('click', leaveRoom);
    actionRow.append(startBtn, leaveBtn);
    lobbyView.append(codeBox, playersHdr, playersList, emojiHdr, emojiRow, waitHint, actionRow);

    box.append(hdr, statusRow, errEl, setupView, lobbyView);
    modal.appendChild(box);
    modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
    document.body.appendChild(modal);

    ui.modal = modal;
    ui.refs = { title, closeBtn, dot, statusText, errEl, setupView, nameLbl, nameInput, serverLbl, serverInput, createBtn, roomLbl, codeInput, joinBtn, lobbyView, codeVal, copyBtn, playersHdr, playersList, emojiHdr, waitHint, startBtn, leaveBtn };

    document.querySelectorAll('.lang-seg button').forEach(b => b.addEventListener('click', () => setTimeout(renderLobby, 20)));
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.modal && !ui.modal.classList.contains('hidden')) closeModal(); });
  }

  function renderLobby() {
    if (ui.btn) ui.btn.textContent = t('onlineBtn');
    const r = ui.refs;
    if (!r.title) return;

    r.title.textContent = t('modalTitle');
    r.closeBtn.setAttribute('aria-label', t('close'));
    r.nameLbl.textContent = t('nameLbl'); r.nameInput.placeholder = t('namePh');
    r.serverLbl.textContent = t('serverLbl'); r.serverInput.placeholder = t('serverPh');
    r.createBtn.textContent = t('createBtn'); r.roomLbl.textContent = t('roomLbl');
    r.codeInput.placeholder = t('roomPh'); r.joinBtn.textContent = t('joinBtn');
    r.playersHdr.textContent = t('playersHdr'); r.copyBtn.textContent = t('copyBtn');
    r.emojiHdr.textContent = t('emojiHdr'); r.waitHint.textContent = t('waitHost');
    r.startBtn.textContent = t('startBtn'); r.leaveBtn.textContent = t('leaveBtn');

    r.dot.classList.remove('on', 'wait');
    if (netState.connected) { r.dot.classList.add('on'); r.statusText.textContent = t('statusOn'); }
    else if (netState.connecting) { r.dot.classList.add('wait'); r.statusText.textContent = t('statusConn'); }
    else if (netState.transport === 'socket' && typeof window.io !== 'function') r.statusText.textContent = t('statusNoLib');
    else r.statusText.textContent = t('statusOff');
    r.errEl.textContent = netState.lastError || '';

    const inRoom = Boolean(netState.roomCode);
    r.setupView.classList.toggle('hidden', inRoom);
    r.lobbyView.classList.toggle('hidden', !inRoom);
    if (!inRoom) return;

    r.codeVal.textContent = netState.roomCode;
    r.playersList.innerHTML = '';
    netState.players.forEach(p => {
      const pName = typeof p === 'string' ? p : (p && p.name) || t('namePh');
      const pHost = typeof p === 'object' && p ? Boolean(p.isHost) : false;
      const pMe = typeof p === 'object' && p && p.id && p.id === netState.socketId;
      const row = el('div', { className: 'net-player-row' });
      const left = el('div');
      left.appendChild(document.createTextNode(pName));
      if (pHost) left.appendChild(el('span', { className: 'net-tag' }, t('hostTag')));
      if (pMe) left.appendChild(el('span', { className: 'net-tag' }, t('youTag')));
      row.appendChild(left);
      r.playersList.appendChild(row);
    });
    r.startBtn.classList.toggle('hidden', !netState.isHost);
    r.waitHint.classList.toggle('hidden', netState.isHost);
  }

  function openModal() { if (!ui.modal) buildUI(); netState.lastError = ''; renderLobby(); ui.modal.classList.remove('hidden'); }
  function closeModal() { if (ui.modal) ui.modal.classList.add('hidden'); }

  const API = {
    CONFIG,
    getState: () => ({ ...netState }),
    getRoomCode: () => netState.roomCode,
    isConnected: () => netState.connected,
    setServerUrl(url) { CONFIG.serverUrl = String(url || '').trim(); saveLocal(SERVER_KEY, CONFIG.serverUrl); },
    connect: url => activeTransport().connect(url),
    disconnect: () => activeTransport().disconnect(),
    createRoom, joinRoom, leaveRoom, startGame,
    playCard, drawCard, passTurn, callUno, catchUno, challenge, sendEmoji,
    openLobby: openModal, closeLobby: closeModal, on, off,
    registerTransport(name, adapter) { if (name && adapter) transports.set(name, adapter); },
    useTransport(name) { if (!transports.has(name)) return false; netState.transport = name; renderLobby(); return true; }
  };

  window.UnoNet = API;
  window.MR_UNO_NET = API;
  window.Net = API;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildUI);
  else buildUI();
})();
