const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { open } = require('./store.js'), { Auth, ROLES } = require('./auth.js'), { Cockpit, Bad } = require('./cockpit.js'), { Delivery } = require('./delivery.js');
const NAME = require('../app.json').name;
const WEB = path.join(__dirname, '..', 'web');
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8' };
const ASSETS = ['app.css', 'app.js', 'engine.js', 'pages.js', 'vendor/exceljs.min.js'];

function create(cfg) {
  const store = open(cfg.db), auth = Auth(store), cockpit = Cockpit(store), delivery = Delivery(store, { url: cfg.webhookUrl, secret: cfg.webhookSecret, log: cfg.log });
  const secure = cfg.origin.startsWith('https:'), COOKIE = secure ? '__Host-forecastbridge' : 'forecastbridge', streams = new Set();
  const files = Object.fromEntries(ASSETS.map(f => [f, fs.readFileSync(path.join(WEB, f))]));
  const brand = s => s.replaceAll('ForecastBridge', NAME.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`));
  // The same page as the hosted trial, told that a server is behind it
  const main = brand(fs.readFileSync(path.join(WEB, 'index.html'), 'utf8')).replace(/<link rel="stylesheet" href="https:[^>]*>\n/, '').replace('href="app.css"', 'href="/app.css"').replace('<script src="engine.js"></script>', '<script src="/boot.js"></script>\n<script src="/engine.js"></script>').replace('src="app.js"', 'src="/app.js"');
  const page = brand(fs.readFileSync(path.join(WEB, 'page.html'), 'utf8'));

  const head = { 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", ...(secure ? { 'strict-transport-security': 'max-age=31536000' } : {}) };
  const send = (res, status, body, type = 'application/json; charset=utf-8', extra = {}) => { res.writeHead(status, { ...head, 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(body); };
  const json = (res, x, status = 200, extra) => send(res, status, JSON.stringify(x), undefined, extra);
  const cookie = (t, age = auth.maxAge) => ({ 'set-cookie': `${COOKIE}=${t}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}` });
  const tokenOf = req => (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  const ipOf = req => cfg.trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim() || req.socket.remoteAddress : req.socket.remoteAddress;
  async function body(req, max) {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new Bad('Send JSON.', 415);
    const parts = []; let n = 0; for await (const c of req) { n += c.length; if (n > max) throw new Bad('That is too much data in one go.', 413); parts.push(c); }
    try { return cockpit.obj(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch (e) { throw e instanceof Bad ? e : new Bad('That is not valid JSON.'); }
  }
  const users = () => Object.fromEntries([{ id: 'sim', name: 'Simulation' }, ...store.all('SELECT id, name FROM users'), ...store.all('SELECT id, name FROM apikeys')].map(u => [u.id, u.name]));
  const drop = test => { for (const s of streams) if (test(s)) { s.res.end(); streams.delete(s); } };
  cockpit.listen((v, changes) => {
    for (const s of streams) {
      if (s.user.role !== 'supplier') s.res.write(`data: ${JSON.stringify({ v, changes })}\n\n`);
      else if (changes.some(c => (c.t === 'links' && c.id.endsWith('~' + s.user.supplier)) || (c.t === 'orders' && cockpit.state.links.has(c.id + '~' + s.user.supplier)))) s.res.write('data: {}\n\n');
    }
    setImmediate(() => delivery.pump());
  });

  const staff = u => { if (u.role === 'supplier') throw new Bad('Not found.', 404); }, admin = u => { if (u.role !== 'admin') throw new Bad('Not found.', 404); };
  const person = id => { const u = store.get('SELECT * FROM users WHERE id = ?', cockpit.str(id)); if (!u) throw new Bad('That person was not found.', 404); return u; };
  const inviteUrl = t => `${cfg.origin}/welcome#${t}`; // After the #, so it never reaches a server log
  const lastAdmin = u => u.role === 'admin' && u.active && store.get("SELECT count(*) n FROM users WHERE role = 'admin' AND active = 1").n < 2;

  const GET = {
    '/api/me': u => u,
    '/api/state': u => { staff(u); return { v: cockpit.version(), me: u, can: cockpit.can(u.role), users: users(), tables: Object.fromEntries(Object.entries(cockpit.state).map(([t, m]) => [t, [...m.values()].slice(t === 'events' ? -2000 : 0)])) }; },
    '/api/supplier/forecasts': u => { if (u.role !== 'supplier') throw new Bad('Not found.', 404); return { company: cockpit.E.sName(u.supplier), currency: cockpit.E.settings().currency, forecasts: cockpit.forecasts(u.supplier) }; },
    '/api/admin': u => { admin(u); const n = store.get('SELECT count(*) total, sum(delivered IS NULL) waiting, max(CASE WHEN delivered IS NULL THEN error END) error FROM outbox');
      return { me: u.id, users: store.all('SELECT * FROM users ORDER BY name').map(auth.pub), suppliers: cockpit.E.all('suppliers').map(s => ({ id: s.id, name: s.name })), keys: store.all('SELECT id, name, created, used FROM apikeys ORDER BY created'), delivery: { on: !!cfg.webhookUrl, total: n.total, waiting: n.waiting || 0, error: n.error || '' }, log: store.all('SELECT s.at, s.what, u.name FROM security s LEFT JOIN users u ON u.id = s.user ORDER BY s.seq DESC LIMIT 100') }; }
  };
  const POST = {
    '/api/action': (u, b) => { staff(u); return cockpit.act(u, cockpit.str(b.action), b.args); },
    '/api/supplier/commit': (u, b) => { if (u.role !== 'supplier') throw new Bad('Not found.', 404); const { ok, results } = cockpit.commit(u, b); return { ok, message: ok ? 'Commitment sent.' : results.find(r => !r.ok).msg }; },
    '/api/admin/user': (u, b) => {
      admin(u); const email = cockpit.str(b.email).trim().toLowerCase(), name = cockpit.str(b.name, 80).trim(), role = cockpit.str(b.role), supplier = role === 'supplier' ? cockpit.str(b.supplier) : null;
      if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Bad('Enter an email address.'); if (!name) throw new Bad('Enter a name.'); if (!ROLES.includes(role)) throw new Bad('Choose a role.');
      if (role === 'supplier' && !cockpit.state.suppliers.has(supplier)) throw new Bad('Choose which supplier this person works for.');
      if (store.get('SELECT 1 FROM users WHERE email = ?', email)) throw new Bad('Someone already uses that email address.');
      const id = auth.add({ email, name, role, supplier }); store.note(u.id, `Added ${email} as ${role}`); return { link: inviteUrl(auth.link(id)) };
    },
    '/api/admin/link': (u, b) => { admin(u); const p = person(b.id); if (!p.active) throw new Bad('Turn the account on first.'); store.note(u.id, `New password link for ${p.email}`); return { link: inviteUrl(auth.link(p.id)) }; },
    '/api/admin/active': (u, b) => { admin(u); const p = person(b.id), on = b.active === true; if (!on && lastAdmin(p)) throw new Bad('This is the only administrator.'); store.run('UPDATE users SET active = ? WHERE id = ?', on ? 1 : 0, p.id); if (!on) { auth.signOutAll(p.id); store.run('DELETE FROM links WHERE user = ?', p.id); drop(s => s.user.id === p.id); } store.note(u.id, `Turned ${on ? 'on' : 'off'} ${p.email}`); return { ok: true }; },
    '/api/admin/role': (u, b) => { admin(u); const p = person(b.id), role = cockpit.str(b.role); if (p.role === 'supplier' || role === 'supplier' || !ROLES.includes(role)) throw new Bad('Supplier accounts cannot be switched to or from staff. Add a new one.'); if (role !== 'admin' && lastAdmin(p)) throw new Bad('This is the only administrator.'); store.run('UPDATE users SET role = ? WHERE id = ?', role, p.id); drop(s => s.user.id === p.id); store.note(u.id, `Made ${p.email} ${role}`); return { ok: true }; },
    '/api/admin/key': (u, b) => { admin(u); const name = cockpit.str(b.name, 60).trim(); if (!name) throw new Bad('Name the system that will use this key.'); store.note(u.id, `Created API key ${name}`); return auth.newKey(name); },
    '/api/admin/key/delete': (u, b) => { admin(u); store.run('DELETE FROM apikeys WHERE id = ?', cockpit.str(b.id)); store.note(u.id, 'Removed an API key'); return { ok: true }; },
    '/api/admin/retry': u => { admin(u); delivery.retry(); return { ok: true }; }
  };

  // ---------- For other systems ----------
  const API = { plannedOrder: 'order', material: 'material', description: 'desc', itemType: 'type', unit: 'uom', plant: 'plant', project: 'project', projectElement: 'wbs', projectElementDescription: 'wbsDesc', planner: 'mrp', quantity: 'qty', startDate: 'start', endDate: 'end', requiredDate: 'req', bomType: 'bom', parentOrder: 'parent', purchasingGroup: 'pgrp', stock: 'stock',
    supplier: 'supplier', name: 'name', connectionId: 'anid', plants: 'plants', committedDate: 'date', unitPrice: 'price', note: 'note', requisition: 'pr', erpNumber: 'erpNo' };
  const rows = (b, key) => cockpit.list(b[key], 20000).map((r, i) => { cockpit.obj(r); const x = { _row: i + 1 }; for (const [k, v] of Object.entries(r)) { if (!Object.hasOwn(API, k)) throw new Bad(`Row ${i + 1}: unknown field "${k.slice(0, 40)}".`); x[API[k]] = k === 'bomType' ? (v === 'planning' ? 3 : 1) : k === 'plants' && Array.isArray(v) ? v.map(p => cockpit.str(p)).join(' ') : v; } return x; });
  const report = r => ({ accepted: r.results.filter(x => x.ok).length, rejected: r.results.filter(x => !x.ok).length, messages: r.results.filter(x => !x.ok).slice(0, 200).map(x => x.msg) });
  function v1(req, url, key, b) {
    const m = req.method + ' ' + url.pathname;
    if (m === 'POST /api/v1/planned-orders') return report(cockpit.system(key, 'importRows', ['orders', rows(b, 'plannedOrders'), { deleteMissing: b.fullExtract === true }]));
    if (m === 'POST /api/v1/suppliers') return report(cockpit.system(key, 'importRows', ['suppliers', rows(b, 'suppliers')]));
    if (m === 'POST /api/v1/commitments') return report(cockpit.system(key, 'importRows', ['commitments', rows(b, 'commitments')]));
    if (m === 'POST /api/v1/requisition-numbers') return report(cockpit.system(key, 'importRows', ['prnumbers', rows(b, 'requisitions')]));
    if (m === 'GET /api/v1/requisitions') { const open = url.searchParams.get('status') === 'open'; return { requisitions: cockpit.E.all('prs').filter(p => !open || !p.erpNo).sort((a, b) => a.id < b.id ? -1 : 1).map(cockpit.requisition) }; }
    if (m === 'GET /api/v1/messages') { const after = Number(url.searchParams.get('after') || 0); if (!Number.isSafeInteger(after) || after < 0) throw new Bad('"after" must be a sequence number.'); return { messages: store.all('SELECT seq, body FROM outbox WHERE seq > ? ORDER BY seq LIMIT 500', after).map(r => ({ sequence: r.seq, ...JSON.parse(r.body) })) }; }
    throw new Bad('Not found.', 404);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x'), p = url.pathname, get = req.method === 'GET' || req.method === 'HEAD';
    if (p === '/healthz') { store.get('SELECT 1'); return json(res, { ok: true }); }
    if (get && files[p.slice(1)]) return send(res, 200, files[p.slice(1)], TYPES[p.split('.').pop()], { 'cache-control': 'no-cache' });
    if (p === '/favicon.ico') { res.writeHead(204, head); return res.end(); }
    if (get && p === '/boot.js') return send(res, 200, `window.COCKPIT = { server: true, demo: ${JSON.stringify(cfg.demo || (cfg.simulate ? {} : false))} };`, TYPES.js);
    if (p.startsWith('/api/v1/')) { const key = auth.key((req.headers.authorization || '').match(/^Bearer (\S+)$/)?.[1]); if (!key) return json(res, { error: 'A valid API key is needed.' }, 401); return json(res, v1(req, url, key, get ? {} : await body(req, 20e6))); }
    const t = tokenOf(req), user = auth.who(t);
    if (get && !p.startsWith('/api/')) {
      const open = ['/login', '/welcome'].includes(p), go = to => { res.writeHead(303, { ...head, location: to }); res.end(); };
      if (!user && !open) return go('/login'); if (user && p === '/login') return go('/');
      if (p === '/') return send(res, 200, user.role === 'supplier' ? page : main, TYPES.html);
      if (open || p === '/account' || (p === '/admin' && user.role === 'admin')) return send(res, 200, page, TYPES.html);
      return send(res, 404, 'Not found', 'text/plain');
    }
    // The browser states where a request comes from; anything but this site is refused
    if (!get && req.headers.origin !== cfg.origin) throw new Bad(`This request came from another address. The application runs at ${cfg.origin}.`, 403);
    if (req.method === 'POST' && p === '/api/login') { const b = await body(req, 5000), r = await auth.login(b.email, b.password, ipOf(req)); return r.error ? json(res, { error: r.error }, r.status) : json(res, { ok: true }, 200, cookie(r.token)); }
    if (req.method === 'POST' && p === '/api/welcome') { const b = await body(req, 5000), r = await auth.useLink(cockpit.str(b.token), b.password); return r.error ? json(res, { error: r.error }, r.status) : json(res, { ok: true }, 200, cookie(r.token)); }
    if (!user) return json(res, { error: 'Please sign in.' }, 401);
    if (req.method === 'POST' && p === '/api/logout') { auth.logout(t); return json(res, { ok: true }, 200, cookie('', 0)); }
    if (req.method === 'POST' && p === '/api/password') { const b = await body(req, 5000), r = await auth.change(user, cockpit.str(b.old, 400), b.password); if (r.error) return json(res, { error: r.error }, r.status); drop(s => s.user.id === user.id); return json(res, { ok: true }, 200, cookie(r.token)); }
    if (get && p === '/api/events') { res.writeHead(200, { ...head, 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }); const s = { res, user, token: t }; streams.add(s); res.write(user.role === 'supplier' ? ': hello\n\n' : `data: ${JSON.stringify({ v: cockpit.version() })}\n\n`); req.on('close', () => streams.delete(s)); return; }
    if (get && p === '/api/admin/backup') { admin(user); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forecastbridge-')), f = path.join(dir, 'b.db'); try { await store.backup(f); store.note(user.id, 'Downloaded a backup'); return send(res, 200, fs.readFileSync(f), 'application/octet-stream', { 'content-disposition': `attachment; filename="forecastbridge-${new Date().toISOString().slice(0, 10)}.db"` }); } finally { fs.rmSync(dir, { recursive: true, force: true }); } }
    const table = get ? GET : req.method === 'POST' ? POST : {}; if (!Object.hasOwn(table, p)) throw new Bad('Not found.', 404);
    return json(res, table[p](user, get ? {} : await body(req, 20e6)));
  }
  const server = http.createServer((req, res) => handle(req, res).catch(e => { if (!(e instanceof Bad)) cfg.log(e.stack || e); if (res.headersSent) return res.destroy(); json(res, { error: e instanceof Bad ? e.message : 'Something went wrong on the server. Nothing was changed.' }, e.status || 500, e.status === 413 ? { connection: 'close' } : {}); }));
  server.requestTimeout = 60000;
  server.keepAliveTimeout = 75000; // Longer than a load balancer keeps an idle connection, so it never reuses a closed one

  // Also closes live connections whose session has ended
  const beat = setInterval(() => { drop(s => { const u = auth.who(s.token); return !u || u.role !== s.user.role; }); for (const s of streams) s.res.write(': still here\n\n'); }, 25000); beat.unref();
  let saver = null;
  if (cfg.backupDir) { fs.mkdirSync(cfg.backupDir, { recursive: true }); const go = async () => { try { await store.backup(path.join(cfg.backupDir, `forecastbridge-${new Date().toISOString().slice(0, 10)}.db`)); for (const f of fs.readdirSync(cfg.backupDir).filter(f => /^forecastbridge-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().slice(0, -14)) fs.unlinkSync(path.join(cfg.backupDir, f)); } catch (e) { cfg.log('Backup failed: ' + e.message); } }; go(); saver = setInterval(go, 864e5); saver.unref(); }
  delivery.pump();
  return { server, store, auth, cockpit, delivery, inviteUrl, close() { clearInterval(beat); clearInterval(saver); delivery.stop(); drop(() => true); return new Promise(r => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); }); } };
}
module.exports = { create };
