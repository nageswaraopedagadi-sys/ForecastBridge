// Passwords, sessions, invitation links and API keys. Only hashes of secrets are stored.
const crypto = require('node:crypto'), { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);
const ROLES = ['admin', 'planner', 'buyer', 'viewer', 'supplier'];
const HOURS = 36e5, SESSION = 12 * HOURS, LINK = 72 * HOURS, COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const token = () => crypto.randomBytes(32).toString('base64url');
const digest = t => crypto.createHash('sha256').update(String(t)).digest('hex');

async function hashPassword(pw) { const salt = crypto.randomBytes(16); return `${salt.toString('base64')}.${(await scrypt(pw.normalize('NFKC'), salt, 32, COST)).toString('base64')}`; }
async function checkPassword(pw, stored) {
  const [salt, want] = (stored || `${Buffer.alloc(16).toString('base64')}.${Buffer.alloc(32).toString('base64')}`).split('.').map(x => Buffer.from(x, 'base64'));
  const got = await scrypt(String(pw).normalize('NFKC'), salt, 32, COST); // Same work whether or not the account exists
  return crypto.timingSafeEqual(got, want) && !!stored;
}
const weak = pw => typeof pw !== 'string' || pw.length < 12 ? 'Use at least 12 characters.' : pw.length > 200 ? 'Use at most 200 characters.' : new Set(pw).size < 5 ? 'Use a less repetitive password.' : '';

function Auth(store) {
  const fails = new Map(); // Slows guessing, by account and by address
  const slot = k => { const f = fails.get(k); if (f && f.until < Date.now()) { fails.delete(k); return null; } return f; };
  const fail = k => { const f = slot(k) || { n: 0, until: Date.now() + 15 * 6e4 }; f.n++; fails.set(k, f); if (fails.size > 10000) for (const [x, y] of fails) if (y.until < Date.now()) fails.delete(x); };
  const pub = u => u && { id: u.id, email: u.email, name: u.name, role: u.role, supplier: u.supplier, active: !!u.active, seen: u.seen, ready: !!u.hash };
  function session(user) { const t = token(); store.run('DELETE FROM sessions WHERE expires < ?', Date.now()); store.run('INSERT INTO sessions VALUES (?, ?, ?)', digest(t), user, Date.now() + SESSION); return t; }
  const signOutAll = user => store.run('DELETE FROM sessions WHERE user = ?', user);
  return {
    ROLES, weak, pub, signOutAll, maxAge: SESSION / 1000,
    async login(email, password, ip) {
      email = String(email || '').trim().toLowerCase().slice(0, 200); password = String(password || '').slice(0, 400);
      const a = 'a:' + email, i = 'i:' + ip;
      if ((slot(a)?.n || 0) >= 8 || (slot(i)?.n || 0) >= 40) return { error: 'Too many attempts. Try again in 15 minutes.', status: 429 };
      fail(a); fail(i); // Counted before the slow check, so parallel guesses cannot slip past
      const u = store.get('SELECT * FROM users WHERE email = ?', email), ok = await checkPassword(password, u?.hash);
      if (!ok || !u.active) { store.note(u?.id ?? null, 'Failed sign-in'); return { error: 'That email and password do not match.', status: 401 }; }
      fails.delete(a); const f = fails.get(i); if (f) f.n--;
      store.run('UPDATE users SET seen = ? WHERE id = ?', store.now(), u.id); store.note(u.id, 'Signed in');
      return { token: session(u.id), user: pub(u) };
    },
    who(t) {
      if (!t) return null; const h = digest(t), s = store.get('SELECT * FROM sessions WHERE hash = ?', h);
      if (!s) return null; if (s.expires < Date.now()) { store.run('DELETE FROM sessions WHERE hash = ?', h); return null; }
      const u = store.get('SELECT * FROM users WHERE id = ? AND active = 1', s.user);
      if (u && s.expires - Date.now() < SESSION / 2) store.run('UPDATE sessions SET expires = ? WHERE hash = ?', Date.now() + SESSION, h);
      return u ? pub(u) : null;
    },
    logout: t => t && store.run('DELETE FROM sessions WHERE hash = ?', digest(t)),
    // A single-use link to choose a password; the administrator passes it on
    link(user) { const t = token(); store.run('DELETE FROM links WHERE user = ? OR expires < ?', user, Date.now()); store.run('INSERT INTO links VALUES (?, ?, ?)', digest(t), user, Date.now() + LINK); return t; },
    async useLink(t, pw) {
      const bad = weak(pw); if (bad) return { error: bad, status: 400 };
      const hash = await hashPassword(pw), h = digest(t);
      return store.tx(() => {
        const l = store.get('SELECT * FROM links WHERE hash = ? AND expires > ?', h, Date.now()), u = l && store.get('SELECT * FROM users WHERE id = ? AND active = 1', l.user);
        if (!u) return { error: 'This link has expired or was already used. Ask your administrator for a new one.', status: 400 };
        store.run('DELETE FROM links WHERE hash = ?', h); store.run('UPDATE users SET hash = ? WHERE id = ?', hash, u.id); signOutAll(u.id); store.note(u.id, 'Password set by link');
        return { token: session(u.id), user: pub(u) };
      });
    },
    async change(user, old, pw) {
      const k = 'a:' + user.email; if ((slot(k)?.n || 0) >= 8) return { error: 'Too many attempts. Try again in 15 minutes.', status: 429 };
      const bad = weak(pw); if (bad) return { error: bad, status: 400 };
      fail(k); if (!await checkPassword(old, store.get('SELECT hash FROM users WHERE id = ?', user.id).hash)) return { error: 'The current password is not right.', status: 400 };
      fails.delete(k); const hash = await hashPassword(pw); store.run('UPDATE users SET hash = ? WHERE id = ?', hash, user.id); signOutAll(user.id); store.note(user.id, 'Password changed'); return { token: session(user.id) };
    },
    add({ email, name, role, supplier }) { const id = 'u_' + crypto.randomBytes(9).toString('base64url'); store.run('INSERT INTO users (id, email, name, role, supplier, created) VALUES (?, ?, ?, ?, ?, ?)', id, email, name, role, supplier || null, store.now()); return id; },
    newKey(name) { const id = 'k_' + crypto.randomBytes(6).toString('hex'), t = 'fc_' + token(); store.run('INSERT INTO apikeys (id, name, hash, created) VALUES (?, ?, ?, ?)', id, name, digest(t), store.now()); return { id, key: t }; },
    key(t) { const k = t && store.get('SELECT * FROM apikeys WHERE hash = ?', digest(t)); if (k) store.run('UPDATE apikeys SET used = ? WHERE id = ?', store.now(), k.id); return k; }
  };
}
module.exports = { Auth, ROLES };
