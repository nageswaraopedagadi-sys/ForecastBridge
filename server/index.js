// npm start           the real application
// npm run demo        simulated data, on this computer only
// npm run demo:reset  the same, starting over with fresh data
// SIMULATION=1        the real application, sign-ins included, filled with simulated data (for a trial on a server)
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 16)) { console.error(`This application needs Node.js 22.16 or newer. This computer has ${process.versions.node}. Get the current version from https://nodejs.org`); process.exit(1); }
const fs = require('node:fs'), path = require('node:path');
const { create } = require('./server.js'), C = require('../web/engine.js'), simulation = require('./simulation.js'), { name } = require('../app.json');
const demo = process.argv.includes('--demo'), env = process.env, port = Number(env.PORT || 3000), root = path.join(__dirname, '..');
const simulate = demo || env.SIMULATION === '1';
const cfg = { demo, simulate, db: demo ? path.join(root, 'data', 'demo.db') : env.DATABASE_FILE || path.join(root, 'data', 'forecastbridge.db'), origin: demo ? `http://localhost:${port}` : (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, ''), trustProxy: env.TRUST_PROXY === '1',
  webhookUrl: demo ? '' : env.WEBHOOK_URL || '', webhookSecret: env.WEBHOOK_SECRET || '', backupDir: demo ? '' : env.BACKUP_DIR || '', log: m => console.error(new Date().toISOString(), m) };
const stop = m => { console.error(m); process.exit(1); };
if (cfg.webhookUrl && cfg.webhookSecret.length < 32) stop('WEBHOOK_SECRET must hold at least 32 characters when WEBHOOK_URL is set.');
if (cfg.origin.startsWith('http:') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(cfg.origin)) stop('PUBLIC_URL must start with https:// so that passwords are never sent in the clear.');
const DEMO_PASSWORD = 'demo-forecast-2027'; // Only ever used by the demo, which listens on this computer alone

(async () => {
  if (demo && process.argv.includes('--reset')) for (const end of ['', '-wal', '-shm']) fs.rmSync(cfg.db + end, { force: true });
  const people = [['planner@example.com', 'Priya Planner', 'planner'], ['buyer@example.com', 'Ben Buyer', 'buyer'], ['supplier@example.com', 'Sam Supplier', 'supplier', simulation.DEMO_SUPPLIER], ['admin@example.com', 'Ada Admin', 'admin']];
  if (demo) cfg.demo = { password: DEMO_PASSWORD, people: people.map(([email, , role]) => ({ email, label: role[0].toUpperCase() + role.slice(1) })) }; // Shown on the sign-in page
  let app; try { app = create(cfg); } catch (e) { if (/locked/.test(e.message)) stop('The application is already running with this data. Stop the other one first (Ctrl+C in its window).'); throw e; }
  // Simulated and real data never share a database
  const marked = !!app.store.get("SELECT 1 FROM meta WHERE k = 'simulated'"), used = !!app.store.get("SELECT 1 FROM records WHERE t <> 'settings' LIMIT 1");
  if (marked && !simulate) stop('This database holds simulated data. Set DATABASE_FILE to a new file for real data, or set SIMULATION=1.');
  if (simulate && used && !marked) stop('This database holds other data. Simulated data needs an empty database of its own.');
  if (simulate) {
    if (!app.cockpit.state.orders.size) {
      const s = simulation.build(); app.store.save(C.TABLES.flatMap(t => [...s[t].values()].map(rec => ({ t, id: rec.id, rec }))), []); app.store.load(app.cockpit.state);
      app.store.run("INSERT OR IGNORE INTO meta (k, v) VALUES ('simulated', '1')");
    }
    simulation.partners(app.cockpit, { skip: [simulation.DEMO_SUPPLIER], log: cfg.log });
  }
  if (demo) {
    if (!app.store.get('SELECT 1 FROM users')) {
      for (const [email, who, role, supplier] of people) await app.auth.useLink(app.auth.link(app.auth.add({ email, name: who, role, supplier })), DEMO_PASSWORD);
    }
    app.server.on('listening', () => console.log(`\n${name} is ready. Open ${cfg.origin}\n\n${people.map(p => `  ${p[2].padEnd(9)} ${p[0]}`).join('\n')}\n  Password for all four: ${DEMO_PASSWORD}\n\nKeep this window open. Press Ctrl+C to stop.`));
  } else {
    if (!app.store.get("SELECT 1 FROM users WHERE role = 'admin' AND active = 1 AND hash IS NOT NULL")) {
      const email = (env.ADMIN_EMAIL || '').trim().toLowerCase(); if (!email) stop('Set ADMIN_EMAIL to the email address of the first administrator.');
      const id = app.store.get('SELECT id FROM users WHERE email = ?', email)?.id || app.auth.add({ email, name: 'Administrator', role: 'admin' });
      console.log(`Open this within three days to choose the administrator password. It works once:\n${app.inviteUrl(app.auth.link(id))}`);
    }
    app.server.on('listening', () => console.log(`${name} is running at ${cfg.origin}`));
  }
  app.server.on('error', e => stop(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Choose another, for example: PORT=3001 npm run demo (Windows: set PORT=3001 first)` : e.message));
  app.server.listen(port, demo ? '127.0.0.1' : env.HOST || '0.0.0.0');
  let ending = false; for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { if (ending) return; ending = true; app.close().then(() => process.exit(0)); });
})().catch(e => stop(e.stack || e.message));
