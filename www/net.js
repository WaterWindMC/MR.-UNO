/* =====================================================================
   MR. UNO — www/net.js (1:1 bridge for server.js + index.html)
   ===================================================================== */
(() => {
  'use strict';

  const PREFS_KEY = 'mr_uno_v5_data';
  const SERVER_KEY = 'mr_uno_server_url';
  const NAME_KEY = 'mr_uno_net_name';
  const SESSION_KEY = 'mr_uno_net_session';

  const CONFIG = {
    serverUrl: (() => {
      try { return (localStorage.getItem(SERVER_KEY) || '').trim(); } catch (e) { return ''; }
    })(),
    events: {
      createRoom:  'CREATE_ROOM',
      joinRoom:    'JOIN_ROOM',
      leaveRoom:   'LEAVE_ROOM',
      gameAction:  'GAME_ACTION',
      sendEmoji:   'SEND_EMOJI',
      roomJoined:  'ROOM_JOINED',
      lobbyUpdate: 'LOBBY_UPDATE',
      roomErr:     'ROOM_ERR',
      emojiBurst:  'EMOJI_BURST'
    }
  };

  const TXT = {
    en: {
      onlineBtn: 'ONLINE MULTIPLAYER', modalTitle: 'Online Lobby',
      statusOff: 'Offline', statusConn: 'Connecting...', statusOn: 'Connected',
      statusNoLib: 'Enter your Server URL first (APK offline)',
      nameLbl: 'Your Name', namePh: 'Player',
      serverLbl: 'Server URL (required in APK)', serverPh: 'https://your-server.onrender.com',
      roomLbl: 'Room Code', roomPh: 'e.g. 4F9A',
      createBtn: 'CREATE ROOM', joinBtn: 'JOIN',
      playersHdr: 'Players in Room', hostTag: 'HOST', youTag: 'YOU', offTag: 'OFFLINE',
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
      statusNoLib: 'Entre ton URL serveur (APK hors ligne)',
      nameLbl: 'Ton pseudo', namePh: 'Joueur',
      serverLbl: 'URL du serveur (requis sur APK)', serverPh: 'https://ton-serveur.onrender.com',
      roomLbl: 'Code du salon', roomPh: 'ex: 4F9A',
      createBtn: 'CRÉER UN SALON', joinBtn: 'REJOINDRE',
      playersHdr: 'Joueurs dans le salon', hostTag: 'HÔTE', youTag: 'TOI', offTag: 'HORS LIGNE',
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
  const dropLocal = k => { try { localStorage.removeItem(k); } catch (e) {} };

  // Use sessionStorage so 2 browser tabs never share/hijack the same seat.
  const readSessionLocal = (k, d = '') => { try { return sessionStorage.getItem(k) || d; } catch (e) { return d; } };
  const saveSessionLocal = (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) {} };
  const dropSessionLocal = k => { try { sessionStorage.removeItem(k); } catch (e) {} };

  const readPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {}; } catch (e) { return {}; } };
  const loadSession = () => { try { return JSON.parse(readSessionLocal(SESSION_KEY, 'null')); } catch (e) { return null; } };
  const saveSession = s => saveSessionLocal(SESSION_KEY, JSON.stringify(s));

  dropLocal(SESSION_KEY);

  const t = (key, vars = {}) => {
    const lang = readPrefs().lang === 'fr' ? 'fr' : 'en';
    let s = (TXT[lang] && TXT[lang][key]) || TXT.en[key] || key;
    for (const k of Object.keys(vars)) s = s.replace(`{${k}}`, String(vars[k]));
    return s;
  };
  const cleanCode = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const cleanName = v => String(v || '').trim().slice(0, 20);

  function normalizeServerUrl(raw) {
    let u = String(raw || '').trim().replace(/\/+$/, '');
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) {
      const isLocal = /^(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(u);
      u = (isLocal ? 'http://' : 'https://') + u;
    }
    return u;
  }

  let ioLoading = false;
  function loadSocketIo(serverUrl, cb) {
    if (typeof window.io === 'function') { cb(true); return; }
    const base = normalizeServerUrl(serverUrl);
    if (!base) { cb(false); return; }
    if (ioLoading) {
      const wait = setInterval(() => {
        if (typeof window.io === 'function') { clearInterval(wait); cb(true); }
        else if (!ioLoading) { clearInterval(wait); cb(false); }
      }, 150);
      return;
    }
    ioLoading = true;
    const old = document.getElementById('mrUnoDynSocketIo');
    if (old) old.remove();
    const s = document.createElement('script');
    s.id = 'mrUnoDynSocketIo';
    s.src = `${base}/socket.io/socket.io.js`;
    s.async = true;
    let done = false;
    const finish = ok => {
      if (done) return;
      done = true;
      ioLoading = false;
      clearTimeout(timer);
      cb(ok && typeof window.io === 'function');
    };
    const timer = setTimeout(() => finish(false), 20000);
    s.onload = () => finish(true);
    s.onerror = () => finish(false);
    document.head.appendChild(s);
  }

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

  const netState = {
    transport: 'socket', connected: false, connecting: false,
    socketId: null, roomCode: null, sessionId: null, seat: -1,
    isHost: false, started: false, deckMode: 'classic',
    players: [], gameState: null, lastError: ''
  };
  const transports = new Map();
  let socket = null;

  function syncHostFromLobby() {
    const me = netState.players.find(p => p && p.seat === netState.seat);
    netState.isHost = me ? Boolean(me.isHost) : (netState.seat === 0);
  }

  function applyLobbyPayload(data) {
    if (!data || typeof data !== 'object') return;
    if (data.code) netState.roomCode = cleanCode(data.code);
    if (typeof data.started === 'boolean') netState.started = data.started;
    if (data.deckMode) netState.deckMode = data.deckMode;
    if (Array.isArray(data.players)) netState.players = data.players;
    syncHostFromLobby();
    const snapshot = { ...netState };
    emitLocal('roomUpdate', snapshot);
    emitLocal('lobbyUpdate', snapshot);
    renderLobby();
  }

  function findCardInState(seat, cardId) {
    const players = netState.gameState && netState.gameState.players;
    if (!Array.isArray(players) || typeof seat !== 'number') return null;
    const p = players[seat];
    if (!p || !Array.isArray(p.hand)) return null;
    return p.hand.find(c => c && c.id === cardId) || null;
  }

  function normalizeIncomingAction(msg) {
    if (!msg || typeof msg !== 'object') return msg;
    const seat = typeof msg.seat === 'number' ? msg.seat : -1;
    const base = { ...msg, seat };
    switch (msg.type) {
      case 'PLAY_CARD': {
        const card = (msg.card && typeof msg.card === 'object')
          ? msg.card
          : findCardInState(seat, msg.cardId);
        return {
          ...base,
          action: 'play',
          payload: {
            card,
            cardId: msg.cardId,
            color: msg.color || null,
            targetSeat: msg.targetSeat !== undefined ? msg.targetSeat : null
          }
        };
      }
      case 'DRAW_CARD':
        return { ...base, action: 'draw', payload: {} };
      case 'PASS_TURN':
        return { ...base, action: 'pass', payload: {} };
      case 'CALL_UNO':
        return { ...base, action: 'uno', payload: {} };
      case 'CATCH_UNO':
        return { ...base, action: 'catch', payload: { targetSeat: msg.targetSeat } };
      case 'CHALLENGE':
        return {
          ...base,
          action: 'challenge',
          payload: {
            doChallenge: Boolean(msg.challenge !== undefined ? msg.challenge : msg.doChallenge)
          }
        };
      case 'SWAP_TARGET':
        return { ...base, action: 'swap', payload: { targetSeat: msg.targetSeat } };
      case 'SKIP_SWAP':
        return { ...base, action: 'skipSwap', payload: {} };
      default:
        return base;
    }
  }

  function buildGameStartedPayload(extra = {}) {
    const players = (Array.isArray(extra.players) && extra.players.length > 0)
      ? extra.players
      : netState.players.slice();
    return {
      ...extra,
      type: 'START_GAME',
      code: netState.roomCode,
      deckMode: extra.deckMode || netState.deckMode,
      seat: netState.seat,
      mySeat: netState.seat,
      isHost: netState.isHost,
      role: netState.isHost ? 'host' : 'guest',
      players
    };
  }

  function handleGameAction(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.type === 'START_GAME') {
      netState.started = true;
      if (payload.deckMode) netState.deckMode = payload.deckMode;
      if (Array.isArray(payload.players) && payload.players.length > 0) {
        netState.players = payload.players;
        syncHostFromLobby();
      }
      closeModal();
      showFlash(t('matchLive', { c: netState.roomCode || '' }));
      emitLocal('gameStarted', buildGameStartedPayload(payload));
      renderLobby();
      return;
    }
    if (payload.type === 'STATE_SYNC') {
      netState.gameState = payload.state;
      // Mid-game guest reconnect: activate guest mode before delivering STATE_SYNC.
      if (!netState.started && netState.roomCode && netState.seat > 0) {
        netState.started = true;
        emitLocal('gameStarted', buildGameStartedPayload());
      }
      closeModal();
      emitLocal('stateUpdate', payload.state);
      return;
    }
    if (payload.type === 'GAME_OVER') {
      emitLocal('gameOver', payload);
      return;
    }
    emitLocal('gameAction', normalizeIncomingAction(payload));
  }

  const socketTransport = {
    connect(url) {
      const target = normalizeServerUrl(typeof url === 'string' ? url : CONFIG.serverUrl);
      if (typeof window.io !== 'function') {
        netState.connected = false;
        netState.connecting = false;
        netState.lastError = t('statusNoLib');
        renderLobby();
        return null;
      }
      if (socket && socket.connected && target === CONFIG.serverUrl) return socket;
      if (socket) { try { socket.disconnect(); } catch (e) {} socket = null; }

      CONFIG.serverUrl = target;
      saveLocal(SERVER_KEY, target);
      netState.connecting = true;
      netState.lastError = '';
      renderLobby();

      const opts = { transports: ['websocket', 'polling'], reconnection: true, reconnectionAttempts: 8, timeout: 20000 };
      socket = target ? window.io(target, opts) : window.io(opts);
      const ev = CONFIG.events;

      socket.on('connect', () => {
        netState.connected = true;
        netState.connecting = false;
        netState.socketId = socket.id;
        netState.lastError = '';
        emitLocal('connect', { id: socket.id });
        if (netState.roomCode && netState.sessionId) {
          socket.emit(ev.joinRoom, {
            code: netState.roomCode,
            name: readLocal(NAME_KEY, t('namePh')),
            sessionId: netState.sessionId
          });
        }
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

      socket.on(ev.roomJoined, data => {
        if (!data || typeof data !== 'object') return;
        netState.roomCode = cleanCode(data.code);
        netState.sessionId = data.sessionId || null;
        netState.seat = typeof data.seat === 'number' ? data.seat : -1;
        syncHostFromLobby();
        netState.lastError = '';
        saveSession({
          code: netState.roomCode,
          sessionId: netState.sessionId,
          seat: netState.seat,
          name: readLocal(NAME_KEY, t('namePh'))
        });
        emitLocal('roomJoined', { ...netState });
        renderLobby();
      });

      socket.on(ev.lobbyUpdate, applyLobbyPayload);

      socket.on(ev.roomErr, msg => {
        const text = typeof msg === 'string' ? msg : (msg && msg.message) || t('connErr');
        netState.lastError = text;
        showFlash(text);
        emitLocal('error', { message: text });
        renderLobby();
      });

      socket.on(ev.gameAction, handleGameAction);

      socket.on(ev.emojiBurst, data => {
        if (!data || typeof data !== 'object') return;
        const p = netState.players.find(x => x && x.seat === data.seat);
        const name = p ? p.name : '';
        const icon = String(data.icon || '');
        emitLocal('emoji', { seat: data.seat, icon, name });
        if (icon && !document.getElementById('onlineModal')?.classList.contains('hidden')) {
          showFlash(name ? `${name}: ${icon}` : icon);
        }
      });

      return socket;
    },

    disconnect() {
      if (socket) { try { socket.disconnect(); } catch (e) {} socket = null; }
      Object.assign(netState, {
        connected: false, connecting: false, socketId: null,
        roomCode: null, sessionId: null, seat: -1,
        isHost: false, started: false, players: [], gameState: null
      });
      renderLobby();
    },

    send(eventName, payload) {
      if (!socket || !socket.connected) return false;
      socket.emit(eventName, payload);
      return true;
    }
  };
  transports.set('socket', socketTransport);
  const activeTransport = () => transports.get(netState.transport) || socketTransport;

  function ensureConnected(cb) {
    if (netState.connected) { cb(true); return; }
    const proceed = () => {
      const s = activeTransport().connect(CONFIG.serverUrl);
      if (!s || typeof s.once !== 'function') { cb(Boolean(s)); return; }
      let done = false;
      const finish = ok => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (typeof s.off === 'function') { s.off('connect', onConn); s.off('connect_error', onErr); }
        cb(ok);
      };
      const onConn = () => finish(true);
      const onErr = () => finish(false);
      const timer = setTimeout(() => finish(false), 21000);
      s.once('connect', onConn);
      s.once('connect_error', onErr);
    };

    if (netState.transport === 'socket' && typeof window.io !== 'function') {
      if (!CONFIG.serverUrl) {
        netState.lastError = t('statusNoLib');
        renderLobby();
        cb(false);
        return;
      }
      netState.connecting = true;
      netState.lastError = '';
      renderLobby();
      loadSocketIo(CONFIG.serverUrl, ok => {
        if (!ok) {
          netState.connecting = false;
          netState.lastError = t('connErr');
          renderLobby();
          cb(false);
          return;
        }
        proceed();
      });
      return;
    }
    proceed();
  }

  function createRoom(name, deckMode = 'classic') {
    const playerName = cleanName(name) || t('namePh');
    saveLocal(NAME_KEY, playerName);
    netState.deckMode = deckMode;
    ensureConnected(ok => {
      if (!ok) { netState.lastError = netState.lastError || t('connErr'); renderLobby(); return; }
      activeTransport().send(CONFIG.events.createRoom, { name: playerName, deckMode });
    });
  }

  function joinRoom(code, name) {
    const roomCode = cleanCode(code);
    const playerName = cleanName(name) || t('namePh');
    if (!roomCode) { netState.lastError = t('needCode'); renderLobby(); return; }
    saveLocal(NAME_KEY, playerName);
    const saved = loadSession();
    const sessionId = saved && saved.code === roomCode ? saved.sessionId : null;
    ensureConnected(ok => {
      if (!ok) { netState.lastError = netState.lastError || t('connErr'); renderLobby(); return; }
      activeTransport().send(CONFIG.events.joinRoom, { code: roomCode, name: playerName, sessionId });
    });
  }

  function leaveRoom() {
    if (netState.roomCode && netState.connected) {
      activeTransport().send(CONFIG.events.leaveRoom, {});
    }
    emitLocal('leave', {});
    dropSessionLocal(SESSION_KEY);
    dropLocal(SESSION_KEY);
    Object.assign(netState, {
      roomCode: null, sessionId: null, seat: -1,
      isHost: false, started: false, players: [], gameState: null, lastError: ''
    });
    activeTransport().disconnect();
  }

  const sendAction = (type, data = {}) =>
    netState.roomCode
      ? activeTransport().send(CONFIG.events.gameAction, { type, seat: netState.seat, code: netState.roomCode, ...data })
      : false;

  function startGame(options = {}) {
    if (!netState.roomCode) return false;
    if (!netState.isHost) {
      netState.lastError = t('waitHost');
      renderLobby();
      return false;
    }
    if (netState.players.length < 2) {
      netState.lastError = t('need2');
      renderLobby();
      return false;
    }
    const wirePayload = {
      type: 'START_GAME',
      seat: netState.seat,
      code: netState.roomCode,
      deckMode: netState.deckMode,
      players: netState.players.slice(),
      ...options
    };
    const sent = activeTransport().send(CONFIG.events.gameAction, wirePayload);
    if (sent) {
      netState.started = true;
      closeModal();
      showFlash(t('matchLive', { c: netState.roomCode }));
      emitLocal('gameStarted', buildGameStartedPayload(wirePayload));
      renderLobby();
    }
    return sent;
  }

  const playCard = (card, color = null, targetSeat = null) =>
    sendAction('PLAY_CARD', {
      cardId: typeof card === 'object' && card ? card.id : card,
      card: typeof card === 'object' && card ? card : null,
      color,
      targetSeat
    });
  const drawCard = () => sendAction('DRAW_CARD');
  const passTurn = () => sendAction('PASS_TURN');
  const callUno = () => sendAction('CALL_UNO');
  const catchUno = targetSeat => sendAction('CATCH_UNO', { targetSeat });
  const challenge = (accept = true) => sendAction('CHALLENGE', { challenge: Boolean(accept) });
  const swapTarget = targetSeat => sendAction('SWAP_TARGET', { targetSeat });
  const skipSwap = () => sendAction('SKIP_SWAP');
  const requestSync = () => sendAction('REQUEST_SYNC');
  const syncState = state => {
    netState.gameState = state;
    return sendAction('STATE_SYNC', { state });
  };
  const sendEmoji = icon =>
    (netState.roomCode && icon) ? activeTransport().send(CONFIG.events.sendEmoji, { icon: String(icon).slice(0, 12) }) : false;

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
      '.net-dot{width:9px;height:9px;border-radius:50%;background:#ff5e5b;box-shadow:0 0 8px rgba(255,94,91,.7);flex-shrink:0}' +
      '.net-dot.on{background:#3ee674;box-shadow:0 0 8px rgba(62,230,116,.8)}' +
      '.net-dot.wait{background:#ffe84d;box-shadow:0 0 8px rgba(255,232,77,.7)}' +
      '.net-input{width:100%;box-sizing:border-box;background:rgba(0,0,0,.36);color:#fff;border:2px solid rgba(255,255,255,.22);border-radius:13px;padding:10px 12px;font:inherit;font-weight:800;font-size:.92rem;outline:none}' +
      '.net-input:focus{border-color:#5cc2ff}' +
      '.net-code-box{display:flex;align-items:center;justify-content:space-between;gap:10px;background:rgba(0,0,0,.36);border:2.5px dashed rgba(255,232,77,.65);border-radius:16px;padding:10px 14px;margin:8px 0 12px}' +
      '.net-code-val{font-size:1.5rem;font-weight:900;letter-spacing:.14em;color:#ffe84d}' +
      '.net-player-row{display:flex;align-items:center;justify-content:space-between;gap:8px;background:rgba(0,0,0,.26);border-radius:12px;padding:8px 11px;margin-bottom:6px;font-weight:800;font-size:.88rem;text-align:left}' +
      '.net-player-left{display:flex;align-items:center;gap:7px;flex-wrap:wrap}' +
      '.net-tag{font-size:.68rem;padding:2px 7px;border-radius:99px;background:rgba(255,232,77,.2);color:#ffe84d}' +
      '.net-tag.off{background:rgba(255,94,91,.22);color:#ff9b9b}' +
      '.net-err{color:#ff8b8b;font-size:.8rem;font-weight:800;min-height:1.1em;margin:4px 0}' +
      '.net-emojis{display:grid;grid-template-columns:repeat(6,1fr);gap:6px;margin-top:6px}' +
      '.net-emoji-btn{padding:7px 0;font-size:1rem;border-radius:11px}' +
      '.net-game-emoji-bar{position:fixed;right:12px;bottom:148px;z-index:45;display:flex;flex-direction:column;gap:5px;padding:6px;border-radius:14px;background:rgba(15,18,45,.92);border:2px solid rgba(255,255,255,.22)}';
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
      CONFIG.serverUrl = normalizeServerUrl(serverInput.value);
      serverInput.value = CONFIG.serverUrl;
      saveLocal(SERVER_KEY, CONFIG.serverUrl);
      createRoom(nm, netState.deckMode);
    });
    const roomLbl = el('div', { className: 'sec-hdr' }, t('roomLbl'));
    const joinRow = el('div', { style: 'display:flex;gap:8px;' });
    const codeInput = el('input', { className: 'net-input', type: 'text', maxlength: '8', placeholder: t('roomPh'), style: 'text-transform:uppercase;letter-spacing:.1em;' });
    const joinBtn = el('button', { type: 'button', className: 'btn btn-blue', style: 'padding:0 18px;font-size:.92rem;flex-shrink:0;' }, t('joinBtn'));
    joinBtn.addEventListener('click', () => {
      const nm = cleanName(nameInput.value);
      if (!nm) { netState.lastError = t('needName'); renderLobby(); return; }
      CONFIG.serverUrl = normalizeServerUrl(serverInput.value);
      serverInput.value = CONFIG.serverUrl;
      saveLocal(SERVER_KEY, CONFIG.serverUrl);
      joinRoom(codeInput.value, nm);
    });
    joinRow.append(codeInput, joinBtn);
    setupView.append(nameLbl, nameInput, serverLbl, serverInput, createBtn, roomLbl, joinRow);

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
    else if (netState.transport === 'socket' && typeof window.io !== 'function' && !CONFIG.serverUrl) r.statusText.textContent = t('statusNoLib');
    else r.statusText.textContent = t('statusOff');
    r.errEl.textContent = netState.lastError || '';

    const inRoom = Boolean(netState.roomCode);
    r.setupView.classList.toggle('hidden', inRoom);
    r.lobbyView.classList.toggle('hidden', !inRoom);
    if (!inRoom) return;

    r.codeVal.textContent = netState.roomCode;
    r.playersList.innerHTML = '';
    netState.players.forEach(p => {
      const row = el('div', { className: 'net-player-row' });
      const left = el('div', { className: 'net-player-left' });
      const sDot = el('span', { className: p && p.connected === false ? 'net-dot' : 'net-dot on' });
      left.append(sDot, document.createTextNode((p && p.name) || t('namePh')));
      if (p && p.isHost) left.appendChild(el('span', { className: 'net-tag' }, t('hostTag')));
      if (p && p.seat === netState.seat) left.appendChild(el('span', { className: 'net-tag' }, t('youTag')));
      if (p && p.connected === false) left.appendChild(el('span', { className: 'net-tag off' }, t('offTag')));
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
    QUICK_EMOJIS,
    getState: () => ({ ...netState }),
    getPlayers: () => netState.players.slice(),
    getRoomCode: () => netState.roomCode,
    getSeat: () => netState.seat,
    isHost: () => netState.isHost,
    isConnected: () => netState.connected,
    setServerUrl(url) { CONFIG.serverUrl = normalizeServerUrl(url); saveLocal(SERVER_KEY, CONFIG.serverUrl); },
    connect: url => activeTransport().connect(url),
    disconnect: () => activeTransport().disconnect(),
    createRoom, joinRoom, leaveRoom, leave: leaveRoom, startGame,
    sendAction, playCard, drawCard, passTurn, callUno, catchUno,
    challenge, respondChallenge: challenge,
    swapTarget, pickSwap: swapTarget, skipSwap,
    requestSync, syncState, sendEmoji,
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
