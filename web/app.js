{
const C = window.Cockpit, $ = s => document.querySelector(s), { num } = C;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => n === null || n === undefined ? '' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = s => { if (!s) return ''; if (s === C.FOREVER) return '31 Dec 9999'; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); };
const mem = { get(k, d) { try { return JSON.parse(localStorage.getItem('cockpit.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('cockpit.' + k, JSON.stringify(v)); } catch {} } };

const VIEWS = [['overview', 'Overview'], ['workbench', 'Workbench'], ['sources', 'Source list'], ['prices', 'Supplier prices'], ['reqs', 'Requisitions'], ['history', 'History'], ['portal', 'Supplier portal'], ['activity', 'Activity'], ['data', 'Data and settings']];
const S = { view: 'overview', sel: null, run: null, selErr: '', open: false, picked: new Set(), keep: new Set(), chip: 'all', q: {}, sort: {}, layout: mem.get('layout', ''), done: true, del: true, newOnly: false, newOnly: false, portal: '', draft: {}, evType: '', imp: { kind: 'orders', text: '', miss: false, table: null, name: '', map: {} }, stack: [] };
let mode = 'loading', readOnly = false, meId = '', people = {}, db = null, userNs = null, dl = null;

// ---------- Storage: memory for the sample, shared database for a real workspace ----------
let state = C.sample();
const pending = new Map(), queue = []; let busy = 0, failed = '';
const enc = id => String(id).replace(/[^A-Za-z0-9_.~:@-]/g, c => '+' + c.codePointAt(0).toString(16)) || '+';
let E = C.Engine(state, { user: () => meId });
const useState = s => { state = s; E = C.Engine(state, { user: () => meId }); };

function save(changes) {
  if (mode !== 'shared') return;
  for (const c of changes) { const k = c.t + '/' + c.id, was = pending.get(k); pending.set(k, c); if (!was || was.flying) queue.push(k); }
  pump();
}
async function writeOne(c) { const ref = db.doc(c.t + '/' + enc(c.id)); return c.rec ? ref.set(c.rec) : ref.delete(); }
function pump() {
  while (busy < 4 && queue.length) {
    const i = queue.findIndex(k => !pending.get(k)?.flying); if (i < 0) break;
    const [k] = queue.splice(i, 1), c = pending.get(k); if (!c) continue;
    c.flying = true; busy++;
    (async () => {
      for (let n = 0; ; n++) {
        try { await writeOne(c); break; }
        catch (e) {
          if (n < 4 && (e?.code === 'unavailable' || e?.code === 'resource_exhausted')) { await new Promise(r => setTimeout(r, 700 * 2 ** n + Math.random() * 400)); continue; }
          failed = e?.code === 'invalid_argument' ? 'You can look but not change this workspace.' : e?.code === 'quota_exceeded' ? 'The workspace is full, so the last change was not saved.' : 'The last change could not be saved. Check your connection and reload.';
          break;
        }
      }
      if (pending.get(k) === c) pending.delete(k);
      busy--; sync(); pump();
    })();
  }
  sync();
}
function sync() { $('#sync').textContent = failed || (mode === 'loading' ? 'Connecting…' : mode === 'server' ? 'Up to date' : mode === 'sample' ? 'Sample data' : pending.size ? 'Saving…' : readOnly ? 'View only' : 'All changes saved'); $('#sync').style.color = failed ? '#ff8a80' : ''; }

async function start() {
  render();
  if (srv) return startServer();
  if (!window.claude?.use) { mode = 'sample'; return render(); }
  window.claude.use('downloads').then(x => { dl = x; });
  const slow = setTimeout(() => { if (mode === 'loading') { mode = 'sample'; render(); } }, 10000);
  [userNs, db] = await Promise.all([window.claude.use('user'), window.claude.use('db')]);
  if (userNs) { meId = (await userNs.id()) || ''; readOnly = (await userNs.can('data.write')) === false; }
  if (!db) { clearTimeout(slow); if (mode === 'loading') mode = 'sample'; return render(); }
  let live = null, fresh = {};
  const ready = () => { clearTimeout(slow); mode = 'shared'; failed = ''; useState(live); S.sel = S.run = null; render(); };
  const got = {};
  live = C.empty();
  for (const t of C.TABLES) db.collection(t).onSnapshot(snap => {
    const m = live[t]; m.clear();
    for (const d of snap.docs) { const r = d.data(); m.set(r.id, r); }
    for (const c of pending.values()) if (c.t === t) c.rec ? m.set(c.id, c.rec) : m.delete(c.id);
    got[t] = true; fresh[t] = !snap.metadata.fromCache;
    if (mode === 'shared') { if (t === 'settings' && fresh[t] && !m.size) { mode = 'sample'; useState(C.sample()); S.sel = S.run = null; } return render(); }
    if (C.TABLES.every(x => got[x]) && live.settings.size) ready();
    else if (fresh.settings && !live.settings.size) { clearTimeout(slow); if (mode === 'loading') { mode = 'sample'; render(); } }
  }, () => { failed = 'Lost the connection to the shared workspace. Reload to try again.'; if (mode === 'loading') mode = 'sample'; sync(); render(); });
  openWorkspace = seed => {
    for (const t of C.TABLES) { live[t].clear(); for (const [k, v] of seed[t]) live[t].set(k, v); }
    ready();
    save(C.TABLES.filter(t => t !== 'settings').flatMap(t => [...seed[t].values()].map(rec => ({ t, id: rec.id, rec }))).concat({ t: 'settings', id: 'main', rec: seed.settings.get('main') }));
  };
}
let openWorkspace = null;

// One requisition run at a time, on fresh numbers, so two planners cannot order the same quantity twice
async function locked(fn) {
  if (mode !== 'shared') return fn();
  try {
    const holder = (meId || 'x') + Math.random().toString(36).slice(2), lock = await db.doc('locks/pr').acquire({ holder, ttlMs: 8000 });
    if (!lock.acquired) return toast({ results: [{ ok: false, msg: 'Someone else is creating requisitions. Try again in a few seconds.' }] });
    for (const t of ['prs', 'orders']) { const snap = await db.collection(t).get(); for (const d of snap.docs) { const r = d.data(); if (!pending.has(t + '/' + r.id)) state[t].set(r.id, r); } }
  } catch (e) { return toast({ results: [{ ok: false, msg: 'Could not check the latest requisitions, so nothing was created. Try again.' }] }); }
  fn();
}

// Every change goes through here. In the full application the server decides; otherwise the rules run in this page.
const srv = window.COCKPIT?.server ? { v: 0, role: '', can: [], users: {} } : null;
const can = a => !readOnly && (!srv || srv.can.includes(a));
async function run(action, ...args) {
  let r;
  if (srv) { try { const x = await api('/api/action', { action, args }); take(x.v, x.changes); r = x; } catch (e) { r = { ok: false, results: [{ ok: false, msg: e.message }], changes: [] }; } }
  else { r = E[action](...args); save(r.changes); }
  toast(r); render(); return r;
}
async function api(path, body) {
  let res; try { res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new Error('The server cannot be reached. Nothing was changed.'); }
  if (res.status === 401) { location.href = '/login'; throw new Error('Please sign in again.'); }
  const x = await res.json().catch(() => ({})); if (!res.ok) throw new Error(x.error || 'The server could not do that.'); return x;
}
const applyChanges = list => { for (const c of list) c.rec ? state[c.t].set(c.id, c.rec) : state[c.t].delete(c.id); };
function take(v, list) { if (v === srv.v + 1) { applyChanges(list); srv.v = v; return true; } if (v > srv.v) loadServer(); return false; }
async function loadServer() {
  const x = await api('/api/state'), s = C.empty(); for (const t of C.TABLES) for (const r of x.tables[t] || []) s[t].set(r.id, r);
  Object.assign(srv, { v: x.v, role: x.me.role, can: x.can, users: x.users }); for (const [id, name] of Object.entries(x.users)) people[id] = { name };
  meId = x.me.id; readOnly = x.me.role === 'viewer'; mode = 'server'; failed = ''; useState(s);
  $('#who').innerHTML = `${esc(x.me.name)} ${x.me.role === 'admin' ? '<a href="/admin">Admin</a>' : ''} <a href="/account">Account</a> <button id="out">Sign out</button>`;
  $('#out').onclick = () => api('/api/logout', {}).then(() => { location.href = '/login'; }); render();
}
async function startServer() {
  dl = { save: async ({ filename, data }) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); } };
  try { await loadServer(); } catch (e) { failed = e.message; return sync(); }
  const es = new EventSource('/api/events'); let first = true;
  es.onmessage = e => { const x = JSON.parse(e.data); if (x.changes ? take(x.v, x.changes) : x.v !== srv.v && (loadServer(), 0)) render(); };
  es.onopen = () => { if (!first) loadServer(); first = false; failed = ''; sync(); };
  es.onerror = () => { failed = 'Reconnecting…'; sync(); if (es.readyState === 2) setTimeout(() => location.reload(), 5000); };
}
function toast(r, title) {
  const bad = r.results.filter(x => !x.ok), good = r.results.filter(x => x.ok), el = document.createElement('div');
  if (bad.length) el.className = 'no';
  const lines = [...bad, ...good].slice(0, 12);
  el.innerHTML = lines.length === 1 && !title ? esc(lines[0].msg) : `<strong>${esc(title || (bad.length ? `${good.length} done, ${bad.length} not done` : `${good.length} done`))}</strong><ul>${lines.map(x => `<li>${x.ok ? '' : 'Not done. '}${esc(x.msg)}</li>`).join('')}${r.results.length > 12 ? `<li>and ${r.results.length - 12} more</li>` : ''}</ul>`;
  $('#toast').append(el); setTimeout(() => el.remove(), bad.length ? 9000 : 5000); while ($('#toast').children.length > 3) $('#toast').firstChild.remove();
}
const say = (ok, msg) => toast({ results: [{ ok, msg }] });
const who = id => id ? (people[id]?.name || 'Someone') : 'Sample planner';
async function names(ids) { if (!userNs) return; ids = [...new Set(ids.filter(Boolean))].filter(i => !(i in people)); if (!ids.length) return; Object.assign(people, await userNs.profiles(ids)); render(); }

// ---------- Tables ----------
const link = (act, id, text, title = '') => `<button class="link" data-act="${act}" data-id="${esc(id)}"${title ? ` title="${title}"` : ''}>${esc(text)}</button>`;
const lightHtml = r => r.light ? `<span class="lt ${r.light === 'yellow' ? 'y' : ''}" title="${esc(r.why)}">${r.light === 'green' ? 'Green' : 'Yellow'}</span>` : '';
const statusHtml = r => (r.supStatus ? `<span class="tag ${r.supStatus === 'Committed' ? 'k' : ''}">${r.supStatus}</span>` : '') + (r.overdue ? ' <span class="tag r">Overdue</span>' : '') + (r.changed ? ' <span class="tag r">Changed since sent</span>' : '');
const col = {
  light: { h: 'Traffic light', c: lightHtml, v: r => r.light },
  order: { h: 'Planned order', o: 1, c: r => link('order', r.order, r.order, 'Display planned order ') },
  peg: { h: 'Pegged requirement', o: 1, c: r => r.depth ? link('order', r.order, '↑ ' + r.o.parent, 'Trace to the order that needs this') : '', v: r => r.o.parent },
  material: { h: 'Material', o: 1, c: r => link('material', r.material, r.material, 'Display material ') },
  desc: { h: 'Material description', o: 1, c: r => `<span style="padding-left:${r.depth * 14}px">${esc(r.desc)}</span>` },
  level: { h: 'Parent/child', o: 1 }, project: { h: 'Project', o: 1 }, wbs: { h: 'Project element', o: 1 }, wbsDesc: { h: 'Element description', o: 1 },
  plant: { h: 'Plant', o: 1, c: r => link('stock', r.material + '|' + r.plant, r.plant, 'Stock and requirements list ') },
  exception: { h: 'Exception', o: 1, c: r => r.exception ? `<span class="red">${esc(r.exception)}</span>` : '' },
  planQty: { h: 'Planning qty', n: 1, o: 1 }, qty: { h: 'Present plan qty', n: 1, o: 1 }, uom: { h: 'UoM', o: 1 },
  bom: { h: 'BOM type', o: 1, c: r => r.bom === 3 ? 'Planning' : 'Actual' }, status: { h: 'Planning status', o: 1 },
  start: { h: 'Planned start', d: 1, o: 1 }, end: { h: 'Planned end', d: 1, o: 1 }, req: { h: 'Required date', d: 1, o: 1 },
  supplier: { h: 'Supplier ID' }, supplierName: { h: 'Supplier name' }, supStatus: { h: 'Supplier status', c: statusHtml }, due: { h: 'Reply due', d: 1 },
  cQty: { h: 'Committed qty', n: 1 }, cDate: { h: 'Committed date', d: 1 }, cPrice: { h: 'Committed unit price', m: 1, n: 1 }, note: { h: 'Supplier note' },
  pr: { h: 'Purchase requisition', c: r => r.prIds.map(p => link('pr', p, p, 'Display requisition ')).join(', ') }, prQty: { h: 'PR qty', n: 1 }
};
const WB = ['light', 'order', 'peg', 'material', 'desc', 'level', 'project', 'wbs', 'wbsDesc', 'plant', 'exception', 'planQty', 'qty', 'uom', 'bom', 'status', 'start', 'end', 'req', 'supplier', 'supplierName', 'supStatus', 'due', 'cQty', 'cDate', 'cPrice', 'note', 'pr', 'prQty'];
const HI = ['order', 'material', 'desc', 'wbs', 'planQty', 'plant', 'status', 'supplier', 'supplierName', 'supStatus', 'cQty', 'cDate', 'cPrice', 'pr', 'prQty'];
const LAYOUTS = { 'Collaboration': ['light', 'order', 'desc', 'exception', 'qty', 'uom', 'end', 'supplierName', 'supStatus', 'due', 'cQty', 'cDate', 'cPrice', 'note', 'prQty'], 'Conversion': ['light', 'order', 'desc', 'level', 'bom', 'status', 'qty', 'supplierName', 'cQty', 'cDate', 'cPrice', 'pr', 'prQty'] };
const cell = (d, k, r) => { const v = r[k]; return d.c ? d.c(r) : d.d ? esc(day(v)) : d.m ? money(v) : d.n ? (v === null || v === undefined ? '' : num(v)) : esc(v); };
const plain = (d, k, r) => { const v = d.v ? d.v(r) : r[k]; return v === null || v === undefined ? '' : v; };

function sorted(rows, view, cols) {
  const s = S.sort[view]; let q = (S.q[view] || '').trim().toLowerCase();
  if (q) rows = rows.filter(r => Object.keys(cols).some(k => String(plain(cols[k], k, r)).toLowerCase().includes(q)));
  if (!s) return rows; const d = cols[s.k]; if (!d) return rows;
  return [...rows].sort((a, b) => { const x = plain(d, s.k, a), y = plain(d, s.k, b); if (x === '' || y === '') return (x === '') - (y === ''); return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true })) * s.dir; });
}
function grid(view, keys, cols, rows, { pick } = {}) {
  const s = S.sort[view], big = rows.length > 300, shown = rows.slice(0, 1000);
  return `<div class="scroll" id="grid-${view}" tabindex="0" role="region" aria-label="Table"><table><thead><tr>${pick ? `<th class="pin"><span><input type="checkbox" id="all-${view}" data-act="pickall" aria-label="Select all lines" ${rows.length && rows.every(r => S.picked.has(r.key)) ? 'checked' : ''}></span></th>` : ''}${keys.map((k, i) => `<th class="${cols[k].n ? 'n ' : ''}${pick && i < 1 ? 'pin p2' : ''}" ${s?.k === k ? `aria-sort="${s.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button data-act="sort" data-id="${k}">${cols[k].h}${s?.k === k ? (s.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`).join('')}</tr></thead>
  <tbody>${shown.map(r => `<tr class="${r.first === false && !s ? 'rep ' : ''}${pick && S.picked.has(r.key) ? 'on' : ''}">${pick ? `<td class="${big ? '' : 'pin'}"><input type="checkbox" data-act="pick" data-id="${esc(r.key)}" id="pk-${esc(r.key)}" aria-label="Select ${esc(r.order || r.material)}" ${S.picked.has(r.key) ? 'checked' : ''}></td>` : ''}${keys.map((k, i) => `<td class="${cols[k].n ? 'n ' : ''}${cols[k].o ? 'ord ' : ''}${cols[k].w ? 'wrap ' : ''}${pick && i < 1 && !big ? 'pin p2' : ''}">${cell(cols[k], k, r)}</td>`).join('')}</tr>`).join('')}</tbody></table>${rows.length ? '' : '<p class="empty">Nothing matches this selection.</p>'}</div>${rows.length > 1000 ? '<p class="pad small">Showing the first 1,000 lines. The export contains all of them.</p>' : ''}`;
}
let last = { keys: [], cols: {}, rows: [], name: '' }; // What an export writes

// ---------- Selection screen ----------
const FIELDS = [['supplier', 'Supplier ID'], ['material', 'Material no.'], ['mrp', 'Planner'], ['project', 'Project'], ['wbs', 'Project element (WBS)']];
const plants = () => [...new Set(E.all('orders').map(o => o.plant).concat(E.all('suppliers').flatMap(s => s.plants)))].sort();
function ensureSel() {
  if (S.sel) return; const o = E.all('orders').find(o => o.status === 'Active');
  S.sel = { plant: o?.plant || plants()[0] || '', supplier: '', material: '', mrp: '', project: o?.project || '*', wbs: '' }; S.run = { ...S.sel }; S.selErr = '';
}
function selection() {
  ensureSel(); const on = FIELDS.filter(([k]) => S.run[k]).map(([k, l]) => `${l.toLowerCase()} ${S.run[k]}`).join(', ');
  if (!S.open) return `<div class="sel row"><span><strong>Plant ${esc(S.run.plant)}</strong>, ${esc(on)}</span><button data-act="selopen">Change selection</button></div>`;
  return `<form class="sel" id="selform"><div class="fields"><label class="f">Plant (required)<select id="s-plant" data-sel="plant">${plants().map(p => `<option ${p === S.sel.plant ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
  ${FIELDS.map(([k, l]) => `<div><label class="f" for="s-${k}">${l}</label><div class="f4" style="margin-top:4px"><input id="s-${k}" data-sel="${k}" value="${esc(S.sel[k])}" autocomplete="off"><button type="button" data-act="help" data-id="${k}" aria-label="Choose ${l}" title="Choose from a list">▾</button></div></div>`).join('')}</div>
  <div class="row"><button class="go">Execute</button><button type="button" data-act="selclear">Clear</button><button type="button" data-act="selclose">Cancel</button><span class="small">Separate values with commas. Use 10..20 for a range and PMP* for a pattern.</span></div>${S.selErr ? `<p class="red" role="alert" style="margin-top:10px">${esc(S.selErr)}</p>` : ''}</form>`;
}
const exportBtn = '<button data-act="export">Export</button>';
const search = v => `<input type="search" id="q-${v}" data-q="${v}" placeholder="Search these lines" aria-label="Search these lines" value="${esc(S.q[v] || '')}">`;

// ---------- Views ----------
const orderState = o => {
  if (o.status === 'Completed') return 'pr'; const ls = E.linksOf(o.id);
  if (ls.filter(l => l.cQty && l.cDate <= o.end).reduce((n, l) => n + l.cQty, 0) >= o.qty) return 'met';
  if (ls.some(l => l.cQty !== null && l.cQty !== undefined)) return 'risk'; return ls.some(l => l.status) ? 'wait' : 'none';
};
const STATES = [['pr', 'On requisition'], ['met', 'Commitment meets the plan'], ['risk', 'Commitment short or late'], ['wait', 'Waiting for supplier'], ['none', 'Not sent']];
const CHIPS = [['all', 'All', () => true], ['none', 'Not sent', r => r.status === 'Active' && !r.supStatus], ['wait', 'Waiting', r => r.status === 'Active' && r.supStatus === 'Sent'], ['green', 'Green', r => r.light === 'green'], ['yellow', 'Yellow', r => r.light === 'yellow'], ['changed', 'Changed since sent', r => r.changed], ['ready', 'Ready for requisition', r => r.supStatus === 'Committed' && !r.changed && E.prCheck(r.order, r.supplier).ok]];

const V = {
  overview() {
    const act = E.all('orders').filter(o => o.status !== 'Deleted'), open = act.filter(o => o.status === 'Active'), rows = E.rows(open);
    if (!act.length) return `<div class="empty"><h1>No planned orders yet</h1><p>Bring in an extract from your ERP to begin.</p><button class="go" data-act="go" data-id="data">Import planned orders</button></div>`;
    const met = open.filter(o => orderState(o) === 'met').length, n = k => rows.filter(CHIPS.find(c => c[0] === k)[2]).length, over = rows.filter(r => r.overdue).length;
    const strip = (k, name, sub, hot) => `<button data-act="chipgo" data-id="${k}" class="${hot ? 'hot' : ''}"><b>${n(k)}</b><span>${name}<small>${sub}</small></span></button>`;
    const months = {}; for (const o of act) { const m = (o.req || o.end).slice(0, 7); (months[m] ||= {})[orderState(o)] = (months[m][orderState(o)] || 0) + 1; }
    const max = Math.max(...Object.values(months).map(m => Object.values(m).reduce((a, b) => a + b, 0)));
    const todo = []; for (const r of rows) { const w = r.overdue ? `${r.supplierName} was due to reply ${day(r.due)}` : r.changed ? `Plan changed after ${r.supplierName} was told` : r.light === 'yellow' && orderState(r.o) !== 'met' ? `${r.supplierName}: ${r.why}` : r.first && r.exception ? r.exception : ''; if (w) todo.push([r, w]); }
    const sc = E.scorecard(), pc = v => v === null ? '' : Math.round(v * 100) + '%';
    return `<section class="over"><div class="read"><h1 class="big">${met}/${open.length}</h1><p>open planned orders have commitments that meet the planned quantity and date.</p></div>
    <div class="strips">${strip('none', 'Lines not sent', 'No forecast has gone to a supplier')}${strip('wait', 'Waiting for a reply', over ? `${over} overdue` : 'None overdue', over)}${strip('yellow', 'Short or late', 'Commitment misses the quantity or the date')}${strip('changed', 'Changed since sent', 'The supplier still has the old numbers', n('changed'))}${strip('ready', 'Ready for requisition', 'Committed, with nothing blocking')}</div></section>
    <section class="band two"><div><h2>Planned orders by required month</h2><div class="months">${Object.keys(months).sort().map(m => `<div class="mon"><span>${new Date(+m.slice(0, 4), m.slice(5) - 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</span><div style="width:${100 * Object.values(months[m]).reduce((a, b) => a + b, 0) / max}%">${STATES.filter(([k]) => months[m][k]).map(([k, l]) => `<span class="seg s-${k}" style="flex:${months[m][k]}" title="${l}: ${months[m][k]}">${months[m][k]}</span>`).join('')}</div></div>`).join('')}</div>
    <div class="key">${STATES.map(([k, l]) => `<span><i class="s-${k}"></i>${l}</span>`).join('')}</div></div>
    <div><h2>Needs attention</h2><ul class="list">${todo.slice(0, 7).map(([r, w]) => `<li>${link('order', r.order, r.order)}<span><strong>${esc(r.desc)}</strong><br>${esc(w)}</span></li>`).join('') || '<li><span></span>Nothing right now.</li>'}</ul>${todo.length > 7 ? `<p class="small dim">${todo.length - 7} more in the workbench</p>` : ''}</div></section>
    <section class="band"><h2 style="margin-bottom:12px">How suppliers respond</h2><div class="scroll free"><table><thead><tr>${['Supplier', 'Forecasts sent', 'Answered', 'Overdue', 'Average days to answer', 'Date met', 'Quantity met'].map((h, i) => `<th class="${i ? 'n' : ''}"><span>${h}</span></th>`).join('')}</tr></thead><tbody>${sc.map(s => `<tr><td>${esc(s.name)}</td>${[s.asked, s.answered, s.late, s.days === null ? '' : num(Math.round(s.days * 10) / 10), pc(s.onTime), pc(s.inFull)].map(v => `<td class="n">${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`;
  },
  workbench() {
    const sel = selection(), base = E.rows(E.select(S.run, o => o.status === 'Active' || S.keep.has(o.id)), S.run.supplier);
    const chip = CHIPS.find(c => c[0] === S.chip), rows = sorted(base.filter(chip[2]), 'workbench', col), lay = { ...LAYOUTS, ...mem.get('layouts', {}) }, keys = lay[S.layout] || WB;
    const have = new Set(base.map(r => r.key)); for (const k of S.picked) if (!have.has(k)) S.picked.delete(k);
    last = { keys, cols: col, rows, name: 'planned-orders' };
    const n = S.picked.size;
    return `${sel}<div class="tools">${[['addsup', 'Add supplier', 'addSupplier'], ['publish', 'Publish to supplier', 'publish'], ['prfull', 'Create PR full', 'createPr'], ['prpart', 'Create PR partial', 'createPr']].filter(b => can(b[2])).map(b => `<button data-act="${b[0]}">${b[1]}</button>`).join('')}<button data-act="selall">Select all</button><button data-act="deselall">De-select all</button><button data-act="refresh">Refresh</button>${can('deleteOrders') ? '<button class="bad" data-act="delorder">Delete order</button>' : ''}<span class="small dim">${n ? `${n} selected` : `${rows.length} lines`}</span>
    <span class="row push">${search('workbench')}<select id="layout" data-layout aria-label="Layout" style="width:auto"><option value="">All columns</option>${Object.keys(lay).map(l => `<option ${l === S.layout ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select><button data-act="layout">Columns</button>${exportBtn}</span></div>
    <div class="chips" role="group" aria-label="Filter lines">${CHIPS.map(([k, l, f]) => `<button data-act="chip" data-id="${k}" aria-pressed="${S.chip === k}">${l} ${base.filter(f).length}</button>`).join('')}</div>${grid('workbench', keys, col, rows, { pick: true })}`;
  },
  sources() {
    const sel = selection(), seen = new Set(), rows = [], t = E.today();
    for (const r of E.rows(E.select(S.run, () => true), S.run.supplier)) { const key = `${r.material}|${r.plant}|${r.supplier}`; if (!r.supplier || seen.has(key)) continue; seen.add(key);
      const s = E.all('sources').filter(s => s.material === r.material && s.plant === r.plant && s.supplier === r.supplier).sort((a, b) => a.to < b.to ? 1 : -1)[0];
      rows.push({ key, material: r.material, desc: r.desc, plant: r.plant, supplier: r.supplier, supplierName: r.supplierName, from: s?.from || '', to: s?.to || '', valid: s ? (s.from <= t && s.to >= t ? 'Valid' : 'Expired') : 'Missing', seq: s?.seq ?? null, porg: s?.porg || '', by: s ? who(s.by) : '', _by: s?.by }); }
    names(rows.map(r => r._by));
    const cols = { valid: { h: 'Record', c: r => `<span class="tag ${r.valid === 'Valid' ? 'k' : r.valid === 'Missing' ? 'r' : ''}">${r.valid}</span>` }, material: col.material, desc: { h: 'Material description' }, plant: { h: 'Plant' }, supplier: col.supplier, supplierName: col.supplierName, from: { h: 'Valid from', d: 1 }, to: { h: 'Valid to', d: 1 }, seq: { h: 'Number', n: 1 }, porg: { h: 'Purchasing org.' }, by: { h: 'Created by' } };
    const have = new Set(rows.map(r => r.key)); for (const k of S.picked) if (!have.has(k)) S.picked.delete(k);
    const out = sorted(rows, 'sources', cols); last = { keys: Object.keys(cols), cols, rows: out, name: 'source-list' };
    return `${sel}<div class="tools">${can('updateSource') ? '<button data-act="updsource">Update source list</button>' : ''}<button data-act="selall">Select all</button><button data-act="deselall">De-select all</button><span class="small dim">Records are created when a requisition is made, or here by hand, valid from today to 31 Dec 9999.</span><span class="row push">${search('sources')}${exportBtn}</span></div>${grid('sources', Object.keys(cols), cols, out, { pick: true })}`;
  },
  prices() {
    const rows = E.all('infos').flatMap(i => i.conds.map(c => ({ key: i.id + c.from, material: i.material, desc: E.mat(i.material).desc, supplier: i.supplier, supplierName: E.sName(i.supplier), plant: i.plant, porg: i.porg, price: c.price, cur: E.settings().currency, from: c.from, to: c.to, order: c.order })));
    const cols = { material: col.material, desc: { h: 'Material description' }, supplier: col.supplier, supplierName: col.supplierName, plant: { h: 'Plant' }, porg: { h: 'Purchasing org.' }, price: { h: 'Net price', n: 1, m: 1 }, cur: { h: 'Currency' }, from: { h: 'Valid from', d: 1 }, to: { h: 'Valid to', d: 1 }, order: { h: 'From planned order', c: r => link('order', r.order, r.order) } };
    const out = sorted(rows, 'prices', cols); last = { keys: Object.keys(cols), cols, rows: out, name: 'supplier-prices' };
    return `<div class="tools"><h2>Supplier prices</h2><span class="small dim">Written from supplier commitments. A new price starts a new period.</span><span class="row push">${search('prices')}${exportBtn}</span></div>${grid('prices', Object.keys(cols), cols, out)}`;
  },
  reqs() {
    const rows = E.all('prs').sort((a, b) => a.id < b.id ? 1 : -1).map(p => ({ key: p.id, ...p, desc: E.mat(p.material).desc, supplierName: E.sName(p.supplier), cur: E.settings().currency, erp: p.erpNo || '', project: state.orders.get(p.order)?.project || '', wbs: state.orders.get(p.order)?.wbs || '' }));
    const cols = { id: { h: 'Requisition', c: r => link('pr', r.id, r.id) }, erp: { h: 'ERP number', c: r => r.erp ? esc(r.erp) : '<span class="tag">Not in ERP yet</span>' }, order: { h: 'Planned order', c: r => link('order', r.order, r.order) }, material: col.material, desc: { h: 'Material description' }, qty: { h: 'Quantity', n: 1 }, uom: { h: 'UoM' }, date: { h: 'Delivery date', d: 1 }, plant: { h: 'Plant' }, supplier: col.supplier, supplierName: col.supplierName, price: { h: 'Unit price', n: 1, m: 1 }, cur: { h: 'Currency' }, pgrp: { h: 'Purchasing group' }, porg: { h: 'Purchasing org.' }, project: { h: 'Project' }, wbs: { h: 'Project element' } };
    const out = sorted(S.newOnly ? rows.filter(r => !r.erp) : rows, 'reqs', cols); last = { keys: Object.keys(cols), cols, rows: out, name: 'requisitions-for-erp' };
    return `<div class="tools"><h2>Requisitions</h2><label class="c"><input type="checkbox" id="r-new" data-flag="newOnly" ${S.newOnly ? 'checked' : ''}>Only those not in the ERP yet</label><span class="small dim">Export these to load into your ERP, then import the numbers it gives back.</span><span class="row push">${search('reqs')}${exportBtn}</span></div>${grid('reqs', Object.keys(cols), cols, out)}`;
  },
  history() {
    const sel = selection(), rows = sorted(E.rows(E.select(S.run, o => (S.done && o.status === 'Completed') || (S.del && o.status === 'Deleted')), S.run.supplier), 'history', col);
    last = { keys: HI, cols: col, rows, name: 'order-history' };
    return `${sel}<div class="tools"><label class="c"><input type="checkbox" id="h-done" data-flag="done" ${S.done ? 'checked' : ''}>Show completed</label><label class="c"><input type="checkbox" id="h-del" data-flag="del" ${S.del ? 'checked' : ''}>Show deleted</label><span class="row push">${search('history')}${exportBtn}</span></div>${grid('history', HI, col, rows)}`;
  },
  portal() {
    const sup = E.all('suppliers').filter(s => s.anid).sort((a, b) => a.name.localeCompare(b.name));
    if (!sup.length) return '<p class="empty">Add suppliers first, under Data and settings.</p>';
    if (!sup.some(s => s.id === S.portal)) S.portal = (E.all('links').find(l => l.status === 'Sent' && E.state.orders.get(l.order)?.status === 'Active') || {}).supplier || sup[0].id;
    const rank = l => { const o = E.state.orders.get(l.order); return o.status !== 'Active' ? 2 : l.status === 'Sent' ? 0 : 1; };
    const ls = E.all('links').filter(l => l.supplier === S.portal && l.status && E.state.orders.get(l.order)).sort((a, b) => rank(a) - rank(b) || (a.sentEnd < b.sentEnd ? -1 : 1));
    return `<section class="band"><div class="head"><div><h1>Forecasts for ${esc(E.sName(S.portal))}</h1><p class="dim">Try the supplier side, or enter a reply on their behalf. Do not share this page with suppliers: the other tabs show every offer.</p></div><label class="f">Show as supplier<select id="portal" data-portal>${sup.map(s => `<option value="${esc(s.id)}" ${s.id === S.portal ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label></div>
    <div class="cards">${ls.map(l => { const o = E.state.orders.get(l.order), m = E.mat(o.material), live = o.status === 'Active', d = S.draft[l.id] || {}, val = (k, x) => esc(d[k] ?? x ?? ''), id = esc(l.id);
      return `<article class="fc"><div><div class="row"><h2>${esc(m.desc)}</h2><span class="tag ${l.status === 'Committed' ? 'k' : ''}">${o.status === 'Deleted' ? 'Cancelled' : !live ? 'Closed' : l.status === 'Sent' ? 'Reply needed' : 'Committed'}</span></div><dl><dt>Planned order</dt><dd>${esc(l.order)}</dd><dt>Material</dt><dd>${esc(o.material)}</dd><dt>Forecast quantity</dt><dd><strong>${o.status === 'Deleted' ? 0 : num(l.sentQty)} ${esc(m.uom)}</strong></dd><dt>Start</dt><dd>${day(l.sentStart)}</dd><dt>Needed by</dt><dd><strong>${day(l.sentEnd)}</strong></dd>${live && l.status === 'Sent' ? `<dt>Reply by</dt><dd class="${E.overdue(l) ? 'red' : ''}">${day(l.dueAt)}</dd>` : ''}</dl></div>
      <div>${live ? `<form data-commit="${id}"><div class="fields"><label class="f">Committed quantity<input id="q~${id}" data-draft="qty" inputmode="decimal" value="${val('qty', l.cQty)}"></label><label class="f">Committed date<input id="d~${id}" type="date" data-draft="date" value="${val('date', l.cDate)}"></label><label class="f">Unit price (${esc(E.settings().currency)})<input id="p~${id}" data-draft="price" inputmode="decimal" value="${val('price', l.cPrice)}"></label></div><label class="f">Note to the planner (optional)<input id="n~${id}" data-draft="note" maxlength="500" value="${val('note', l.note)}"></label><div class="row" style="margin-top:12px"><button class="go">${l.status === 'Committed' ? 'Update commitment' : 'Send commitment'}</button><button type="button" data-act="asasked" data-id="${id}">Fill in as requested</button></div></form>` : l.cQty !== null ? `<p>Committed ${num(l.cQty)} ${esc(m.uom)} by ${day(l.cDate)} at ${money(l.cPrice)}.</p>${o.status === 'Deleted' ? '<p>The buyer cancelled this forecast.</p>' : ''}` : '<p>The buyer closed this forecast before a reply.</p>'}</div></article>`; }).join('') || '<p class="empty">No forecasts have been published to this supplier.</p>'}</div></section>`;
  },
  activity() {
    const T = { publish: 'Forecast out', update: 'Change out', cancel: 'Cancellation out', commit: 'Commitment in', supplier: 'Supplier', pr: 'Requisition', source: 'Source list', info: 'Info record', change: 'Order change', delete: 'Deletion', import: 'Import' };
    const all = E.all('events').filter(e => !S.evType || e.type === S.evType).sort((a, b) => a.id < b.id ? 1 : -1).map(e => ({ ...e, key: e.id, when: e.at, kind: T[e.type] || e.type, sup: e.supplier ? E.sName(e.supplier) : '', who: who(e.by) }));
    names(all.slice(0, 200).map(e => e.by));
    const cols = { when: { h: 'When', c: r => esc(new Date(r.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })) }, kind: { h: 'What' }, order: { h: 'Planned order', c: r => r.order ? link('order', r.order, r.order) : '' }, sup: { h: 'Supplier' }, text: { h: 'Details', w: 1 }, who: { h: 'By' }, msg: { h: 'Message', c: r => ['publish', 'update', 'cancel', 'commit'].includes(r.type) ? link('msg', r.id, 'View') : '', v: () => '' } };
    const out = sorted(all, 'activity', cols); last = { keys: Object.keys(cols).filter(k => k !== 'msg'), cols, rows: out, name: 'activity' };
    return `<div class="tools"><h2>Activity</h2><select id="evtype" data-ev aria-label="Kind of activity" style="width:auto"><option value="">Everything</option>${Object.entries(T).map(([k, l]) => `<option value="${k}" ${k === S.evType ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="row push">${search('activity')}${exportBtn}</span></div>${grid('activity', Object.keys(cols), cols, out)}`;
  },
  data() {
    const s = E.settings(), I = S.imp, H = { orders: 'Planned order, Material, Plant, Quantity, Start date, End date. Optional: Material description, Material type, UoM, Project, Project element, Planner, Required date, BOM type, Parent order', suppliers: 'Supplier ID, Supplier name, Connection ID (a network ID or email, needed before you can send to them), Plants', commitments: 'Planned order, Supplier ID, Committed qty, Committed date, Unit price, Note', prnumbers: 'Requisition, ERP number' };
    const p = I.table ? C.toRecords(I.table, I.map) : null, profs = Object.keys(s.maps || {});
    return `<section class="band two"><div><h2>Import</h2><p class="dim" style="margin:6px 0 14px">Paste from a spreadsheet or choose a file. The first row must be headings. Dates are read as day first, or as 2026-12-31.</p>
    <label class="f">What are you importing?<select id="i-kind" data-imp="kind">${[['orders', 'Planned orders from your ERP'], ['commitments', 'Supplier commitments'], ['suppliers', 'Suppliers'], ['prnumbers', 'ERP numbers for requisitions']].map(([k, l]) => `<option value="${k}" ${k === I.kind ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <p class="small" style="margin:10px 0"><strong>Headings:</strong> ${H[I.kind]}</p>
    ${profs.length ? `<label class="f" style="margin-bottom:12px">Column matching<select id="i-prof" data-prof><option value="">Automatic</option>${profs.map(n => `<option ${n === I.prof ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : ''}<label class="f">Excel or CSV file<input type="file" id="i-file" accept=".xlsx,.csv,.txt" data-file></label>
    <label class="f" style="margin-top:12px">Or paste rows<textarea id="i-text" data-imp="text" rows="6" spellcheck="false">${esc(I.text)}</textarea></label>
    ${I.kind === 'orders' ? `<label class="c"><input type="checkbox" id="i-miss" data-imp="miss" ${I.miss ? 'checked' : ''}>This is a full extract: delete active orders in these plants that are missing from it</label>` : ''}
    <div class="row" style="margin-top:10px"><button data-act="check">Check rows</button><button class="go" data-act="import" ${p && p.list.length && !p.errors.length && can('importRows') ? '' : 'disabled'}>Import${p ? ` ${p.list.length} rows` : ''}</button></div>
    ${p ? `<div style="margin-top:12px" role="status">${I.name ? `<p>${esc(I.name)}</p>` : ''}<p>${p.list.length} rows read.${p.unknown.length ? ` ${p.unknown.length} columns not matched yet.` : ''}</p>${p.keys.length ? `<h3 style="margin:14px 0 4px">Match your columns</h3><p class="small dim" style="margin-bottom:8px">Any ERP works: say what each heading means, then save it for next time.</p>${mini(['Your heading', 'Example', 'Means'], I.table[0].map((h, i) => [esc(h), esc(String(I.table[1]?.[i] ?? '').slice(0, 24)), `<select data-map="${esc(String(h ?? '').trim())}" id="map-${i}" aria-label="Meaning of ${esc(h)}" style="width:auto"><option value="">Ignore</option>${IMPORT_KEYS[I.kind].map(k => `<option value="${k}" ${p.keys[i] === k ? 'selected' : ''}>${KEYNAMES[k]}</option>`).join('')}</select>`]))}<div class="row" style="margin-top:10px"><input id="map-name" placeholder="Name, such as the ERP" aria-label="Name for this matching" maxlength="40" style="width:220px"><button data-act="mapsave">Save matching</button></div>` : ''}${p.errors.slice(0, 8).map(e => `<p class="red">${esc(e)}</p>`).join('')}</div>` : ''}</div>
    <div><h2>Settings</h2><form id="setform" style="display:grid;gap:14px;margin-top:14px"><label class="f">Days a supplier has to reply<input id="g-days" type="number" min="1" max="90" value="${esc(s.respDays)}"></label><label class="f">Default purchasing group, when the material has none<input id="g-pgrp" value="${esc(s.defaultPgrp)}" maxlength="3"></label><label class="f">Price currency<input id="g-cur" value="${esc(s.currency)}" maxlength="3"></label><label class="f">Item types that count as finished products<input id="g-fin" value="${esc(s.finished)}" maxlength="200"></label><div><button class="go" ${can('saveSettings') ? '' : 'disabled'}>Save settings</button></div></form>
    ${mode === 'shared' && !readOnly ? '<h2 style="margin-top:32px">Workspace</h2><p class="dim" style="margin:6px 0 12px">Erases every order, supplier, commitment and requisition for everyone who uses this application.</p><button class="bad" data-act="reset">Erase the workspace</button>' : ''}</div></section>`;
  }
};

const KEYNAMES = { order: 'Planned order', material: 'Material', desc: 'Material description', type: 'Material type', uom: 'Unit', plant: 'Plant', project: 'Project', wbs: 'Project element', wbsDesc: 'Element description', mrp: 'Planner', qty: 'Quantity', start: 'Start date', end: 'End date', req: 'Required date', bom: 'BOM type', parent: 'Parent order', pgrp: 'Purchasing group', stock: 'Stock', supplier: 'Supplier ID', name: 'Supplier name', anid: 'Connection ID', plants: 'Plants', date: 'Committed date', price: 'Unit price', note: 'Note', pr: 'Requisition', erpNo: 'ERP number' };
const IMPORT_KEYS = { orders: ['order', 'material', 'desc', 'type', 'uom', 'plant', 'project', 'wbs', 'wbsDesc', 'mrp', 'qty', 'start', 'end', 'req', 'bom', 'parent', 'pgrp', 'stock'], suppliers: ['supplier', 'name', 'anid', 'plants'], commitments: ['order', 'supplier', 'qty', 'date', 'price', 'note'], prnumbers: ['pr', 'erpNo'] };

// ---------- Details ----------
const facts = o => `<dl class="facts" style="margin:0">${Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
const mini = (heads, rows) => `<div class="scroll free"><table><thead><tr>${heads.map(h => `<th class="${h[0] === '#' ? 'n' : ''}"><span>${h.replace('#', '')}</span></th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td class="${heads[i][0] === '#' ? 'n' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const D = {
  order(id) {
    const o = state.orders.get(id); if (!o) return ['Planned order ' + id, '<div class="ds">This order no longer exists.</div>'];
    const m = E.mat(o.material), ls = E.rows([o]).filter(r => r.l), chain = E.pegging(o).slice(1), kids = E.childrenOf(id), sp = E.suggestSplit(id), offers = ls.some(r => r.cQty), ev = E.all('events').filter(e => e.order === id).sort((a, b) => a.id < b.id ? 1 : -1);
    names(ev.map(e => e.by));
    return [`Planned order ${id}`, `<div class="ds">${facts({ Material: `${link('material', o.material, o.material)} ${esc(m.desc)}`, Status: esc(o.status), Exception: E.exception(o) ? `<span class="red">${esc(E.exception(o))}</span>` : '', 'Present plan': `${num(o.qty)} ${esc(m.uom)}, first planned at ${num(o.planQty)}`, 'Still to order': `${num(E.openQty(o))} ${esc(m.uom)}`, Dates: `${day(o.start)} to ${day(o.end)}, required ${day(o.req)}`, WBS: `${esc(o.wbs)} ${esc(state.wbs.get(o.wbs)?.desc)}`, 'BOM type': o.bom === 3 ? 'Planning BOM' : 'Actual BOM', Plant: link('stock', o.material + '|' + o.plant, o.plant + ', stock and requirements') })}</div>
    <div class="ds"><h3>Suppliers and offers</h3>${ls.length ? mini(['Supplier', 'Light', 'Status', '#Quantity', 'Date', '#Price', '#On PR', ''], ls.map(r => [esc(r.supplierName) + (r.note ? `<br><span class="dim small" style="white-space:normal">${esc(r.note)}</span>` : ''), lightHtml(r) + (r.why && r.light === 'yellow' ? `<br><span class="small">${esc(r.why)}</span>` : ''), statusHtml(r), r.cQty === null ? '' : num(r.cQty), day(r.cDate), money(r.cPrice), r.prQty === null ? '' : num(r.prQty), !r.supStatus && can('removeSupplier') && o.status === 'Active' ? link('rmsup', id + '|' + r.supplier, 'Remove') : ''])) : '<p class="dim">No supplier yet.</p>'}
    ${o.status === 'Active' && offers && sp.plan.length ? `<div style="margin-top:16px;background:var(--soft);padding:14px"><h3>Suggested split</h3>${sp.plan.map(p => `<p>${num(p.qty)} ${esc(m.uom)} from ${esc(E.sName(p.supplier))} by ${day(p.date)}${p.late ? ' <span class="red">late</span>' : ''}</p>`).join('')}<p style="margin-top:6px"><strong>${money(sp.cost)} ${esc(E.settings().currency)}</strong>${sp.short ? `, <span class="red">${num(sp.short)} ${esc(m.uom)} still uncovered</span>` : ', covers the open quantity'}</p><p class="small dim" style="margin:6px 0 10px">On-time offers first, then the lowest price.</p><button class="go" data-act="split" data-id="${esc(id)}" ${can('createPr') ? '' : 'disabled'}>Create these requisitions</button></div>` : ''}</div>
    ${chain.length || kids.length ? `<div class="ds"><h3>Pegging</h3><ul class="peg">${[...chain].reverse().map((c, i) => `<li style="padding-left:${i * 18}px">${link('order', c.id, c.id)} ${esc(E.mat(c.material).desc)}</li>`).join('')}<li style="padding-left:${chain.length * 18}px"><strong>${esc(id)} ${esc(m.desc)}</strong></li>${kids.map(c => `<li style="padding-left:${(chain.length + 1) * 18}px">${link('order', c.id, c.id)} ${esc(E.mat(c.material).desc)} <span class="tag">${c.status === 'Completed' ? 'Converted' : 'Open'}</span></li>`).join('')}</ul></div>` : ''}
    ${o.status === 'Active' && can('changeOrder') ? `<form class="ds" id="chgform" data-id="${esc(id)}"><h3>Change the plan</h3><div class="fields"><label class="f">Quantity<input id="c-qty" inputmode="decimal" value="${o.qty}"></label><label class="f">Start<input id="c-start" type="date" value="${o.start}"></label><label class="f">End<input id="c-end" type="date" value="${o.end}"></label></div><button>Save change</button></form>` : ''}
    <div class="ds"><h3>History</h3><ul class="list">${ev.slice(0, 40).map(e => `<li><span class="small dim">${esc(new Date(e.at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }))}</span><span>${e.supplier ? esc(E.sName(e.supplier)) + ': ' : ''}${esc(e.text)}</span></li>`).join('') || '<li><span></span>Nothing yet.</li>'}</ul></div>`];
  },
  material(id) {
    const m = E.mat(id), inf = E.all('infos').filter(i => i.material === id), src = E.all('sources').filter(s => s.material === id), ps = [...new Set(E.all('orders').filter(o => o.material === id).map(o => o.plant))];
    return [`Material ${id}`, `<div class="ds">${facts({ Description: esc(m.desc), 'Material type': esc(m.type), 'Base unit': esc(m.uom), 'Purchasing group': m.pgrp ? esc(m.pgrp) : `none, ${esc(E.settings().defaultPgrp)} is used on requisitions`, Plants: ps.map(p => link('stock', id + '|' + p, p)).join(', ') })}</div><div class="ds"><h3>Prices</h3>${inf.length ? mini(['Supplier', '#Price', 'From', 'To'], inf.flatMap(i => i.conds.map(c => [esc(E.sName(i.supplier)), money(c.price), day(c.from), day(c.to)]))) : '<p class="dim">No info record yet.</p>'}</div><div class="ds"><h3>Source list</h3>${src.length ? mini(['Supplier', 'Plant', 'From', 'To'], src.map(s => [esc(E.sName(s.supplier)), esc(s.plant), day(s.from), day(s.to)])) : '<p class="dim">No source list record yet.</p>'}</div>`];
  },
  stock(key) {
    const [mat, plant] = key.split('|');
    return [`Stock and requirements, ${mat}`, `<div class="ds"><p style="margin-bottom:12px">Plant ${esc(plant)}, ${esc(E.mat(mat).desc)}</p>${mini(['Date', 'Element', 'Reference', '#Quantity', '#Available', 'Exception'], E.stockList(mat, plant).map(x => [day(x.date), x.kind, esc(x.ref), num(x.qty), x.bal < 0 ? `<span class="red">${num(x.bal)}</span>` : num(x.bal), esc(x.exc)]))}</div>`];
  },
  pr(id) {
    const p = state.prs.get(id); if (!p) return ['Requisition ' + id, '<div class="ds">Not found.</div>']; names([p.by]);
    return [`Purchase requisition ${id}`, `<div class="ds">${facts({ 'Planned order': link('order', p.order, p.order), Material: `${link('material', p.material, p.material)} ${esc(E.mat(p.material).desc)}`, Quantity: `${num(p.qty)} ${esc(p.uom)}`, 'Delivery date': day(p.date), Supplier: `${esc(p.supplier)} ${esc(E.sName(p.supplier))}`, 'Unit price': p.price === null ? 'none committed' : `${money(p.price)} ${esc(E.settings().currency)}`, Plant: esc(p.plant), 'Purchasing org.': esc(p.porg), 'Purchasing group': esc(p.pgrp), Created: `${day(p.createdAt)} by ${esc(who(p.by))}`, 'ERP number': esc(p.erpNo || 'not entered yet') })}</div>${!can('setErpNo') ? '' : `<form class="ds" id="erpform" data-id="${esc(id)}"><label class="f">Number in your ERP<input id="e-no" maxlength="60" value="${esc(p.erpNo || '')}"></label><button style="margin-top:10px">Save number</button></form>`}`];
  },
  msg(id) { const e = state.events.get(id); return [e.type === 'commit' ? 'Commitment received' : 'Forecast message', `<div class="ds"><p class="dim" style="margin-bottom:12px">What would travel to or from the supplier. ${srv ? 'Your connected systems collect it from the integration interface.' : 'This page does not send it anywhere.'}</p><h3 style="margin-bottom:8px">Neutral format, for any system</h3><pre tabindex="0">${esc(JSON.stringify(C.payload(e), null, 2))}</pre><h3 style="margin:18px 0 8px">Ariba network format</h3><pre tabindex="0">${esc(C.message(e))}</pre></div>`]; }
};
function drawer() {
  const d = $('#drawer'), t = S.stack.at(-1); if (!t) { if (d.open) d.close(); return; }
  const top = d.scrollTop, [title, html] = D[t[0]](t[1]);
  d.innerHTML = `<div class="dh"><h2>${esc(title)}</h2><span class="row">${S.stack.length > 1 ? '<button data-act="back">Back</button>' : ''}<button data-act="close">Close</button></span></div>${html}`;
  if (!d.open) d.showModal(); d.scrollTop = top;
}
const show = (k, id) => { S.stack.push([k, id]); drawer(); $('#drawer').scrollTop = 0; };
$('#drawer').addEventListener('close', () => { S.stack = []; });

let onOk = null;
function modal(title, body, ok, fn, bad) {
  const m = $('#modal'); onOk = fn;
  m.innerHTML = `<form><div class="dh"><h2>${title}</h2></div>${body}<div class="df"><button type="button" data-act="mclose">${ok ? 'Cancel' : 'Close'}</button>${ok ? `<button class="${bad ? 'bad' : 'go'}">${ok}</button>` : ''}</div></form>`;
  if (!m.open) m.showModal();
}
const pickedRows = () => [...S.picked].map(k => { const [order, supplier] = k.split('|'); return { order, supplier }; });
function need() { if (readOnly) { say(false, 'You can look but not change this workspace.'); return false; } if (!S.picked.size) { say(false, 'Select at least one line first.'); return false; } return true; }

function prDialog(items, partial) {
  const list = items.map(i => ({ ...i, ...E.prCheck(i.order, i.supplier), o: state.orders.get(i.order) }));
  // A parent whose open children are all in this run will be free once they convert
  const going = new Set(list.filter(x => x.ok).map(x => x.order));
  for (let i = 0; !partial && i < list.length; i++) for (const x of list) if (!x.ok && x.why.startsWith('Convert the child') && E.childrenOf(x.order).filter(c => c.status !== 'Completed').every(c => going.has(c.id))) { x.ok = x.after = true; x.max = afterMax(x); if (x.max > 0) going.add(x.order); else { x.ok = false; x.why = 'Nothing left to convert for this supplier'; } }
  const ok = list.filter(x => x.ok);
  modal(partial ? 'Create partial requisitions' : 'Create full requisitions', `<div class="ds">${list.map((x, i) => { const m = E.mat(x.o?.material); return `<div style="padding:9px 0;border-bottom:1px solid var(--line)"><strong>${esc(x.order)} ${esc(m.desc)}</strong><br><span>${esc(x.supplier ? E.sName(x.supplier) : 'No supplier')}</span>${!x.ok ? `<p class="red">${esc(x.why)}</p>` : partial ? `<label class="f" style="margin-top:6px">Quantity, up to ${num(x.max)} ${esc(m.uom)}<input id="pq-${i}" data-i="${i}" inputmode="decimal" autocomplete="off"></label>` : `<p>${x.after ? 'After its components, up to ' : 'Up to '}${num(x.max)} ${esc(m.uom)}</p>`}</div>`; }).join('')}${partial ? '' : '<p class="small dim" style="margin-top:10px">With several suppliers on one order, lines are filled in the order you selected them and stop at the planned quantity.</p>'}</div>`, ok.length ? 'Create' : '', () => {
    let go = ok.map(({ order, supplier }) => ({ order, supplier }));
    if (partial) { go = []; for (const [i, x] of list.entries()) { const el = $('#pq-' + i); if (el && el.value.trim()) go.push({ order: x.order, supplier: x.supplier, qty: C.parseNum(el.value) }); } if (!go.length) return say(false, 'Enter a quantity on at least one line.'), false; }
    makePr(go);
  });
}
const afterMax = x => { const l = state.links.get(E.linkId(x.order, x.supplier)); return C.round(Math.min(E.openQty(x.o), l.cQty - E.prQty(x.order, x.supplier))); };
const makePr = items => locked(async () => { S.picked.clear(); const r = await run('createPr', items); for (const i of items) if (state.orders.get(i.order)?.status === 'Completed') S.keep.add(i.order); render(); return r; });

async function exportFile(kind, name) {
  const { keys, cols, rows } = last, head = keys.map(k => cols[k].h), safe = (name.trim() || last.name).replace(/\.(xlsx|txt)$/i, '').replace(/[\\/:*?"<>|]/g, '-');
  const val = (k, r) => plain(cols[k], k, r);
  if (kind === 'txt') { const data = [head, ...rows.map(r => keys.map(k => { const v = val(k, r), x = String(v).replace(/[\t\r\n]+/g, ' '); return typeof v === 'string' && /^[=+@-]/.test(x) ? "'" + x : x; }))].map(r => r.join('\t')).join('\r\n'); return put(safe + '.txt', data, data); }
  try {
    if (!window.ExcelJS) await loadExcel();
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('ForecastBridge', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.addRow(head).font = { bold: true };
    for (const r of rows) ws.addRow(keys.map(k => { const v = val(k, r); return cols[k].d && v && v < '9000' ? new Date(v + 'T00:00:00Z') : v; }));
    ws.columns.forEach((c, i) => { c.width = Math.max(11, head[i].length + 3); if (cols[keys[i]].d) c.numFmt = 'dd mmm yyyy'; });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: head.length } };
    await put(safe + '.xlsx', new Blob([await wb.xlsx.writeBuffer()]));
  } catch (e) { say(false, 'Could not build the Excel file. Try the text file instead.'); }
}
async function put(filename, data, text) {
  if (!dl) { if (text !== undefined) { try { await navigator.clipboard.writeText(text); return say(true, 'File saving is not available here, so the table was copied to the clipboard.'); } catch {} } return say(false, 'File saving is not available in this view.'); }
  try { await dl.save({ filename, data }); say(true, `${filename} saved`); } catch (e) { if (e?.code !== 'declined') say(false, 'The file could not be saved here.'); }
}
const loadExcel = () => new Promise((ok, no) => { const s = document.createElement('script'); s.src = srv ? '/vendor/exceljs.min.js' : 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js'; s.onload = ok; s.onerror = no; document.head.append(s); });

// ---------- Clicks ----------
const A = {
  go: id => { location.hash = id; }, order: id => show('order', id), material: id => show('material', id), stock: id => show('stock', id), pr: id => show('pr', id), msg: id => show('msg', id),
  back() { S.stack.pop(); drawer(); }, close() { $('#drawer').close(); }, mclose() { $('#modal').close(); },
  sort(k) { const s = S.sort[S.view]; S.sort[S.view] = s?.k !== k ? { k, dir: 1 } : s.dir > 0 ? { k, dir: -1 } : null; render(); },
  pick(id) { S.picked.has(id) ? S.picked.delete(id) : S.picked.add(id); render(); },
  pickall() { const on = last.rows.every(r => S.picked.has(r.key)); last.rows.forEach(r => on ? S.picked.delete(r.key) : S.picked.add(r.key)); render(); },
  selall() { last.rows.forEach(r => S.picked.add(r.key)); render(); }, deselall() { S.picked.clear(); render(); },
  selopen() { S.open = true; render(); }, selclose() { S.open = false; S.sel = { ...S.run }; S.selErr = ''; render(); }, selclear() { for (const [k] of FIELDS) S.sel[k] = ''; render(); },
  chip(id) { S.chip = id; S.picked.clear(); render(); },
  chipgo(id) { const counts = {}; for (const r of E.rows(E.all('orders').filter(o => o.status === 'Active')).filter(CHIPS.find(c => c[0] === id)[2])) counts[r.plant] = (counts[r.plant] || 0) + 1; ensureSel(); const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a]); S.sel = { plant: top[0] || S.sel.plant, supplier: '', material: '', mrp: '', project: '*', wbs: '' }; S.run = { ...S.sel }; S.chip = id; S.open = false; S.picked.clear(); if (top.length > 1) say(true, `Showing plant ${top[0]}. Plant ${top.slice(1).join(', ')} has ${top.slice(1).reduce((n, p) => n + counts[p], 0)} more.`); location.hash = 'workbench'; },
  refresh() { const n = S.keep.size; S.keep.clear(); S.picked.clear(); render(); say(true, n ? `${n} completed ${n > 1 ? 'orders' : 'order'} moved to History` : 'Commitments are up to date'); },
  help(k) {
    const cur = E.matcher(S.sel[k]), src = { supplier: () => E.all('suppliers').filter(s => s.plants.includes(S.sel.plant)).map(s => [s.id, s.name]), material: () => E.all('materials').map(m => [m.id, m.desc]), mrp: () => [...new Set(E.all('orders').map(o => o.mrp))].filter(Boolean).map(x => [x, '']), project: () => [...new Set(E.all('wbs').map(w => w.project))].map(x => [x, '']), wbs: () => E.all('wbs').map(w => [w.id, w.desc]) }[k]().sort((a, b) => a[0] < b[0] ? -1 : 1);
    modal(FIELDS.find(f => f[0] === k)[1], `<div class="pick">${src.map(([v, d], i) => `<label><input type="checkbox" id="hv-${i}" value="${esc(v)}" ${cur && S.sel[k] !== '*' && cur(v) ? 'checked' : ''}><span>${esc(v)}</span><span class="dim">${esc(d)}</span></label>`).join('')}</div>`, 'Use these', () => { S.sel[k] = [...$('#modal').querySelectorAll('input:checked')].map(i => i.value).join(', '); render(); });
  },
  addsup() {
    if (!need()) return; const orders = [...new Set(pickedRows().map(p => p.order))], plant = state.orders.get(orders[0]).plant, mats = new Set(orders.map(o => state.orders.get(o).material));
    const ls = E.eligible(plant); if (!ls.length) return say(false, `No supplier is set up for plant ${plant}.`);
    modal(`Add a supplier to ${orders.length} ${orders.length > 1 ? 'orders' : 'order'}`, `<div class="pick">${ls.map((s, i) => { const inf = E.all('infos').filter(x => x.supplier === s.id && mats.has(x.material)); return `<label><input type="radio" name="sup" id="sp-${i}" value="${esc(s.id)}"><span>${esc(s.name)}<br><span class="small dim">${esc(s.id)}, connection ${esc(s.anid)}</span></span><span class="small">${inf.length && mats.size === 1 ? 'Last price ' + money(inf[0].conds.at(-1).price) : ''}</span></label>`; }).join('')}</div>`, 'Add supplier', () => { const v = $('#modal').querySelector('input:checked'); if (!v) return say(false, 'Choose a supplier.'), false; const id = v.value; S.picked.clear(); run('addSupplier', orders, id).then(() => { for (const o of orders) if (state.links.has(E.linkId(o, id))) S.picked.add(o + '|' + id); render(); }); });
  },
  publish() { if (need()) run('publish', pickedRows()).then(r => { if (r.ok) { S.picked.clear(); render(); } }); },
  prfull() { if (need()) prDialog(pickedRows(), false); }, prpart() { if (need()) prDialog(pickedRows(), true); },
  split(id) { makePr(E.suggestSplit(id).plan.map(({ order, supplier, qty }) => ({ order, supplier, qty }))); },
  delorder() { if (!need()) return; const ids = [...new Set(pickedRows().map(p => p.order))]; const told = ids.filter(o => E.linksOf(o).some(l => l.status)).length; modal(`Delete ${ids.length} planned ${ids.length > 1 ? 'orders' : 'order'}?`, `<div class="ds"><p>${esc(ids.join(', '))}</p><p style="margin-top:8px">${told ? `${told} went to suppliers, who will get a zero quantity.` : 'No supplier has seen these.'} This cannot be undone.</p></div>`, 'Delete', () => { S.picked.clear(); run('deleteOrders', ids); }, true); },
  rmsup(id) { run('removeSupplier', ...id.split('|')); },
  updsource() { if (need()) { const items = [...S.picked].map(k => { const [material, plant, supplier] = k.split('|'); return { material, plant, supplier }; }); S.picked.clear(); run('updateSource', items); } },
  export() { modal('Export this table', `<div class="ds"><label class="f">File name<input id="x-name" value="${last.name}-${E.today()}"></label><div style="margin-top:10px"><label class="c"><input type="radio" name="fmt" id="x-xlsx" value="xlsx" checked>Excel</label><label class="c"><input type="radio" name="fmt" id="x-txt" value="txt">Text file, tab separated</label></div><p class="small dim">${last.rows.length} lines, with the columns and filters you see now.</p></div>`, 'Save file', () => { exportFile($('#x-txt').checked ? 'txt' : 'xlsx', $('#x-name').value); }); },
  layout() {
    const lay = { ...LAYOUTS, ...mem.get('layouts', {}) }, on = new Set(lay[S.layout] || WB);
    modal('Columns', `<div class="ds"><label class="f">Layout name<input id="l-name" value="${esc(LAYOUTS[S.layout] ? '' : S.layout)}" placeholder="My layout" maxlength="40"></label></div><div class="pick">${WB.map(k => `<label><input type="checkbox" id="lc-${k}" value="${k}" ${on.has(k) ? 'checked' : ''}><span>${col[k].h}</span></label>`).join('')}</div>`, 'Save layout', () => { const n = $('#l-name').value.trim(), ks = [...$('#modal').querySelectorAll('.pick input:checked')].map(i => i.value); if (!n || LAYOUTS[n]) return say(false, 'Give the layout a name of its own.'), false; if (!ks.length) return say(false, 'Keep at least one column.'), false; const mine = mem.get('layouts', {}); mine[n] = ks; mem.set('layouts', mine); S.layout = n; mem.set('layout', n); render(); });
  },
  asasked(id) { const l = state.links.get(id); S.draft[id] = { ...S.draft[id], qty: l.sentQty, date: l.sentEnd }; render(); document.getElementById('p~' + id)?.focus(); },
  check() { S.imp.name = ''; S.imp.table = C.parseTable(S.imp.text); if (!S.imp.table.length) { S.imp.table = null; say(false, 'Paste some rows first.'); } render(); },
  import() {
    if (readOnly) return say(false, 'You can look but not change this workspace.');
    const go = async () => { const r = await run('importRows', S.imp.kind, C.toRecords(S.imp.table, S.imp.map).list, { deleteMissing: S.imp.miss }); if (r.results.some(x => x.ok)) S.imp = { ...S.imp, text: '', table: null, miss: false, name: '' }; render(); };
    if (S.imp.kind === 'orders' && S.imp.miss) { const l = C.toRecords(S.imp.table, S.imp.map).list, ids = new Set(l.map(r => r.order)), pl = new Set(l.map(r => r.plant)), gone = E.all('orders').filter(o => o.status === 'Active' && pl.has(o.plant) && !ids.has(o.id)); if (gone.length) return modal(`Delete ${gone.length} missing orders?`, `<div class="ds"><p>${esc(gone.slice(0, 30).map(o => o.id).join(', '))}</p><p style="margin-top:8px">They are active here but not in this extract. Suppliers who were told get a zero quantity.</p></div>`, 'Import and delete', go, true); }
    go();
  },
  mapsave() { const n = $('#map-name').value.trim(); if (!n) return say(false, 'Give this matching a name first.'); if (readOnly) return say(false, 'You can look but not change this workspace.'); const p = C.toRecords(S.imp.table, S.imp.map), m = {}; S.imp.table[0].forEach((h, i) => { m[String(h ?? '').trim()] = p.keys[i] || ''; }); S.imp.prof = n; S.imp.map = m; run('saveMatching', n, m); },
  start(kind) { let seed = state; if (kind === 'blank') { seed = C.empty(); seed.settings.set('main', { ...C.DEFAULTS }); } openWorkspace(seed); location.hash = kind === 'blank' ? 'data' : S.view; },
  reset() { modal('Erase the workspace?', '<div class="ds"><p>Every order, supplier, commitment and requisition goes, for everyone. This cannot be undone.</p></div>', 'Erase everything', () => { const ch = C.TABLES.flatMap(t => [...state[t].keys()].map(id => ({ t, id, rec: null }))); for (const t of C.TABLES) state[t].clear(); save(ch); mode = 'sample'; useState(C.sample()); S.sel = S.run = null; location.hash = 'overview'; render(); }, true); }
};
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) A[b.dataset.act](b.dataset.id); });
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target;
  if (f.id === 'selform') { const err = E.checkSelection(S.sel); S.selErr = err; if (!err) { S.run = { ...S.sel }; S.open = false; S.picked.clear(); } render(); }
  else if (f.dataset.commit) { const id = f.dataset.commit, [order, supplier] = id.split('~'), v = k => f.querySelector(`[data-draft=${k}]`).value, n = k => v(k).trim() === '' ? '' : C.parseNum(v(k)); if (readOnly) return say(false, 'You can look but not change this workspace.'); run('commit', { order, supplier, qty: n('qty'), date: v('date'), price: n('price'), note: v('note') }).then(r => { if (r.ok) { delete S.draft[id]; render(); } }); }
  else if (f.id === 'chgform') run('changeOrder', f.dataset.id, { qty: C.parseNum($('#c-qty').value), start: $('#c-start').value, end: $('#c-end').value }).then(drawer);
  else if (f.id === 'erpform') run('setErpNo', f.dataset.id, $('#e-no').value).then(drawer);
  else if (f.id === 'setform') { if (readOnly) return say(false, 'You can look but not change this workspace.'); run('saveSettings', { respDays: Math.min(90, Math.max(1, Math.round(+$('#g-days').value) || 5)), defaultPgrp: $('#g-pgrp').value.trim() || '001', currency: $('#g-cur').value.trim().toUpperCase() || 'USD', finished: $('#g-fin').value.trim() }); }
  else if (f.closest('#modal')) { const fn = onOk; if (fn && fn() !== false && onOk === fn) $('#modal').close(); }
});
document.addEventListener('input', e => { const t = e.target, d = t.dataset;
  if (d.sel) S.sel[d.sel] = t.value; else if (d.q) { S.q[d.q] = t.value; render(); } else if (d.draft) { const id = t.closest('form').dataset.commit; (S.draft[id] ||= {})[d.draft] = t.value; } else if (d.imp === 'text') { S.imp.text = t.value; } });
document.addEventListener('change', async e => { const t = e.target, d = t.dataset;
  if (d.map !== undefined) { S.imp.map = { ...S.imp.map, [d.map]: t.value }; if (t.value) { const now = C.toRecords(S.imp.table, S.imp.map).keys; S.imp.table[0].forEach((h, i) => { const k = String(h ?? '').trim(); if (k !== d.map && now[i] === t.value) S.imp.map[k] = ''; }); } render(); }
  else if ('prof' in d) { S.imp.prof = t.value; S.imp.map = { ...(E.settings().maps[t.value] || {}) }; render(); }
  else if (d.flag) { S[d.flag] = t.checked; render(); } else if ('layout' in d) { S.layout = t.value; mem.set('layout', t.value); render(); } else if ('portal' in d) { S.portal = t.value; render(); } else if ('ev' in d) { S.evType = t.value; render(); }
  else if (d.imp === 'kind') { S.imp.kind = t.value; S.imp.table = null; S.imp.map = {}; S.imp.prof = ''; render(); } else if (d.imp === 'miss') S.imp.miss = t.checked;
  else if ('file' in d && t.files[0]) { const f = t.files[0]; try { if (/\.xlsx$/i.test(f.name)) { if (!window.ExcelJS) await loadExcel(); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await f.arrayBuffer()); const out = []; wb.worksheets[0].eachRow(r => { const row = []; for (let i = 1; i <= r.cellCount; i++) { const v = r.getCell(i).value; row.push(v && typeof v === 'object' && !(v instanceof Date) ? (v.result ?? v.text ?? (v.richText || []).map(x => x.text).join('')) : v); } out.push(row); }); S.imp.table = out; } else S.imp.table = C.parseTable(await f.text()); S.imp.name = f.name; } catch { say(false, 'Could not read that file. Save it as .xlsx or .csv and try again.'); } render(); }
});

// ---------- Drawing. Keeps focus, caret and scroll where they were ----------
function render() {
  const v = $('#view'), a = document.activeElement, id = v.contains(a) ? a.id : '', act = v.contains(a) && !id ? [a.dataset.act, a.dataset.id] : null; let caret = null; try { caret = id && [a.selectionStart, a.selectionEnd]; } catch {}
  const pos = [...v.querySelectorAll('.scroll[id],.chips')].map(x => [x.id, x.scrollLeft, x.scrollTop]), file = id === 'i-file';
  $('#nav').innerHTML = VIEWS.filter(x => !srv || x[0] !== 'portal').map(([k, l]) => `<a href="#${k}" ${k === S.view ? 'aria-current="page"' : ''}>${l}</a>`).join('');
  $('#banner').innerHTML = window.COCKPIT?.demo && mode === 'server' ? '<p><strong>Simulated data.</strong> Simulated suppliers answer a new forecast within a minute. Bellwood Drives answers only when you sign in as the supplier.</p>' : mode === 'sample' ? `<p><strong>You are trying the application with made-up data.</strong> Changes disappear when you reload.</p>${openWorkspace && !readOnly ? '<button class="go" data-act="start" data-id="sample">Keep this data and save changes</button><button data-act="start" data-id="blank">Start with my own data</button>' : ''}` : readOnly && mode === 'shared' ? '<p>You can look around, but only contributors can change things.</p>' : '';
  sync();
  if (mode === 'loading') { v.innerHTML = '<p class="empty">Opening the workspace…</p>'; return; }
  v.innerHTML = V[S.view]();
  for (const [i, x, y] of pos) { const el = i ? document.getElementById(i) : v.querySelector('.chips'); if (el) { el.scrollLeft = x; el.scrollTop = y; } }
  if (id && !file) { const el = document.getElementById(id); if (el && document.activeElement !== el) { el.focus({ preventScroll: true }); try { if (caret && caret[0] !== null) el.setSelectionRange(...caret); } catch {} } }
  else if (act?.[0]) [...v.querySelectorAll('[data-act]')].find(b => b.dataset.act === act[0] && b.dataset.id === act[1])?.focus({ preventScroll: true });
  if (S.stack.length && !$('#drawer').contains(document.activeElement?.closest?.('input'))) drawer();
}
function route() { const h = location.hash.slice(1), n = VIEWS.some(v => v[0] === h && !(srv && h === 'portal')) ? h : 'overview'; if (n !== S.view) { S.view = n; S.picked.clear(); S.stack = []; drawer(); scrollTo(0, 0); } render(); $('#nav [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
addEventListener('hashchange', route);
const hot = window.claude?.hot, boot = d => { if (d?.sel) { Object.assign(S, { sel: d.sel, run: d.run, draft: d.draft || {}, chip: d.chip || 'all' }); S.imp = { ...S.imp, ...d.imp }; } if (d?.sample) { const s = C.empty(); for (const t of C.TABLES) for (const r of d.sample[t] || []) s[t].set(r.id, r); useState(s); } route(); start(); };
hot?.snapshot?.(() => ({ sel: S.sel, run: S.run, draft: S.draft, chip: S.chip, imp: { kind: S.imp.kind, text: S.imp.text }, sample: mode === 'sample' ? Object.fromEntries(C.TABLES.map(t => [t, [...state[t].values()]])) : null }));
if (hot?.ready) hot.ready(boot); else boot(hot?.data);
}
