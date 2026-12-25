'use strict';
// Username + password accounts. Uses Postgres if DATABASE_URL is set, else accounts.json.
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

function makeStore() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    const db = new Pool({ connectionString: process.env.DATABASE_URL });
    db.on('error', (e) => console.error('[accounts] database', e.message));
    const ready = db.query('CREATE TABLE IF NOT EXISTS mruno_users (name text PRIMARY KEY, record jsonb NOT NULL)');
    ready.catch((e) => console.error('[accounts] database', e.message));
    const ranks = db.query('CREATE TABLE IF NOT EXISTS mruno_rank (name text PRIMARY KEY, wins int NOT NULL, losses int NOT NULL)');
    ranks.catch((e) => console.error('[accounts] database', e.message));
    return {
      async get(name) {
        await ready;
        const r = await db.query('SELECT record FROM mruno_users WHERE name=$1', [name]);
        return r.rows[0] ? r.rows[0].record : null;
      },
      async create(name, rec) {
        await ready;
        const r = await db.query('INSERT INTO mruno_users VALUES ($1,$2) ON CONFLICT DO NOTHING', [name, rec]);
        return r.rowCount === 1;
      },
      async put(name, rec) {
        await db.query('UPDATE mruno_users SET record=$2 WHERE name=$1', [name, rec]);
      },
      async addResult(name, won) {
        await ranks;
        await db.query(`INSERT INTO mruno_rank VALUES ($1,$2,$3) ON CONFLICT (name)
          DO UPDATE SET wins = mruno_rank.wins + $2, losses = mruno_rank.losses + $3`, [name, won ? 1 : 0, won ? 0 : 1]);
      },
      async top() {
        await ranks;
        return (await db.query('SELECT name, wins, losses FROM mruno_rank ORDER BY wins DESC, losses ASC LIMIT 20')).rows;
      }
    };
  }
  console.warn('[accounts] No DATABASE_URL: saving to accounts.json (lost if your host wipes its disk)');
  const file = path.join(__dirname, 'accounts.json');
  const users = new Map(fs.existsSync(file) ? Object.entries(JSON.parse(fs.readFileSync(file, 'utf8'))) : []);
  const flush = () => {
    fs.writeFileSync(file + '.tmp', JSON.stringify(Object.fromEntries(users)));
    fs.renameSync(file + '.tmp', file);
  };
  return {
    async get(name) { return users.get(name) || null; },
    async create(name, rec) { if (users.has(name)) return false; users.set(name, rec); flush(); return true; },
    async put(name, rec) { users.set(name, rec); flush(); },
    async addResult(name, won) {
      const rec = users.get(name);
      if (!rec) return;
      rec.wins = (rec.wins || 0) + (won ? 1 : 0);
      rec.losses = (rec.losses || 0) + (won ? 0 : 1);
      flush();
    },
    async top() {
      return [...users].map(([name, r]) => ({ name, wins: r.wins || 0, losses: r.losses || 0 }))
        .filter((r) => r.wins + r.losses > 0)
        .sort((a, b) => b.wins - a.wins || a.losses - b.losses).slice(0, 20);
    }
  };
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hashPassword = async (pw, salt) => (await scrypt(pw, salt, 64)).toString('hex');

const hits = new Map();
function tooMany(key, max) {
  const now = Date.now();
  const h = hits.get(key);
  if (!h || now > h.until) { hits.set(key, { n: 1, until: now + 5 * 60 * 1000 }); return false; }
  h.n += 1;
  return h.n > max;
}

module.exports = function accounts(app) {
  const store = makeStore();
  const api = express.Router();
  app.set('trust proxy', 1);
  api.use((req, res, next) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.set('Access-Control-Allow-Methods', 'GET, POST, PUT');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  api.use(express.json({ limit: '64kb' }));

  const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
    console.error('[accounts]', e.message);
    res.status(500).json({ error: 'Server error' });
  });
  const newToken = (rec) => {
    const token = crypto.randomBytes(32).toString('hex');
    rec.tokens = [...(rec.tokens || []), sha(token)].slice(-5); // up to 5 devices
    return token;
  };
  const credentials = (req, res) => {
    const name = String(req.body?.name || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!/^[a-z0-9_]{3,20}$/.test(name)) { res.status(400).json({ error: 'Username: 3-20 letters, numbers or _' }); return null; }
    if (password.length < 8 || password.length > 100) { res.status(400).json({ error: 'Password: at least 8 characters' }); return null; }
    if (tooMany(`${req.ip}|${name}`, 10) || tooMany(req.ip, 40)) { res.status(429).json({ error: 'Too many tries, wait 5 minutes' }); return null; }
    return { name, password };
  };
  const cleanData = (d) => (typeof d === 'string' && d.length < 30000 ? d : '');

  api.post('/register', wrap(async (req, res) => {
    const c = credentials(req, res);
    if (!c) return;
    const salt = crypto.randomBytes(16).toString('hex');
    const rec = { salt, hash: await hashPassword(c.password, salt), data: cleanData(req.body.data), version: 1 };
    const token = newToken(rec);
    if (!(await store.create(c.name, rec))) return res.status(409).json({ error: 'Username already taken' });
    res.json({ name: c.name, token, data: rec.data, version: rec.version });
  }));

  api.post('/login', wrap(async (req, res) => {
    const c = credentials(req, res);
    if (!c) return;
    const rec = await store.get(c.name);
    const hash = await hashPassword(c.password, rec ? rec.salt : 'none');
    if (!rec || !crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(rec.hash))) {
      return res.status(401).json({ error: 'Wrong username or password' });
    }
    const token = newToken(rec);
    await store.put(c.name, rec);
    res.json({ name: c.name, token, data: rec.data, version: rec.version });
  }));

  // The token is "Bearer name:secret"
  const auth = async (req, res) => {
    const [name, token] = String(req.get('Authorization') || '').replace(/^Bearer /, '').split(':');
    const rec = name && token ? await store.get(name) : null;
    if (!rec || !rec.tokens.includes(sha(token))) { res.status(401).json({ error: 'Please log in again' }); return null; }
    return { name, rec };
  };

  api.get('/save', wrap(async (req, res) => {
    const u = await auth(req, res);
    if (u) res.json({ data: u.rec.data, version: u.rec.version });
  }));

  api.put('/save', wrap(async (req, res) => {
    const u = await auth(req, res);
    if (!u) return;
    const data = cleanData(req.body?.data);
    if (!data) return res.status(400).json({ error: 'Bad save' });
    // Another device saved first: send its copy back instead of overwriting it.
    if (req.body.version !== u.rec.version) return res.status(409).json({ data: u.rec.data, version: u.rec.version });
    u.rec.data = data;
    u.rec.version += 1;
    await store.put(u.name, u.rec);
    res.json({ version: u.rec.version });
  }));

  api.get('/leaderboard', wrap(async (_req, res) => res.json({ top: await store.top() })));

  app.use('/api', api);

  // Used by rank.js
  return {
    async verify(value) {
      const [name, token] = String(value || '').split(':');
      const rec = name && token ? await store.get(name) : null;
      return rec && rec.tokens.includes(sha(token)) ? name : null;
    },
    addResult: (name, won) => store.addResult(name, won)
  };
};
