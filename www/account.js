(() => {
  'use strict';
  const DATA = 'mr_uno_v5_data';
  const ACC = 'mr_uno_account';
  const SERVER = 'mr_uno_server_url';

  const get = (k) => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
  const set = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} };
  let acc = null;
  try { acc = JSON.parse(get(ACC) || 'null'); } catch (e) {}
  const keep = () => set(ACC, acc ? JSON.stringify(acc) : '');
  const fr = () => { try { return JSON.parse(get(DATA)).lang === 'fr'; } catch (e) { return false; } };
  const tr = (en, f) => (fr() ? f : en);

  async function call(method, url, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (acc) headers.Authorization = `Bearer ${acc.name}:${acc.token}`;
    const res = await fetch(get(SERVER).replace(/\/+$/, '') + '/api' + url,
      { method, headers, body: body && JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  }

  const onMenu = () => !document.getElementById('startScreen').classList.contains('hidden');

  // Replace this device's save with the account's copy (never in the middle of a match).
  function apply(data, version) {
    if (!onMenu()) return;
    acc.version = version;
    acc.synced = data || get(DATA);
    keep();
    if (data && data !== get(DATA)) { set(DATA, data); location.reload(); }
  }

  let busy = false;
  async function sync(check) {
    if (!acc || busy) return true;
    busy = true;
    try {
      if (check) {
        const r = await call('GET', '/save');
        if (r.status === 401) { acc = null; keep(); render(); return false; }
        if (r.status !== 200) return false;
        if (r.version !== acc.version) { apply(r.data, r.version); return true; }
      }
      const local = get(DATA);
      if (!local || local === acc.synced) return true;
      const r = await call('PUT', '/save', { data: local, version: acc.version });
      if (r.status === 200) { acc.version = r.version; acc.synced = local; keep(); return true; }
      if (r.status === 409) apply(r.data, r.version);
      return false;
    } catch (e) {
      return false; // offline: try again later
    } finally {
      busy = false;
    }
  }

  // Tell the server which account sits in this seat.
  const net = window.UnoNet;
  const identify = () => {
    if (net) net.sendAction('IDENTIFY', { auth: acc ? `${acc.name}:${acc.token}` : '' });
  };
  if (net) {
    net.on('roomJoined', identify);
    net.on('gameStarted', identify);
    // Report real taps only: the shot clock's automatic moves don't click anything.
    const move = (e) => {
      if (e.isTrusted && e.target.closest('#handRow .playable, #drawBtn, #passBtn, #unoBtn, #catchBtn, #colorModal button, #swapModal button, #challengeModal button')) {
        net.sendAction('HUMAN_MOVE');
      }
    };
    document.addEventListener('pointerup', move, true);
    document.addEventListener('click', move, true);
  }

  async function showBoard(list) {
    list.textContent = '...';
    try {
      const r = await call('GET', '/leaderboard');
      list.textContent = r.top.length ? '' : tr('No ranked games yet.', 'Aucune partie classée.');
      r.top.forEach((p, i) => {
        const row = make('div', 'net-player-row', '', list);
        make('span', '', `${i + 1}. ${p.name}`, row);
        make('span', '', tr(`${p.wins} W · ${p.losses} L`, `${p.wins} V · ${p.losses} D`), row);
      });
    } catch (e) {
      list.textContent = tr('Could not reach server.', 'Serveur inaccessible.');
    }
  }

  let ui = null;
  const make = (tag, className, text, parent) => {
    const n = document.createElement(tag);
    n.className = className;
    if (text) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  };

  async function submit(path) {
    const name = ui.name.value.trim();
    const password = ui.pass.value;
    if (window.Capacitor) set(SERVER, ui.server.value.trim().replace(/\/+$/, ''));
    ui.msg.textContent = '...';
    try {
      const r = await call('POST', path, { name, password, data: get(DATA) });
      if (r.status !== 200) { ui.msg.textContent = r.error || 'Error'; return; }
      acc = { name: r.name, token: r.token, version: r.version, synced: r.data };
      keep();
      ui.pass.value = '';
      ui.msg.textContent = '';
      render();
      identify();
      apply(r.data, r.version);
    } catch (e) {
      ui.msg.textContent = tr('Could not reach server.', 'Serveur inaccessible.');
    }
  }

  async function logout() {
    if (!(await sync(true))) {
      ui.msg.textContent = tr('Could not save. Try again when online.', 'Sauvegarde impossible. Réessaie en ligne.');
      return;
    }
    acc = null;
    keep();
    set(DATA, ''); // so the next player on this device starts fresh
    location.reload();
  }

  function render() {
    if (!ui) return;
    ui.open.textContent = acc ? `👤 ${acc.name}` : tr('👤 ACCOUNT', '👤 COMPTE');
    ui.title.textContent = tr('Account', 'Compte');
    ui.rankBtn.textContent = tr('🏆 LEADERBOARD', '🏆 CLASSEMENT');
    ui.form.classList.toggle('hidden', Boolean(acc));
    ui.signed.classList.toggle('hidden', !acc);
    ui.who.textContent = acc ? tr(`Signed in as ${acc.name}. Progress saves automatically.`, `Connecté : ${acc.name}. Sauvegarde automatique.`) : '';
    ui.name.placeholder = tr('Username', "Nom d'utilisateur");
    ui.pass.placeholder = tr('Password (8+ characters)', 'Mot de passe (8 caractères min.)');
    ui.login.textContent = tr('LOG IN', 'CONNEXION');
    ui.create.textContent = tr('CREATE ACCOUNT', 'CRÉER UN COMPTE');
    ui.out.textContent = tr('LOG OUT', 'DÉCONNEXION');
  }

  function build() {
    const menu = document.querySelector('#startScreen .menu-actions');
    if (!menu) return;
    const open = make('button', 'btn btn-pill net-online-btn', '', menu);
    open.id = 'accountBtn';
    const rankBtn = make('button', 'btn btn-pill net-online-btn', '', menu);
    rankBtn.id = 'rankBtn';
    const board = make('div', 'hidden modal-bg', '', document.body);
    const boardBox = make('div', 'modal-box', '', board);
    boardBox.style.cssText = 'max-width:340px;max-height:80vh;overflow:auto;';
    make('h3', '', '🏆', boardBox);
    const list = make('div', '', '', boardBox);
    const boardClose = make('button', 'btn btn-pill', '×', boardBox);
    rankBtn.addEventListener('click', () => { board.classList.remove('hidden'); showBoard(list); });
    boardClose.addEventListener('click', () => board.classList.add('hidden'));
    const modal = make('div', 'hidden modal-bg', '', document.body);
    const box = make('div', 'modal-box', '', modal);
    box.style.cssText = 'max-width:340px;display:flex;flex-direction:column;gap:10px;';
    const title = make('h3', '', '', box);
    title.style.margin = '0';
    const form = make('div', '', '', box);
    const signed = make('div', '', '', box);
    const msg = make('div', 'net-err', '', box);
    const close = make('button', 'btn btn-pill', '×', box);
    const field = (type, max) => {
      const i = make('input', 'net-input', '', form);
      i.type = type; i.maxLength = max; i.autocapitalize = 'none';
      i.style.marginBottom = '8px';
      return i;
    };
    const name = field('text', 20);
    const pass = field('password', 100);
    const server = field('url', 200);
    server.placeholder = 'https://your-server.onrender.com';
    server.value = get(SERVER);
    server.classList.toggle('hidden', !window.Capacitor);
    const button = (cls, parent) => {
      const b = make('button', cls, '', parent);
      b.type = 'button';
      b.style.cssText = 'width:100%;padding:11px;margin-bottom:8px;';
      return b;
    };
    const login = button('btn btn-cta', form);
    const create = button('btn btn-blue', form);
    const who = make('p', '', '', signed);
    const out = button('btn btn-danger', signed);
    ui = { rankBtn, open, title, form, signed, msg, name, pass, server, login, create, who, out };

    open.addEventListener('click', () => { msg.textContent = ''; render(); modal.classList.remove('hidden'); });
    close.addEventListener('click', () => modal.classList.add('hidden'));
    modal.addEventListener('keydown', (e) => e.stopPropagation());
    login.addEventListener('click', () => submit('/login'));
    create.addEventListener('click', () => submit('/register'));
    out.addEventListener('click', logout);
    document.querySelectorAll('.lang-seg button').forEach((b) => b.addEventListener('click', () => setTimeout(render, 20)));
    render();
    sync(true);
  }

  setInterval(() => sync(false), 4000);
  document.addEventListener('visibilitychange', () => sync(!document.hidden));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
