// The planning engine on the server: who may do what, what each side may see, and what other systems are told.
const C = require('../web/engine.js');
const PLAN = ['addSupplier', 'removeSupplier', 'publish', 'changeOrder', 'deleteOrders', 'importRows', 'saveMatching'];
const BUY = ['createPr', 'updateSource', 'setErpNo'];
const CAN = { admin: [...PLAN, ...BUY, 'saveSettings'], planner: [...PLAN, ...BUY], buyer: BUY, viewer: [], supplier: [] };

class Bad extends Error { constructor(m, status = 400) { super(m); this.status = status; } }
const str = (v, max = 200) => { if (v === undefined || v === null) return ''; if (typeof v !== 'string' && typeof v !== 'number') throw new Bad('A value has the wrong type.'); v = String(v); if (v.length > max) throw new Bad('A value is too long.'); return v; };
const list = (v, max = 5000) => { if (!Array.isArray(v)) throw new Bad('A list was expected.'); if (v.length > max) throw new Bad(`Send at most ${max} rows at a time.`); return v; };
const obj = v => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Bad('An object was expected.'); return v; };
const date = v => { v = str(v, 40); if (!v) return ''; const d = C.parseDate(v); if (!d) throw new Bad(`Cannot read the date "${v.slice(0, 40)}".`); return d; };
const num = v => { if (v === '' || v === undefined || v === null) return ''; if (typeof v !== 'number' && typeof v !== 'string') throw new Bad('A number was expected.'); const n = Number(v); if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw new Bad('A number is out of range.'); return n; };
const DATES = ['start', 'end', 'req', 'date'], NUMS = ['qty', 'price', 'stock', 'bom'];
function row(r, i) {
  obj(r); const x = { _row: Number(r._row) || i + 1 };
  for (const k of Object.keys(C.HEAD)) if (Object.hasOwn(r, k)) { if (k === 'req' && !r[k]) continue; x[k] = DATES.includes(k) ? date(r[k]) : NUMS.includes(k) ? num(r[k]) : str(r[k], 500).trim(); }
  return x;
}
const pair = x => ({ order: str(obj(x).order), supplier: str(x.supplier) });
// Arguments are rebuilt field by field: nothing from a request reaches the rules unchecked
const ARGS = {
  addSupplier: ([o, s]) => [list(o).map(x => str(x)), str(s)], removeSupplier: ([o, s]) => [str(o), str(s)], publish: ([p]) => [list(p).map(pair)],
  changeOrder: ([id, c]) => [str(id), { qty: num(obj(c).qty), start: date(c.start), end: date(c.end) }], deleteOrders: ([ids]) => [list(ids).map(x => str(x))],
  importRows: ([k, l, o]) => { k = str(k); if (!['orders', 'suppliers', 'commitments', 'prnumbers'].includes(k)) throw new Bad('Unknown kind of import.'); return [k, list(l, 20000).map(row), { deleteMissing: o?.deleteMissing === true }]; },
  createPr: ([l]) => [list(l).map(x => ({ ...pair(x), ...(x.qty === undefined ? {} : { qty: num(x.qty) }) }))], updateSource: ([l]) => [list(l).map(x => ({ material: str(obj(x).material), plant: str(x.plant), supplier: str(x.supplier) }))],
  setErpNo: ([id, n]) => [str(id), str(n)],
  saveMatching: ([n, m]) => { const e = Object.entries(obj(m)); if (e.length > 200) throw new Bad('Too many columns.'); return [str(n), Object.fromEntries(e.map(([k, v]) => [str(k), v && Object.hasOwn(C.HEAD, v) ? v : '']))]; },
  saveSettings: ([s]) => { obj(s); return [{ respDays: Math.min(90, Math.max(1, Math.round(num(s.respDays)) || 5)), defaultPgrp: str(s.defaultPgrp, 10), currency: str(s.currency, 3), finished: str(s.finished) }]; }
};

function Cockpit(store) {
  const state = C.empty(), ears = new Set(); let v = Date.now(), actor = '';
  const E = C.Engine(state, { user: () => actor });
  store.load(state);
  if (!state.settings.size) { const r = { ...C.DEFAULTS }; store.save([{ t: 'settings', id: 'main', rec: r }], []); state.settings.set('main', r); }

  function messages(changes) {
    const out = [];
    for (const { t, rec } of changes) {
      if (!rec) continue;
      if (t === 'events' && ['publish', 'update', 'cancel', 'commit'].includes(rec.type)) out.push(C.payload(rec));
      if (t === 'events' && rec.type === 'pr' && rec.qty !== undefined) out.push({ messageId: rec.id, type: 'requisition.created', sentAt: rec.at, ...requisition(state.prs.get(rec.pr)) });
    }
    return out;
  }
  const requisition = p => { const o = state.orders.get(p.order) || {}; return { requisition: p.id, erpNumber: p.erpNo || '', plannedOrder: p.order, material: p.material, description: E.mat(p.material).desc, plant: p.plant, quantity: p.qty, unit: p.uom, deliveryDate: p.date, supplier: p.supplier, unitPrice: p.price, currency: E.settings().currency, purchasingGroup: p.pgrp, purchasingOrganization: p.porg, project: o.project || '', projectElement: o.wbs || '' }; };

  // The rules are synchronous and this is the only writer, so two people can never use the same balance
  function perform(name, args, by) {
    actor = by; let r;
    try { r = E[name](...args); if (r.changes.length) store.save(r.changes, messages(r.changes)); }
    catch (e) { store.load(state); throw e; } finally { actor = ''; }
    if (r.changes.length) { v++; for (const f of ears) f(v, r.changes); }
    return { ...r, v };
  }
  const guard = (name, args) => { if (!Object.hasOwn(ARGS, name)) throw new Bad('Unknown action.'); return ARGS[name](Array.isArray(args) ? args : []); };

  // Only this supplier's own lines, and only the figures they were sent
  function forecasts(supplier) {
    return E.all('links').filter(l => l.supplier === supplier && l.status && state.orders.has(l.order)).map(l => {
      const o = state.orders.get(l.order), m = E.mat(o.material);
      return { order: l.order, material: o.material, description: m.desc, unit: m.uom, plant: o.plant, quantity: o.status === 'Deleted' ? 0 : l.sentQty, start: l.sentStart, end: l.sentEnd, due: l.dueAt, overdue: o.status === 'Active' && E.overdue(l),
        state: o.status === 'Deleted' ? 'Cancelled' : o.status === 'Completed' ? 'Closed' : l.status === 'Committed' ? 'Committed' : 'Reply needed', committed: l.cQty === null ? null : { quantity: l.cQty, date: l.cDate, price: l.cPrice, note: l.note || '' }, ordered: E.prQty(l.order, supplier) };
    });
  }
  return { E, state, Bad, version: () => v, listen(f) { ears.add(f); return () => ears.delete(f); }, forecasts, requisition,
    can: role => CAN[role] || [],
    act(user, name, args) { if (!(CAN[user.role] || []).includes(name)) throw new Bad('Your role does not allow this.', 403); return perform(name, guard(name, args), user.id); },
    commit(user, b) { obj(b); return perform('commit', [{ order: str(b.order), supplier: user.supplier, qty: num(b.qty), date: date(b.date), price: num(b.price), note: str(b.note, 500) }], user.id); },
    system(key, name, args) { return perform(name, guard(name, args), key.id); }, str, num, list, obj };
}
module.exports = { Cockpit, Bad };
