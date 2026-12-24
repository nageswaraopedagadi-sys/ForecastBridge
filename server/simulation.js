// Made-up company, orders and suppliers for trying the application, plus partners that answer by themselves.
const C = require('../web/engine.js');
const DEMO_SUPPLIER = '200110';

function random(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const SUPPLIERS = [['200110', 'Bellwood Drives', '1000 2000 3000'], ['200120', 'Northgate Castings', '1000 2000'], ['200130', 'Harlan Valve Works', '1000 3000'], ['200140', 'Eastmark Steel', '1000 2000 3000'], ['200150', 'Corvid Controls', '1000 2000 3000'], ['200160', 'Tamsin Fasteners', '1000 2000 3000'], ['200170', 'Lakeshore Cable', '1000 2000 3000'], ['200180', 'Redfern Pumps', '1000 3000'], ['200190', 'Orrin Sealing', '1000 2000 3000'], ['200200', 'Highmoor Fabrication', '1000 2000 3000'], ['200210', 'Pinecrest Instruments', '1000 2000 3000'], ['200220', 'Stonebridge Coatings', '2000 3000']];
// id, description, type, unit, purchasing group, price, suppliers that make it
const ITEMS = [['MOT-055', 'Motor, 55 kW', 'Component', 'EA', '120', 2650, '200110 200180'], ['MOT-110', 'Motor, 110 kW', 'Component', 'EA', '120', 4820, '200110 200180'], ['GBX-20', 'Gearbox, ratio 20', 'Component', 'EA', '120', 3140, '200110 200200'], ['CAS-40', 'Pump casing, ductile iron', 'Component', 'EA', '110', 1790, '200120 200180'], ['IMP-40', 'Impeller, stainless', 'Component', 'EA', '110', 640, '200120 200180'], ['VLV-150', 'Gate valve DN150', 'Component', 'EA', '130', 415, '200130'], ['VLV-080', 'Check valve DN80', 'Component', 'EA', '130', 188, '200130'], ['FRM-A', 'Base frame, welded', 'Semi-finished', 'EA', '140', 1260, '200200 200140'], ['STL-200', 'Steel beam HEB 200', 'Component', 'M', '140', 91, '200140 200200'], ['PLT-12', 'Steel plate, 12 mm', 'Component', 'KG', '140', 1.9, '200140 200200'], ['BLT-20', 'Bolt set M20', 'Component', 'SET', '', 14.2, '200160'], ['SEL-65', 'Mechanical seal, 65 mm', 'Component', 'EA', '110', 372, '200190'], ['PNL-12', 'Control panel, 12-way', 'Semi-finished', 'EA', '120', 3380, '200150'], ['PLC-08', 'Controller, 8 channel', 'Component', 'EA', '120', 910, '200150 200210'], ['SEN-P', 'Pressure transmitter', 'Component', 'EA', '120', 236, '200210 200150'], ['CBL-16', 'Power cable 4 x 16 mm2', 'Component', 'M', '120', 11.4, '200170']];
const FINISHED = [['SKD-PMP', 'Pump skid', [['MOT-055', 1], ['CAS-40', 1], ['IMP-40', 1], ['VLV-150', 3], ['SEL-65', 1], ['FRM-A', 1, [['STL-200', 12], ['BLT-20', 4]]], ['SEN-P', 2]]], ['SKD-CNV', 'Conveyor drive unit', [['MOT-110', 1], ['GBX-20', 1], ['FRM-A', 1, [['STL-200', 9], ['PLT-12', 140]]], ['PNL-12', 1, [['PLC-08', 2], ['CBL-16', 60]]]]], ['SKD-DOS', 'Dosing station', [['VLV-080', 4], ['SEL-65', 2], ['SEN-P', 3], ['PNL-12', 1, [['PLC-08', 1], ['CBL-16', 35]]]]]];
const SITES = [['P-2701', 'Riverside water works', '1000', 'M01', 10, 1, 0], ['P-2702', 'Quarry conveyor upgrade', '2000', 'M02', 45, 1, 1], ['P-2703', 'Harbour treatment plant', '3000', 'M03', 80, 1, 2], ['P-2704', 'Northern pumping stations', '1000', 'M01', 130, 3, 0]];

// Everything happens through the real rules, day by day over the last month, so the records agree with each other
function build(today = new Date()) {
  const st = C.empty(), rnd = random(2701), pick = a => a[Math.floor(rnd() * a.length)]; let clock = 0;
  const now = () => { const d = new Date(today); d.setDate(d.getDate() + clock); return d; }, E = C.Engine(st, { now, user: () => 'sim' }), D = n => C.addDays(C.iso(today), n);
  for (const [id, name, p] of SUPPLIERS) st.suppliers.set(id, { id, name, anid: `EDI-${id}`, plants: p.split(' ') });
  const info = {}; for (const [id, desc, type, uom, pgrp, price, sup] of ITEMS) { st.materials.set(id, { id, desc, type, uom, pgrp, stock: { 1000: Math.floor(rnd() * 6), 2000: Math.floor(rnd() * 4), 3000: 0 } }); info[id] = { price, sup: sup.split(' ') }; }
  for (const [id, desc] of FINISHED) { st.materials.set(id, { id, desc, type: 'Finished', uom: 'EA', pgrp: '110', stock: {} }); info[id] = { price: 9800, sup: ['200200'] }; }
  st.settings.set('main', { ...C.DEFAULTS });
  let no = 710000;
  const order = (material, plant, project, wbs, mrp, qty, end, lead, bom, parent) => { const id = String(++no), first = rnd() < 0.2 ? Math.max(1, Math.round(qty * 0.75)) : qty; st.orders.set(id, { id, material, plant, project, wbs, mrp, planQty: first, qty, start: D(end - lead), end: D(end), req: D(end + (rnd() < 0.08 ? -5 : rnd() < 0.08 ? 25 : 3)), bom, parent, status: 'Active', statusAt: '' }); return id; };
  const leaves = [];
  for (const [project, name, plant, mrp, base, bom, first] of SITES) for (let area = 1; area <= 2; area++) {
    const wbs = `${project}.0${area}`; st.wbs.set(wbs, { id: wbs, project, desc: `${name}, area ${area}` });
    const [fin, , parts] = FINISHED[(first + area - 1) % FINISHED.length], n = 2 + Math.floor(rnd() * 5), end = base + 45 + area * 12, top = order(fin, plant, project, wbs, mrp, n, end, 20, bom, '');
    const grow = (list, parent, by, k) => { for (const [m, per, sub] of list) { const id = order(m, plant, project, wbs, mrp, per * k, by, 15 + Math.floor(rnd() * 20), bom, parent); leaves.push([id, base, !!sub]); if (sub) grow(sub, id, by - 24, per * k); } };
    grow(parts, top, end - 26, n);
  }
  const todo = [], untouched = [], at = (d, fn) => todo.push([d, todo.length, fn]);
  for (const [id, base, sub] of leaves) {
    if (base > 100 || rnd() < (base > 60 ? 0.7 : base > 30 ? 0.3 : 0.06)) { untouched.push(id); continue; } // Later projects are mostly untouched
    const o = st.orders.get(id), can = info[o.material].sup.filter(s => st.suppliers.get(s).plants.includes(o.plant)); if (!can.length) continue;
    const use = rnd() < 0.55 ? can : [pick(can)], sent = -28 + Math.floor(rnd() * (base > 30 ? 26 : 16));
    at(sent, () => { for (const s of use) E.addSupplier([id], s); E.publish(use.map(supplier => ({ order: id, supplier }))); });
    let replied = 0;
    for (const s of use) { if (rnd() < 0.14) continue; const day = sent + 1 + Math.floor(rnd() * 5); if (day > 0) continue; replied++;
      const short = rnd() < 0.22, late = rnd() < 0.16, qty = short ? Math.max(1, Math.round(o.qty * (0.5 + rnd() * 0.4))) : o.qty, price = C.round(Math.round(info[o.material].price * (0.93 + rnd() * 0.14) * 100) / 100), slip = late ? 4 + Math.floor(rnd() * 14) : -Math.floor(rnd() * 5);
      at(day, () => E.commit({ order: id, supplier: s, qty, date: C.addDays(st.orders.get(id).end, slip), price, note: short ? 'This is all we can confirm for now.' : late ? 'Capacity is tight, this is our earliest date.' : '' })); }
    if (replied && base < 30 && !sub && rnd() < 0.62) at(Math.min(0, sent + 7), () => { const p = E.suggestSplit(id); if (p.plan.length) E.createPr(p.plan.map(({ order, supplier, qty }) => ({ order, supplier, qty }))); });
    else if (rnd() < 0.05) at(Math.min(0, sent + 6), () => E.deleteOrders([id]));
    else if (rnd() < 0.1) at(Math.min(0, sent + 6), () => { const x = st.orders.get(id); if (x.status === 'Active') E.changeOrder(id, { qty: x.qty + Math.ceil(x.qty * 0.25), start: x.start, end: x.end }); });
  }
  // Work waiting for the supplier that a person plays
  for (const id of untouched.filter(id => info[st.orders.get(id).material].sup.includes(DEMO_SUPPLIER)).slice(0, 3)) at(-2, () => { E.addSupplier([id], DEMO_SUPPLIER); E.publish([{ order: id, supplier: DEMO_SUPPLIER }]); });
  for (const [d, , fn] of todo.sort((a, b) => a[0] - b[0] || a[1] - b[1])) { clock = d; fn(); }
  clock = 0; let r = 4500012; for (const p of [...st.prs.values()].slice(0, -3)) E.setErpNo(p.id, String(r++));
  return st;
}

// Simulated suppliers reply 15 to 45 seconds after a new forecast; the simulated ERP returns a number after about 10
function partners(cockpit, { skip = [], pace = 1, log = () => {} } = {}) {
  const { E, state } = cockpit, seen = new Map(), key = { id: 'sim' }, mark = l => `${l.id}/${l.sentQty}/${l.sentEnd}`;
  for (const l of E.all('links')) if (l.status === 'Sent') seen.set(mark(l), Infinity); // Replies already late stay late
  function tick() {
    const now = Date.now();
    try {
      for (const l of E.all('links')) {
        if (l.status !== 'Sent' || skip.includes(l.supplier) || state.orders.get(l.order)?.status !== 'Active') continue;
        const k = mark(l); if (!seen.has(k)) { seen.set(k, now + (15 + Math.random() * 30) * 1000 * pace); continue; } if (seen.get(k) > now) continue; seen.delete(k);
        const o = state.orders.get(l.order), last = state.infos.get(`${o.material}~${l.supplier}~${o.plant}`)?.conds.at(-1).price, item = ITEMS.find(i => i[0] === o.material), x = Math.random(), had = E.prQty(o.id, l.supplier);
        cockpit.system(key, 'importRows', ['commitments', [{ order: o.id, supplier: l.supplier, qty: x < 0.25 ? Math.max(1, had, Math.round(o.qty * 0.7)) : o.qty, date: C.addDays(o.end, x > 0.8 ? 6 : 0), price: last ?? item?.[5] ?? 100, note: x < 0.25 ? 'This is all we can confirm for now.' : x > 0.8 ? 'This is our earliest date.' : '' }]]);
      }
      for (const p of E.all('prs')) { if (p.erpNo) continue; const k = 'pr/' + p.id; if (!seen.has(k)) seen.set(k, now + 10000 * pace); else if (seen.get(k) <= now) { seen.delete(k); cockpit.system(key, 'importRows', ['prnumbers', [{ pr: p.id, erpNo: String(4500000 + (+p.id % 1000000) + 500) }]]); } }
    } catch (e) { log('Simulation: ' + e.message); }
  }
  const t = setInterval(tick, Math.max(20, 2000 * pace)); t.unref(); return { tick, stop: () => clearInterval(t) };
}
module.exports = { build, partners, DEMO_SUPPLIER };
