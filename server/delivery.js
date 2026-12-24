// Pushes messages to one address, in order, signed, and tries again until it is accepted.
const crypto = require('node:crypto');
function Delivery(store, { url, secret, log = () => {} }) {
  let timer = null, busy = false, stopped = false, wait = 0;
  async function pump() {
    if (busy || stopped || !url) return; busy = true; clearTimeout(timer); let next = 0;
    try {
      for (;;) {
        const m = store.get('SELECT * FROM outbox WHERE delivered IS NULL ORDER BY seq LIMIT 1'); if (!m || stopped) break;
        const at = String(Math.floor(Date.now() / 1000)), sign = crypto.createHmac('sha256', secret).update(`${at}.${m.body}`).digest('hex'); let err = '';
        try { const r = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), headers: { 'content-type': 'application/json', 'x-forecastbridge-sequence': String(m.seq), 'x-forecastbridge-timestamp': at, 'x-forecastbridge-signature': `sha256=${sign}` }, body: m.body }); await r.body?.cancel(); if (!r.ok) err = `Answered ${r.status}`; }
        catch (e) { err = String(e.cause?.code || e.name || 'Failed'); }
        if (stopped) break;
        if (err) { store.run('UPDATE outbox SET tries = tries + 1, error = ? WHERE seq = ?', err, m.seq); wait = Math.min(600000, wait ? wait * 2 : 5000); next = wait; log(`Delivery of message ${m.seq} failed: ${err}`); break; }
        store.run('UPDATE outbox SET delivered = ?, tries = tries + 1, error = NULL WHERE seq = ?', store.now(), m.seq); wait = 0;
      }
    } finally { busy = false; if (next && !stopped) { timer = setTimeout(pump, next); timer.unref(); } }
  }
  return { pump, retry() { wait = 0; return pump(); }, stop() { stopped = true; clearTimeout(timer); } };
}
module.exports = { Delivery };
