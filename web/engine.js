// Planning rules for the application. No page code in here: the browser loads it, and so do the tests.
(function (root) {
  const TABLES = ['suppliers', 'materials', 'wbs', 'orders', 'links', 'prs', 'sources', 'infos', 'events', 'settings'];
  const FOREVER = '9999-12-31', MAX_SUPPLIERS = 3;
  const DEFAULTS = { id: 'main', respDays: 5, defaultPgrp: '001', currency: 'USD', finished: 'Finished, FG, FERT', maps: {} };

  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return iso(new Date(y, m - 1, d + n)); };
  const dayDiff = (a, b) => { const t = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((t(b) - t(a)) / 864e5); };
  const round = n => Math.round(n * 1000) / 1000;
  const num = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 3 });
  const purchOrg = plant => plant; // One purchasing organisation per plant

  function empty() { const s = {}; for (const t of TABLES) s[t] = new Map(); return s; }

  function Engine(state, opts = {}) {
    const now = opts.now || (() => new Date());
    const user = opts.user || (() => '');
    let changes = [], evSeq = 0;

    const today = () => iso(now());
    const settings = () => ({ ...DEFAULTS, ...(state.settings.get('main') || {}) });
    const all = t => [...state[t].values()];
    const put = (t, rec) => { state[t].set(rec.id, rec); changes.push({ t, id: rec.id, rec }); return rec; };
    const drop = (t, id) => { state[t].delete(id); changes.push({ t, id, rec: null }); };
    const flush = () => { const m = new Map(); for (const c of changes) m.set(c.t + '/' + c.id, c); changes = []; return [...m.values()]; };
    const log = (type, o) => {
      const at = now().toISOString();
      put('events', { id: `${at.replace(/[^0-9]/g, '')}-${String(++evSeq).padStart(4, '0')}-${Math.random().toString(36).slice(2, 6)}`, at, type, by: user(), ...o });
    };

    // ---------- Reading ----------
    const linkId = (o, s) => `${o}~${s}`;
    const linksOf = o => all('links').filter(l => l.order === o).sort((a, b) => a.pos - b.pos);
    const prsOf = (o, s) => all('prs').filter(p => p.order === o && (s === undefined || p.supplier === s)).sort((a, b) => a.id < b.id ? -1 : 1);
    const prQty = (o, s) => round(prsOf(o, s).reduce((n, p) => n + p.qty, 0));
    const childrenOf = id => all('orders').filter(o => o.parent === id && o.status !== 'Deleted');
    const openQty = o => round(Math.max(0, o.qty - prQty(o.id)));
    const sName = id => state.suppliers.get(id)?.name || id;
    const mat = id => state.materials.get(id) || { id, desc: '', type: '', uom: '', stock: {} };

    // "Parent/child": pegged to itself, a component with its own BOM, or a plain component
    const level = o => !o.parent ? 'Master parent' : all('orders').some(x => x.parent === o.id) ? 'Parent' : 'Child';
    function depth(o) { let d = 0, seen = new Set(); while (o && o.parent && !seen.has(o.id)) { seen.add(o.id); o = state.orders.get(o.parent); d++; } return d; }
    function pegging(o) { const chain = [], seen = new Set(); while (o && !seen.has(o.id)) { seen.add(o.id); chain.push(o); o = o.parent ? state.orders.get(o.parent) : null; } return chain; }

    // Blank until a commitment arrives. Green needs both quantity and date to be met; either one missed is yellow.
    function light(o, l) {
      if (!l || l.cQty === null || l.cQty === undefined) return '';
      return l.cQty >= o.qty && l.cDate <= o.end ? 'green' : 'yellow';
    }
    function lightWhy(o, l) {
      const c = light(o, l); if (!c) return '';
      if (c === 'green') return 'Quantity and date met';
      const w = [];
      if (l.cQty < o.qty) w.push(`${num(round(o.qty - l.cQty))} short`);
      if (l.cDate > o.end) w.push(`${dayDiff(o.end, l.cDate)} days late`);
      return w.join(', ');
    }
    const changedSinceSent = (o, l) => !!l && !!l.status && (l.sentQty !== o.qty || l.sentEnd !== o.end || l.sentStart !== o.start);
    const overdue = l => l.status === 'Sent' && l.dueAt < today();

    // Planning exceptions, worked out from the dates
    const nice = s => new Date(s + 'T00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    function exception(o) {
      if (o.status !== 'Active') return '';
      if (o.exception) return o.exception;
      if (o.end < today()) return 'End date in the past';
      if (o.start < today() && !linksOf(o.id).some(l => l.status)) return 'Start date in the past';
      if (o.req && o.end > o.req) return `Bring forward to ${nice(o.req)}`;
      if (o.req && dayDiff(o.end, o.req) > 14) return `Could move out to ${nice(o.req)}`;
      return '';
    }

    const isFinished = m => settings().finished.split(',').map(s => s.trim().toLowerCase()).filter(Boolean).includes(String(m.type || '').toLowerCase());

    // How much can still go to a requisition for this supplier, or why nothing can
    function prCheck(order, supplier) {
      const o = state.orders.get(order);
      const no = why => ({ ok: false, why, max: 0 });
      if (!o) return no('Planned order not found');
      if (!supplier) return no('Add a supplier before creating a requisition');
      const l = state.links.get(linkId(order, supplier));
      if (!l) return no('This supplier is not assigned to the order');
      if (o.status !== 'Active') return no(`Order is already ${o.status.toLowerCase()}`);
      const m = mat(o.material);
      if (o.bom === 3 && isFinished(m)) return no('A finished product on a planning BOM cannot be converted');
      const committed = l.cQty !== null && l.cQty !== undefined;
      if (!committed) return no(l.status ? 'Waiting for the supplier to commit' : 'Publish the forecast first, then wait for the supplier to commit');
      const kids = childrenOf(o.id).filter(c => c.status !== 'Completed');
      if (kids.length) return no(`Convert the child components first: ${kids.map(k => k.id).join(', ')}`);
      const open = openQty(o);
      const max = round(Math.min(open, l.cQty - prQty(order, supplier)));
      if (max <= 0) return no(l.cQty === 0 ? 'Supplier committed zero' : 'Nothing left to convert for this supplier');
      return { ok: true, max, open };
    }

    // On-time offers first, then the cheapest, until the open quantity is covered
    function suggestSplit(order) {
      const o = state.orders.get(order); let left = openQty(o); const plan = [];
      const offers = linksOf(order).filter(l => l.cQty > 0)
        .sort((a, b) => (a.cDate > o.end) - (b.cDate > o.end) || a.cPrice - b.cPrice || (a.cDate < b.cDate ? -1 : 1));
      for (const l of offers) {
        const q = round(Math.min(left, Math.max(0, l.cQty - prQty(order, l.supplier))));
        if (q > 0) { plan.push({ order, supplier: l.supplier, qty: q, price: l.cPrice, date: l.cDate, late: l.cDate > o.end }); left = round(left - q); }
      }
      return { plan, short: left, cost: round(plan.reduce((n, p) => n + p.qty * p.price, 0)) };
    }

    const eligible = plant => all('suppliers').filter(s => s.anid && s.plants.includes(plant)).sort((a, b) => a.id < b.id ? -1 : 1);

    // "A, B, 10..20, PMP*" as single values, ranges and patterns
    function matcher(text) {
      const parts = String(text || '').split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
      if (!parts.length) return null;
      const tests = parts.map(p => {
        const u = p.toUpperCase(), r = u.split('..');
        if (r.length === 2) { const [a, b] = r.map(x => x.trim()); return v => (!a || cmp(v, a) >= 0) && (!b || cmp(v, b) <= 0); }
        if (u.includes('*')) { const re = new RegExp('^' + u.split('*').map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'); return v => re.test(v); }
        return v => v === u;
      });
      return v => tests.some(t => t(String(v ?? '').toUpperCase()));
    }
    const cmp = (a, b) => a.localeCompare(b, 'en', { numeric: true });

    function checkSelection(sel) {
      if (!sel.plant) return 'Plant is mandatory.';
      if (!['supplier', 'material', 'mrp', 'project', 'wbs'].some(k => String(sel[k] || '').trim())) return 'Fill at least one more field besides the plant.';
      return '';
    }
    function select(sel, wanted) {
      const m = {}; for (const k of ['supplier', 'material', 'mrp', 'project', 'wbs']) m[k] = matcher(sel[k]);
      return all('orders').filter(o => o.plant === sel.plant && wanted(o)
        && (!m.material || m.material(o.material)) && (!m.mrp || m.mrp(o.mrp)) && (!m.project || m.project(o.project)) && (!m.wbs || m.wbs(o.wbs))
        && (!m.supplier || linksOf(o.id).some(l => m.supplier(l.supplier))));
    }
    // Parents first, each followed by its components
    function tree(list) {
      const inn = new Set(list.map(o => o.id)), out = [], seen = new Set();
      const by = (a, b) => cmp(a.project + a.wbs + a.id, b.project + b.wbs + b.id);
      const add = o => { if (seen.has(o.id)) return; seen.add(o.id); out.push(o); list.filter(c => c.parent === o.id).sort(by).forEach(add); };
      list.filter(o => !o.parent || !inn.has(o.parent)).sort(by).forEach(add); list.forEach(add);
      return out;
    }
    // One row per planned order and supplier
    function rows(orders, supplierText) {
      const m = matcher(supplierText), out = [];
      for (const o of tree(orders)) {
        let ls = linksOf(o.id); if (m) ls = ls.filter(l => m(l.supplier));
        (ls.length ? ls : [null]).forEach((l, i) => {
          const mt = mat(o.material), w = state.wbs.get(o.wbs) || {}, p = l ? prsOf(o.id, l.supplier) : [];
          out.push({ key: o.id + '|' + (l ? l.supplier : ''), order: o.id, first: i === 0, o, l, depth: depth(o),
            light: light(o, l), why: lightWhy(o, l), material: o.material, desc: mt.desc, uom: mt.uom, level: level(o), project: o.project, wbs: o.wbs, wbsDesc: w.desc || '',
            plant: o.plant, exception: exception(o), planQty: o.planQty, qty: o.qty, bom: o.bom, status: o.status, start: o.start, end: o.end, req: o.req || '',
            supplier: l ? l.supplier : '', supplierName: l ? sName(l.supplier) : '', supStatus: l ? l.status : '', changed: o.status === 'Active' && changedSinceSent(o, l), overdue: !!l && o.status === 'Active' && overdue(l), due: l ? l.dueAt || '' : '',
            cQty: l ? l.cQty ?? null : null, cDate: l ? l.cDate || '' : '', cPrice: l ? l.cPrice ?? null : null, note: l ? l.note || '' : '',
            pr: p.map(x => x.id).join(', '), prIds: p.map(x => x.id), prQty: p.length ? round(p.reduce((n, x) => n + x.qty, 0)) : null });
        });
      }
      return out;
    }
    // Stock and requirements list: stock, then every receipt and requirement in date order
    function stockList(material, plant) {
      const m = mat(material); let bal = (m.stock || {})[plant] || 0;
      const items = [];
      for (const o of all('orders').filter(x => x.material === material && x.plant === plant && x.status !== 'Deleted')) {
        if (o.status === 'Active' && openQty(o) > 0) items.push({ date: o.end, kind: 'Planned order', ref: o.id, qty: openQty(o), exc: exception(o) });
        for (const p of prsOf(o.id)) items.push({ date: p.date, kind: 'Requisition', ref: p.id, qty: p.qty, exc: '' });
        items.push({ date: o.req || o.end, kind: o.parent ? 'Dependent requirement' : 'Project requirement', ref: o.parent || o.wbs, qty: -o.qty, exc: '' });
      }
      items.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : b.qty - a.qty);
      const out = [{ date: today(), kind: 'Stock', ref: '', qty: bal, exc: '', bal }];
      for (const i of items) { bal = round(bal + i.qty); out.push({ ...i, bal }); }
      return out;
    }
    function scorecard() {
      return all('suppliers').map(s => {
        const ls = all('links').filter(l => l.supplier === s.id && l.status);
        const c = ls.filter(l => l.status === 'Committed' && state.orders.get(l.order));
        const ord = l => state.orders.get(l.order);
        return { id: s.id, name: s.name, asked: ls.length, answered: c.length, late: ls.filter(l => overdue(l) && ord(l)?.status === 'Active').length,
          days: c.length ? round(c.reduce((n, l) => n + Math.max(0, dayDiff(l.sentAt, l.cAt)), 0) / c.length) : null,
          onTime: c.length ? c.filter(l => l.cDate <= ord(l).end).length / c.length : null, inFull: c.length ? c.filter(l => l.cQty >= ord(l).qty).length / c.length : null };
      }).filter(s => s.asked).sort((a, b) => b.asked - a.asked || cmp(a.id, b.id));
    }

    // ---------- Actions. Each returns { results: [{ok, msg}], changes } ----------
    const act = fn => (...a) => { changes = []; const results = []; fn((ok, msg) => results.push({ ok, msg }), ...a); return { results, changes: flush(), ok: results.some(r => r.ok) }; };

    const addSupplier = act((say, orders, supplier) => {
      orders = [...new Set(orders)];
      if (!orders.length) return say(false, 'Select at least one line first.');
      const s = state.suppliers.get(supplier);
      if (!s) return say(false, 'Choose a supplier.');
      for (const id of orders) {
        const o = state.orders.get(id), ls = linksOf(id);
        if (!o || o.status !== 'Active') { say(false, `${id}: order is not active`); continue; }
        if (!s.anid || !s.plants.includes(o.plant)) { say(false, `${id}: ${s.name} is not set up for plant ${o.plant} with a connection`); continue; }
        if (ls.some(l => l.supplier === supplier)) { say(false, `${id}: ${s.name} is already added`); continue; }
        if (ls.length >= MAX_SUPPLIERS) { say(false, `${id}: already has ${MAX_SUPPLIERS} suppliers`); continue; }
        put('links', { id: linkId(id, supplier), order: id, supplier, pos: ls.reduce((n, l) => Math.max(n, l.pos), 0) + 1, status: '', cQty: null, cDate: '', cPrice: null });
        log('supplier', { order: id, supplier, text: 'Supplier added' });
        say(true, `${id}: ${s.name} added`);
      }
    });
    const removeSupplier = act((say, order, supplier) => {
      const l = state.links.get(linkId(order, supplier));
      if (!l) return say(false, `${order}: no supplier on this line`);
      if (l.status) return say(false, `${order}: the forecast already went to ${sName(supplier)}, so the supplier stays for the record`);
      if (prsOf(order, supplier).length) return say(false, `${order}: a requisition already exists for ${sName(supplier)}`);
      drop('links', l.id); log('supplier', { order, supplier, text: 'Supplier removed' }); say(true, `${order}: ${sName(supplier)} removed`);
    });

    const publish = act((say, pairs) => {
      if (!pairs.length) return say(false, 'Select at least one line first.');
      const due = addDays(today(), settings().respDays);
      for (const { order, supplier } of pairs) {
        const o = state.orders.get(order), l = supplier && state.links.get(linkId(order, supplier));
        if (!l) { say(false, `${order}: no supplier assigned, nothing sent`); continue; }
        if (o.status !== 'Active') { say(false, `${order}: order is ${o.status.toLowerCase()}`); continue; }
        const again = !!l.status;
        if (again && !changedSinceSent(o, l)) { say(false, `${order}: ${sName(supplier)} already has this forecast and nothing changed`); continue; }
        put('links', { ...l, status: 'Sent', sentQty: o.qty, sentStart: o.start, sentEnd: o.end, sentAt: today(), dueAt: due, cQty: null, cDate: '', cPrice: null, cAt: '', note: '' });
        log(again ? 'update' : 'publish', { order, supplier, qty: o.qty, start: o.start, end: o.end, uom: mat(o.material).uom, material: o.material, plant: o.plant, text: again ? `Changed forecast sent: ${num(o.qty)} by ${o.end}` : `Forecast sent: ${num(o.qty)} by ${o.end}` });
        say(true, `${order}: ${again ? 'changed forecast' : 'forecast'} sent to ${sName(supplier)}`);
      }
    });

    function writeInfo(o, supplier, price, from, say) {
      const id = `${o.material}~${supplier}~${o.plant}`, cur = state.infos.get(id);
      const base = { id, material: o.material, supplier, plant: o.plant, porg: purchOrg(o.plant) };
      if (!cur) {
        put('infos', { ...base, conds: [{ from, to: FOREVER, price, order: o.id }] });
        log('info', { order: o.id, supplier, material: o.material, text: `Info record created at ${price}` }); say(true, 'Info record created'); return;
      }
      const conds = cur.conds.map(c => ({ ...c })), last = conds.find(c => c.to === FOREVER);
      if (last && last.price === price) return say(true, 'Price unchanged, info record left as it is');
      if (last && last.from === from) { last.price = price; last.order = o.id; }
      else { if (last) last.to = addDays(from, -1); conds.push({ from, to: FOREVER, price, order: o.id }); }
      put('infos', { ...cur, conds });
      log('info', { order: o.id, supplier, material: o.material, text: `Info record price changed from ${last ? last.price : 'none'} to ${price}` }); say(true, 'Info record price updated');
    }

    const commit = act((say, { order, supplier, qty, date, price, note }) => {
      const o = state.orders.get(order), l = state.links.get(linkId(order, supplier));
      if (!o || !l || !l.status) return say(false, `${order}: no open forecast for supplier ${supplier}`);
      if (o.status !== 'Active') return say(false, `${order}: this forecast is ${o.status === 'Deleted' ? 'cancelled' : 'closed'}`);
      if (qty === '' || qty === null || !Number.isFinite(+qty) || +qty < 0) return say(false, `${order}: enter a committed quantity of zero or more`);
      if (!/^\d{4}-\d\d-\d\d$/.test(date || '')) return say(false, `${order}: enter a committed date`);
      if (price === '' || price === null || price === undefined || !Number.isFinite(+price) || +price < 0 || (+price === 0 && +qty > 0)) return say(false, `${order}: enter a unit price`);
      qty = round(+qty); price = round(+price);
      const had = prQty(order, supplier);
      if (qty < had) return say(false, `${order}: ${num(had)} is already on requisitions, so the commitment cannot go below that`);
      put('links', { ...l, status: 'Committed', cQty: qty, cDate: date, cPrice: price, cAt: today(), note: String(note || '').slice(0, 500) });
      log('commit', { order, supplier, qty, end: date, price, uom: mat(o.material).uom, material: o.material, plant: o.plant, note: String(note || '').slice(0, 500), text: `Committed ${num(qty)} by ${date} at ${price}` });
      say(true, `${order}: commitment recorded`);
      if (qty > 0) writeInfo(o, supplier, price, today(), say);
    });

    function writeSource(material, plant, supplier) {
      const t = today(), mine = all('sources').filter(s => s.material === material && s.plant === plant);
      if (mine.some(s => s.supplier === supplier && s.from <= t && s.to >= t)) return false;
      const seq = mine.reduce((n, s) => Math.max(n, s.seq), 0) + 1;
      put('sources', { id: `${material}~${plant}~${supplier}~${t}`, material, plant, supplier, from: t, to: FOREVER, seq, porg: purchOrg(plant), createdAt: t, by: user() });
      log('source', { supplier, material, text: 'Source list record created' });
      return true;
    }
    const updateSource = act((say, items) => {
      if (!items.length) return say(false, 'Select at least one line first.');
      for (const i of items) say(...(writeSource(i.material, i.plant, i.supplier) ? [true, `${i.material}: ${sName(i.supplier)} added to the source list`] : [false, `${i.material}: ${sName(i.supplier)} already has a valid record`]));
    });

    const nextPr = () => String(Math.max(10000000, ...all('prs').map(p => +p.id || 0)) + 1);
    // items: [{order, supplier, qty?}]. Without qty the full convertible quantity is used.
    const createPr = act((say, items) => {
      if (!items.length) return say(false, 'Select at least one line first.');
      const deep = i => { const o = state.orders.get(i.order); return o ? depth(o) : 0; };
      for (const { order, supplier, qty } of [...items].sort((a, b) => deep(b) - deep(a))) {
        const c = prCheck(order, supplier);
        if (!c.ok) { say(false, `${order}: ${c.why}`); continue; }
        const q = qty === undefined ? c.max : round(+qty);
        if (!(q > 0)) { say(false, `${order}: enter a quantity above zero`); continue; }
        if (q > c.max) { say(false, `${order}: ${num(q)} is more than the balance of ${num(c.max)}`); continue; }
        const o = state.orders.get(order), l = state.links.get(linkId(order, supplier)), m = mat(o.material);
        writeSource(o.material, o.plant, supplier);
        const id = nextPr();
        put('prs', { id, order, supplier, material: o.material, plant: o.plant, qty: q, uom: m.uom, date: l.cDate || o.end, price: l.cPrice ?? null, erpNo: '', pgrp: m.pgrp || settings().defaultPgrp, porg: purchOrg(o.plant), createdAt: today(), by: user() });
        log('pr', { order, supplier, qty: q, pr: id, material: o.material, text: `Requisition ${id} created for ${num(q)}` });
        const done = openQty(o) <= 0;
        if (done) put('orders', { ...o, status: 'Completed', statusAt: today() });
        say(true, `${order}: requisition ${id} created for ${num(q)} ${m.uom}${done ? ', order completed' : ''}`);
      }
    });

    function doDelete(say, id) {
      const o = state.orders.get(id);
      if (!o || o.status !== 'Active') return say(false, `${id}: only active orders can be deleted`);
      const sent = linksOf(id).filter(l => l.status), had = prsOf(id).length;
      for (const l of sent) log('cancel', { order: id, supplier: l.supplier, qty: 0, start: o.start, end: o.end, uom: mat(o.material).uom, material: o.material, plant: o.plant, text: 'Order deleted, zero quantity sent' });
      if (sent.length || had) { put('orders', { ...o, status: 'Deleted', statusAt: today() }); say(true, `${id}: deleted${sent.length ? `, zero quantity sent to ${sent.length} supplier${sent.length > 1 ? 's' : ''}` : ''}`); }
      else { for (const l of linksOf(id)) drop('links', l.id); drop('orders', id); log('delete', { order: id, text: 'Order deleted before it was ever sent' }); say(true, `${id}: deleted, no supplier had seen it`); }
    }
    const deleteOrders = act((say, ids) => { for (const id of [...new Set(ids)]) doDelete(say, id); });

    function doChange(say, id, { qty, start, end, req }) {
      const o = state.orders.get(id); if (!o || o.status !== 'Active') return say(false, `${id}: only active orders can change`);
      qty = round(+qty);
      if (!(qty > 0)) return say(false, `${id}: enter a quantity above zero`);
      if (!start || !end || start > end) return say(false, `${id}: the start date must be on or before the end date`);
      const had = prQty(id); if (qty < had) return say(false, `${id}: ${num(had)} is already on requisitions`);
      const n = { ...o, qty, start, end, req: req ?? o.req };
      if (n.qty === o.qty && n.start === o.start && n.end === o.end && n.req === o.req) return say(false, `${id}: nothing changed`);
      if (had > 0 && had >= qty) { n.status = 'Completed'; n.statusAt = today(); }
      put('orders', n);
      log('change', { order: id, text: `Order changed: ${num(o.qty)} by ${o.end} to ${num(qty)} by ${end}` });
      say(true, `${id}: changed${linksOf(id).some(l => l.status) ? ', publish again to tell the suppliers' : ''}`);
    }
    const changeOrder = act(doChange);
    // The number the ERP gave the requisition, once it has been created there
    const setErpNo = act((say, id, no) => {
      const p = state.prs.get(String(id)); no = String(no ?? '').trim().slice(0, 60);
      if (!p) return say(false, `Requisition ${id} not found`);
      if (!no) return say(false, `${id}: enter the ERP number`);
      if (p.erpNo === no) return say(false, `${id}: already ${no}`);
      put('prs', { ...p, erpNo: no }); log('pr', { order: p.order, supplier: p.supplier, pr: p.id, text: `Requisition ${id} is ${no} in the ERP` }); say(true, `${id}: ERP number ${no} saved`);
    });
    const saveMatching = act((say, name, map) => { name = String(name || '').trim().slice(0, 40); if (!name) return say(false, 'Give this matching a name first.'); put('settings', { ...settings(), maps: { ...settings().maps, [name]: map }, id: 'main' }); say(true, `Matching saved as ${name}`); });
    const saveSettings = act((say, s) => { put('settings', { ...settings(), ...s, id: 'main' }); say(true, 'Settings saved'); });

    // ---------- Import ----------
    const importRows = act((say, kind, list, o = {}) => {
      if (kind === 'commitments') { for (const r of list) { nested(() => commit(r)).forEach(y => say(y.ok, y.msg)); } return; }
      if (kind === 'prnumbers') { for (const r of list) nested(() => setErpNo(r.pr, r.erpNo)).forEach(y => say(y.ok, y.msg)); return; }
      if (kind === 'suppliers') {
        for (const r of list) {
          if (/[|~]/.test(r.supplier || '')) { say(false, `Row ${r._row}: IDs cannot contain | or ~`); continue; }
          if (!r.supplier || !r.name) { say(false, `Row ${r._row}: supplier ID and name are needed`); continue; }
          put('suppliers', { id: r.supplier, name: r.name, anid: r.anid || '', plants: String(r.plants || '').split(/[\s,;|]+/).filter(Boolean) }); say(true, `${r.supplier}: saved`);
        } return;
      }
      const seen = new Set(), plants = new Set(); let bad = 0;
      for (const r of list) {
        const miss = ['order', 'material', 'plant', 'qty', 'start', 'end'].filter(k => r[k] === undefined || r[k] === '' || r[k] === null);
        if (miss.length) { bad++; say(false, `Row ${r._row}: missing ${miss.join(', ')}`); continue; }
        if (/[|~]/.test(r.order + r.material + r.plant)) { bad++; say(false, `Row ${r._row}: IDs cannot contain | or ~`); continue; }
        if (!(+r.qty > 0) || r.start > r.end) { bad++; say(false, `Row ${r._row}: check the quantity and dates`); continue; }
        r.project ||= ''; r.wbs ||= '';
        if (r.parent && r.parent === r.order) r.parent = '';
        seen.add(r.order); plants.add(r.plant);
        const m = state.materials.get(r.material);
        const nm = { id: r.material, desc: r.desc || m?.desc || r.material, type: r.type || m?.type || 'Component', uom: r.uom || m?.uom || 'EA', pgrp: r.pgrp || m?.pgrp || '', stock: { ...(m?.stock || {}), ...(r.stock !== undefined && r.stock !== '' ? { [r.plant]: +r.stock } : {}) } };
        if (JSON.stringify(nm) !== JSON.stringify(m)) put('materials', nm);
        const w = state.wbs.get(r.wbs), nw = { id: r.wbs, project: r.project, desc: r.wbsDesc || w?.desc || '' };
        if (r.wbs && JSON.stringify(nw) !== JSON.stringify(w)) put('wbs', nw);
        const cur = state.orders.get(r.order);
        if (cur) { if (cur.status !== 'Active') { say(false, `${r.order}: already ${cur.status.toLowerCase()}, left alone`); continue; }
          if (cur.qty === round(+r.qty) && cur.start === r.start && cur.end === r.end && (r.req === undefined || r.req === cur.req)) say(true, `${r.order}: no change`);
          else doChange(say, r.order, { qty: r.qty, start: r.start, end: r.end, req: r.req }); }
        else { put('orders', { id: r.order, material: r.material, plant: r.plant, project: r.project, wbs: r.wbs, mrp: r.mrp || '', planQty: round(+r.qty), qty: round(+r.qty), start: r.start, end: r.end, req: r.req || r.end, bom: +r.bom === 3 ? 3 : 1, parent: r.parent || '', status: 'Active', statusAt: '' }); say(true, `${r.order}: added`); }
      }
      // An order the ERP removed is simply absent from the next extract
      if (o.deleteMissing) { if (bad) say(false, 'Some rows had errors, so no missing orders were deleted'); else for (const x of all('orders').filter(x => x.status === 'Active' && plants.has(x.plant) && !seen.has(x.id))) doDelete(say, x.id); }
      log('import', { text: `Planned orders imported: ${seen.size} rows` });
    });
    function nested(fn) { const held = changes; const x = fn(); changes = held.concat(x.changes); return x.results; }

    const api = { state, settings, today, all, linkId, linksOf, prsOf, prQty, childrenOf, openQty, sName, mat, level, depth, pegging, light, lightWhy, changedSinceSent, overdue, exception, prCheck, suggestSplit, eligible, matcher, checkSelection, select, rows, stockList, scorecard, purchOrg,
      addSupplier, removeSupplier, publish, commit, updateSource, createPr, deleteOrders, changeOrder, setErpNo, saveMatching, saveSettings, importRows };
    return api;
  }

  // ---------- Text in, records out ----------
  const HEAD = {
    order: ['plannedorder', 'ordernumber', 'plannedorderid', 'plannedorderno', 'plannedordernumber', 'order', 'plnum'], material: ['material', 'item', 'itemnumber', 'itemno', 'itemid', 'part', 'partnumber', 'sku', 'product', 'materialno', 'materialnumber', 'matnr'], desc: ['materialdescription', 'itemdescription', 'itemname', 'partdescription', 'maktx'], type: ['materialtype', 'itemtype', 'mtart'], uom: ['uom', 'unitofmeasure', 'unit', 'baseunit', 'meins'],
    plant: ['plant', 'site', 'organization', 'organisation', 'warehouse', 'facility', 'location', 'plwrk', 'werks'], project: ['project', 'projectno', 'projectdefinition', 'pspnr'], wbs: ['wbs', 'projectelement', 'task', 'projecttask', 'wbselement', 'pspel'], wbsDesc: ['wbsdescription', 'elementdescription', 'description', 'post1'], mrp: ['mrpcontroller', 'planner', 'plannercode', 'buyer', 'dispo'], qty: ['quantity', 'qty', 'presentplanqty', 'plannedqty', 'gsmng', 'committedqty', 'committedquantity', 'commqty'],
    start: ['plannedstart', 'plannedstartdate', 'startdate', 'start', 'psttr'], end: ['plannedend', 'duedate', 'needbydate', 'deliverydate', 'plannedenddate', 'enddate', 'end', 'pedtr'], req: ['requireddate', 'demanddate', 'requirementdate'], bom: ['bomusage', 'bomtype', 'stlan'], parent: ['parentorder', 'parentplannedorder', 'parent'], pgrp: ['purchasinggroup', 'ekgrp'], stock: ['stock'],
    supplier: ['supplier', 'vendorid', 'vendornumber', 'suppliernumber', 'supplierid', 'vendor', 'lifnr'], name: ['suppliername', 'vendorname', 'name', 'name1'], anid: ['networkid', 'connectionid', 'email', 'aribanetworkid', 'anid'], plants: ['plants'], date: ['committeddate', 'date', 'commdate'], price: ['unitprice', 'committedunitprice', 'committedprice', 'price', 'commprice'], note: ['note', 'comment'], pr: ['requisition', 'cockpitrequisition', 'purchaserequisition'], erpNo: ['erpnumber', 'erprequisition', 'erprequisitionnumber']
  };
  const DATES = new Set(['start', 'end', 'req', 'date']), NUMS = new Set(['qty', 'price', 'stock', 'bom']);
  function parseDate(v) {
    if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
    const s = String(v ?? '').trim(); if (!s) return '';
    let m, y, mo, d;
    if ((m = s.match(/^(\d{4})-(\d\d?)-(\d\d?)/))) [, y, mo, d] = m; else if ((m = s.match(/^(\d{4})(\d\d)(\d\d)$/))) [, y, mo, d] = m;
    else if ((m = s.match(/^(\d\d?)[./-](\d\d?)[./-](\d{4})$/))) [, d, mo, y] = m; else return null;
    const t = new Date(Date.UTC(+y, mo - 1, +d)); if (t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== +d) return null;
    return `${y}-${pad(+mo)}-${pad(+d)}`;
  }
  function parseNum(v) {
    if (typeof v === 'number') return v; let s = String(v ?? '').trim().replace(/\s/g, ''); if (!s) return '';
    if (/^\d{1,3}(\.\d{3})+,\d+$/.test(s) || /^\d+,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, '');
    return s === '' || isNaN(+s) ? NaN : +s;
  }
  function parseTable(text) {
    const first = text.split(/\r?\n/, 1)[0], sep = first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',';
    const out = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) { const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"' && cell === '') q = true; else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell); out.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c; }
    if (cell || row.length) { row.push(cell); out.push(row); }
    return out.filter(r => r.some(c => String(c).trim()));
  }
  // table: rows of cells, the first one being headings. Returns records plus anything it could not read.
  function toRecords(table, map = {}) {
    if (table.length < 2) return { list: [], errors: ['Include the heading row and at least one line.'], unknown: [], keys: [] };
    const unknown = [], keys = table[0].map(h => { const set = map[String(h ?? '').trim()]; if (set !== undefined) return set || undefined; const n = String(h ?? '').toLowerCase().replace(/[^a-z0-9]/g, ''); const k = Object.keys(HEAD).find(k => HEAD[k].includes(n)); if (!k && n) unknown.push(String(h)); return k; });
    const errors = [], list = table.slice(1).map((r, i) => {
      const x = { _row: i + 2 };
      keys.forEach((k, c) => { if (!k) return; let v = r[c]; if (v === null || v === undefined) v = '';
        if (DATES.has(k)) { const p = parseDate(v); if (p === null) { errors.push(`Row ${i + 2}: cannot read the date "${v}"`); v = ''; } else v = p; if (v === '' && k === 'req') return; }
        else if (k === 'bom' && /[a-z]/i.test(String(v))) v = /plan/i.test(v) ? 3 : 1;
        else if (NUMS.has(k)) { const p = parseNum(v); if (Number.isNaN(p)) { errors.push(`Row ${i + 2}: cannot read the number "${v}"`); v = ''; } else v = p; }
        else v = String(v).trim(); x[k] = v; });
      return x; });
    return { list, errors, unknown, keys };
  }

  const xml = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // System-neutral form of the same exchange, for any ERP or supplier network
  const payload = e => ({ messageId: e.id, type: { publish: 'forecast.created', update: 'forecast.changed', cancel: 'forecast.cancelled', commit: 'commitment.received' }[e.type], sentAt: e.at, supplier: e.supplier, plannedOrder: e.order, material: e.material, plant: e.plant, quantity: e.qty, unit: e.uom,
    ...(e.type === 'commit' ? { committedDate: e.end, unitPrice: e.price, note: e.note || '' } : { startDate: e.start, endDate: e.end }) });
  // The same exchange in the Ariba network format: ProductActivity out, ProductReplenishment in
  function message(e) {
    const T = (n, v, p) => `${p}<${n}>${xml(v)}</${n}>\n`;
    if (e.type === 'commit') return '<ProductReplenishmentMessage>\n  <Header>\n' + T('Vendor', e.supplier, '    ') + T('ProcessType', 'Forecast', '    ') + T('CreationDate', e.at, '    ')
      + '    <AribaExtension>\n' + T('FieldName', 'Planned Order', '      ') + T('FieldValue', e.order, '      ') + '    </AribaExtension>\n  </Header>\n  <ReplenishmentTimeSeries>\n    <TimeSeriesDetails>\n'
      + `      <Quantity unitCode="${xml(e.uom)}">${xml(e.qty)}</Quantity>\n` + T('CommittedDate', e.end, '      ') + T('UnitPrice', e.price, '      ') + '    </TimeSeriesDetails>\n  </ReplenishmentTimeSeries>\n</ProductReplenishmentMessage>';
    return '<ProductActivityMessage>\n  <Header>\n' + T('MessageID', e.id, '    ') + T('DocumentID', e.id, '    ') + T('SystemID', 'FORECASTBRIDGE', '    ') + T('VendorID', e.supplier, '    ') + T('ProcessType', 'Forecast', '    ')
      + '    <ProductDetails>\n' + T('Material', e.material, '      ') + T('Plant', e.plant, '      ') + '      <ForecastTimeSeries>\n        <Forecast>\n' + T('StartDate', e.start, '          ') + T('EndDate', e.end, '          ')
      + `          <Quantity unitCode="${xml(e.uom)}">${xml(e.qty)}</Quantity>\n          <AribaExtension>\n` + T('ObjectName', 'FORECAST', '            ') + T('ObjectKey', e.order, '            ') + T('FieldName', 'Planned order', '            ') + T('FieldValue', e.order, '            ')
      + '          </AribaExtension>\n        </Forecast>\n      </ForecastTimeSeries>\n    </ProductDetails>\n  </Header>\n</ProductActivityMessage>';
  }

  // Made-up data, produced by running the real actions so every record is consistent
  function sample(base) {
    const st = empty(); let clock = 0; const real = base || new Date();
    const E = Engine(st, { now: () => { const d = new Date(real); d.setDate(d.getDate() + clock); return d; } });
    const D = n => addDays(iso(real), n), must = r => { const b = r.results.filter(x => !x.ok); if (b.length) throw new Error(b[0].msg); };
    [['100210', 'Northgate Castings', '1000 2000'], ['100245', 'Bellwood Drives', '1000 2000'], ['100318', 'Harlan Valve Works', '1000'], ['100377', 'Eastmark Steel', '1000 2000'], ['100402', 'Corvid Controls', '1000 2000'], ['100456', 'Tamsin Fasteners', '1000'], ['100501', 'Lakeshore Cable', '2000']]
      .forEach(([id, name, p], i) => st.suppliers.set(id, { id, name, anid: 'AN0100000' + (2110 + i * 37), plants: p.split(' ') }));
    st.suppliers.set('100590', { id: '100590', name: 'Oldfield Machining', anid: '', plants: ['1000'] });
    [['PMP-SKID-40', 'Pump skid, 40 m3/h', 'Finished', 'EA', '110'], ['PMP-CASE-40', 'Pump casing, ductile iron', 'Component', 'EA', '110'], ['MOT-055-4P', 'Motor, 55 kW 4-pole', 'Component', 'EA', '120'], ['VLV-GT-150', 'Gate valve DN150', 'Component', 'EA', '130'], ['FRM-BASE-A', 'Base frame, welded', 'Semi-finished', 'EA', '140'], ['STL-HEB-200', 'Steel beam HEB 200', 'Component', 'M', '140'], ['BLT-M20-80', 'Bolt set M20 x 80', 'Component', 'SET', ''], ['CTL-PNL-12', 'Control panel, 12-way', 'Semi-finished', 'EA', '120'], ['CBL-4X16', 'Power cable 4 x 16 mm2', 'Component', 'M', '120'], ['SWG-LINE-08', 'Switchgear line-up, 8 bay', 'Finished', 'EA', '120'], ['BKR-1250A', 'Breaker 1250 A', 'Component', 'EA', '120']]
      .forEach(([id, desc, type, uom, pgrp], i) => st.materials.set(id, { id, desc, type, uom, pgrp, stock: { 1000: [0, 2, 0, 6, 0, 30, 12, 0, 0, 0, 0][i], 2000: [0, 0, 1, 0, 0, 0, 0, 0, 120, 0, 0][i] } }));
    [['P-2601.01', 'P-2601', 'Pump house north'], ['P-2601.02', 'P-2601', 'Pump house south'], ['P-2602.01', 'P-2602', 'Switch room upgrade']].forEach(([id, project, desc]) => st.wbs.set(id, { id, project, desc }));
    const O = (id, material, plant, wbs, mrp, qty, s, e, r, bom, parent, planQty) => st.orders.set(id, { id, material, plant, project: wbs.slice(0, 6), wbs, mrp, planQty: planQty || qty, qty, start: D(s), end: D(e), req: D(r), bom, parent: parent || '', status: 'Active', statusAt: '' });
    O('400101', 'PMP-SKID-40', '1000', 'P-2601.01', 'M01', 8, 60, 95, 100, 1);
    O('400102', 'PMP-CASE-40', '1000', 'P-2601.01', 'M01', 8, 10, 52, 58, 1, '400101');
    O('400103', 'MOT-055-4P', '1000', 'P-2601.01', 'M02', 8, 14, 55, 58, 1, '400101');
    O('400104', 'VLV-GT-150', '1000', 'P-2601.01', 'M01', 24, 8, 45, 58, 1, '400101', 20);
    O('400105', 'FRM-BASE-A', '1000', 'P-2601.01', 'M01', 8, 25, 57, 58, 1, '400101');
    O('400106', 'STL-HEB-200', '1000', 'P-2601.01', 'M01', 96, 5, 24, 25, 1, '400105');
    O('400107', 'BLT-M20-80', '1000', 'P-2601.01', 'M01', 32, 3, 20, 25, 1, '400105');
    O('400201', 'PMP-SKID-40', '1000', 'P-2601.02', 'M01', 6, 120, 160, 165, 3);
    O('400202', 'PMP-CASE-40', '1000', 'P-2601.02', 'M01', 6, 75, 112, 118, 3, '400201');
    O('400203', 'MOT-055-4P', '1000', 'P-2601.02', 'M02', 6, 70, 122, 118, 3, '400201');
    O('400204', 'VLV-GT-150', '1000', 'P-2601.02', 'M01', 18, 80, 95, 118, 3, '400201');
    O('400205', 'CTL-PNL-12', '1000', 'P-2601.02', 'M02', 6, 72, 110, 118, 3, '400201');
    O('400301', 'SWG-LINE-08', '2000', 'P-2602.01', 'M03', 2, 65, 110, 115, 1);
    O('400302', 'BKR-1250A', '2000', 'P-2602.01', 'M03', 16, 12, 60, 64, 1, '400301');
    O('400303', 'CBL-4X16', '2000', 'P-2602.01', 'M03', 850, 6, 40, 64, 1, '400301');
    O('400304', 'CTL-PNL-12', '2000', 'P-2602.01', 'M03', 2, 15, 58, 64, 1, '400301');
    O('400098', 'VLV-GT-150', '1000', 'P-2601.01', 'M01', 4, 20, 50, 58, 1);
    const add = (o, ...s) => s.forEach(x => must(E.addSupplier([o], x))), pub = (o, ...s) => must(E.publish(s.map(x => ({ order: o, supplier: x }))));
    const com = (order, supplier, qty, d, price, note) => must(E.commit({ order, supplier, qty, date: D(d), price, note })), pr = (order, supplier, qty) => must(E.createPr([{ order, supplier, qty }]));
    clock = -12; add('400107', '100456'); pub('400107', '100456'); add('400106', '100377', '100210'); pub('400106', '100377', '100210'); add('400103', '100245'); pub('400103', '100245'); add('400098', '100318'); pub('400098', '100318'); add('400302', '100402'); pub('400302', '100402');
    clock = -9; com('400107', '100456', 32, 18, 14.2); com('400106', '100377', 60, 22, 88.5, 'Mill slot confirmed for 60 m only'); com('400098', '100318', 4, 48, 412);
    clock = -8; com('400106', '100210', 50, 23, 93.75); pr('400107', '100456'); com('400302', '100402', 16, 74, 2380, 'Breaker frames on allocation, two weeks late');
    clock = -6; add('400102', '100210', '100377'); pub('400102', '100210', '100377'); add('400104', '100318'); pub('400104', '100318'); must(E.deleteOrders(['400098'])); pr('400106', '100377', 40);
    clock = -3; com('400102', '100210', 8, 50, 1840); com('400102', '100377', 5, 47, 1765, 'Can add 3 more in the following month'); com('400104', '100318', 24, 44, 418); add('400303', '100501', '100402'); pub('400303', '100501', '100402');
    clock = -1; com('400303', '100501', 850, 38, 11.4); add('400203', '100245'); pub('400203', '100245');
    clock = 0; must(E.changeOrder('400203', { qty: 8, start: D(70), end: D(122) })); add('400105', '100210'); add('400205', '100402');
    st.settings.set('main', { ...DEFAULTS });
    return st;
  }

  const api = { Engine, TABLES, FOREVER, MAX_SUPPLIERS, DEFAULTS, empty, sample, iso, addDays, dayDiff, num, round, parseTable, toRecords, parseDate, parseNum, message, payload, HEAD };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Cockpit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
