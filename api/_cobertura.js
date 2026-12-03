// Cobertura de transportadoras de México (con recaudo), a partir del Excel "Con Recaudo - Cobertura Transportadoras México".
// Datos en data/cobertura.json.gz (se regenera con scripts/extraer-cobertura.py). Solo lectura, igual para todas las cuentas.
const fs = require('fs'), path = require('path'), zlib = require('zlib');

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const LINK_FIX = { 'https://coordi.com/sucursales/': 'Sucursales · ocurre', 'https://coordinadora.com/': 'Rastreo Coordi' };
const WARN = /PAUSA/; // rutas que avisan que el servicio está detenido

let DB = null;
function load() {
  if (DB) return DB;
  const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(process.cwd(), 'data', 'cobertura.json.gz'))).toString('utf8'));
  const estados = raw.estados, mun = raw.municipios; // mun[i] = [estadoIdx, nombre]
  const normEst = estados.map(norm);
  const cars = raw.carriers.map((c) => {
    const n = c.cp.length, ncol = new Array(n), nmun = new Array(n);
    for (let i = 0; i < n; i++) { ncol[i] = norm(c.co[i]); }
    const muN = mun.map((m) => norm(m[1]));
    for (let i = 0; i < n; i++) nmun[i] = muN[c.mu[i]];
    return { ...c, nombre: c.n, n, ncol, nmun, links: c.links.map((l) => ({ t: LINK_FIX[l.u] || l.t, u: l.u })) };
  });
  // índice por código postal
  const byCp = new Map();
  cars.forEach((c, ci) => { for (let i = 0; i < c.n; i++) { const k = c.cp[i]; let a = byCp.get(k); if (!a) byCp.set(k, (a = [])); a.push(ci, i); } });
  DB = { cars, estados, mun, normEst, byCp, total: raw.total, fuente: raw.fuente, generado: raw.generado, linksResumen: raw.links_resumen };
  return DB;
}

const cell = (db, c, i) => ({
  k: c.k, t: c.t.map((col) => col[i]), r: c.r[i] || '', w: WARN.test(c.r[i] || '') ? 1 : 0,
});
const row = (db, c, i) => ({ cp: c.cp[i], e: db.mun[c.mu[i]][0], m: db.mun[c.mu[i]][1], c: c.co[i] });

function resumen() {
  const db = load(), porEstado = {}, estIdx = db.estados;
  const carriers = db.cars.map((c) => {
    const est = new Array(estIdx.length).fill(0), rutas = {}, tiempos = c.t.map(() => ({})), cps = new Set(), munis = new Set();
    for (let i = 0; i < c.n; i++) {
      est[db.mun[c.mu[i]][0]]++; cps.add(c.cp[i]); munis.add(c.mu[i]);
      if (c.r[i]) rutas[c.r[i]] = (rutas[c.r[i]] || 0) + 1;
      c.t.forEach((col, j) => { const v = col[i]; if (v !== null && v !== undefined) tiempos[j][v] = (tiempos[j][v] || 0) + 1; });
    }
    est.forEach((v, e) => { if (v) (porEstado[e] = porEstado[e] || {})[c.k] = v; });
    const tl = c.t.map((col, j) => {
      let s = 0, m = 0, mn = Infinity, mx = 0;
      for (const v of col) if (typeof v === 'number') { s += v; m++; mn = Math.min(mn, v); mx = Math.max(mx, v); }
      return { bodega: c.tiempos[j], dist: tiempos[j], prom: m ? s / m : null, min: m ? mn : null, max: m ? mx : null, con: m };
    });
    return {
      k: c.k, nombre: c.nombre, asentamientos: c.n, cps: cps.size, municipios: munis.size,
      estados: est.map((v, e) => (v ? [e, v] : null)).filter(Boolean).sort((a, b) => b[1] - a[1]),
      rutas, tiempos: tl, links: c.links, pausa: Object.keys(rutas).filter((r) => WARN.test(r)).reduce((a, r) => a + rutas[r], 0),
    };
  });
  const general = db.estados.map((nombre, e) => {
    const por = porEstado[e] || {}; return { e, nombre, total: Object.values(por).reduce((a, b) => a + b, 0), por };
  }).sort((a, b) => b.total - a.total);
  return { fuente: db.fuente, generado: db.generado, total: db.total, cpsUnicos: db.byCp.size, municipiosTotal: db.mun.length, estados: db.estados, carriers, general, linksResumen: db.linksResumen };
}

// Búsqueda por código postal, colonia, municipio o estado; agrupa por (CP + colonia) con las transportadoras que cubren.
function buscar(q) {
  const db = load();
  const txt = norm(q.q), est = q.e !== undefined && q.e !== '' ? Number(q.e) : -1;
  const keys = String(q.c || '').split(',').filter(Boolean), ruta = norm(q.ruta);
  const carIdx = db.cars.map((c, i) => i).filter((i) => !keys.length || keys.includes(db.cars[i].k));
  const toks = txt.split(' ').filter(Boolean), cp = /^\d{4,5}$/.test(txt) ? Number(txt) : null;
  const LIM = Math.min(Number(q.limit) || 80, 200);
  const groups = new Map(), cuenta = {}, estC = {};
  let matches = 0;
  const visit = (ci, i) => {
    const c = db.cars[ci];
    if (est >= 0 && db.mun[c.mu[i]][0] !== est) return;
    if (ruta && norm(c.r[i]) !== ruta) return;
    if (cp === null && toks.length) { const hay = c.ncol[i] + ' ' + c.nmun[i] + ' ' + db.normEst[db.mun[c.mu[i]][0]]; for (const t of toks) if (!hay.includes(t)) return; }
    matches++; cuenta[c.k] = (cuenta[c.k] || 0) + 1;
    const key = c.cp[i] + '|' + c.ncol[i];
    let g = groups.get(key);
    if (!g) { g = { ...row(db, c, i), cov: [] }; groups.set(key, g); }
    g.cov.push(cell(db, c, i));
  };
  if (cp !== null) { const a = db.byCp.get(cp) || []; for (let j = 0; j < a.length; j += 2) if (carIdx.includes(a[j])) visit(a[j], a[j + 1]); }
  else if (txt || est >= 0 || ruta) for (const ci of carIdx) for (let i = 0; i < db.cars[ci].n; i++) visit(ci, i);
  else return { grupos: [], total: 0, cuenta: {}, vacio: true };
  const all = [...groups.values()].sort((a, b) => a.cp - b.cp || a.c.localeCompare(b.c));
  for (const g of all) { const k = db.estados[g.e]; estC[k] = (estC[k] || 0) + 1; }
  return {
    total: all.length, filas: matches, cuenta, estados: estC, limite: LIM,
    grupos: all.slice(0, LIM).map((g) => ({ ...g, e: db.estados[g.e] })),
  };
}

// Municipios de un estado y cuántos asentamientos cubre cada transportadora.
function estado(q) {
  const db = load(), e = Number(q.e);
  if (!Number.isInteger(e) || e < 0 || e >= db.estados.length) return { error: 'Estado inválido', code: 400 };
  const mm = new Map();
  db.cars.forEach((c) => { for (let i = 0; i < c.n; i++) { const mi = c.mu[i]; if (db.mun[mi][0] !== e) continue; let r = mm.get(mi); if (!r) mm.set(mi, (r = { m: db.mun[mi][1], por: {}, cps: new Set() })); r.por[c.k] = (r.por[c.k] || 0) + 1; r.cps.add(c.cp[i]); } });
  const municipios = [...mm.values()].map((r) => ({ m: r.m, por: r.por, cps: r.cps.size, total: Object.values(r.por).reduce((a, b) => a + b, 0) })).sort((a, b) => a.m.localeCompare(b.m, 'es'));
  return { estado: db.estados[e], municipios, carriers: db.cars.map((c) => c.k) };
}


// ---------- Rankings (alimentan la pestaña "Asistente" y las herramientas de la IA) ----------
const BOD = { VALLE: 'VALLE MÉXICO', 'VALLE MEXICO': 'VALLE MÉXICO', CDMX: 'VALLE MÉXICO', MTY: 'MTY', MONTERREY: 'MTY', GDL: 'GDL', GUADALAJARA: 'GDL' };
const bodegaKey = (b) => BOD[norm(b)] || 'VALLE MÉXICO';
const findEstado = (db, txt) => { const t = norm(txt); if (!t) return -1; let i = db.normEst.indexOf(t); if (i >= 0) return i; i = db.normEst.findIndex((n) => n.includes(t) || t.includes(n)); return i; };
const findCar = (db, k) => { const t = norm(k).toLowerCase().replace(/[^a-z]/g, ''); return db.cars.findIndex((c) => c.k === t || norm(c.nombre).toLowerCase().replace(/[^a-z]/g, '').includes(t) && t.length > 2); };

// Promedio de días por estado desde una bodega, opcionalmente solo una transportadora.
function ranking(q) {
  const db = load(), bodega = bodegaKey(q.bodega || q.b), ci = q.c || q.transportadora ? findCar(db, q.c || q.transportadora) : -1;
  if ((q.c || q.transportadora) && ci < 0) return { error: 'Transportadora no encontrada: ' + (q.c || q.transportadora), code: 400 };
  const cars = ci >= 0 ? [db.cars[ci]] : db.cars, E = db.estados.length;
  const acc = Array.from({ length: E }, () => ({ s: 0, n: 0, tot: 0, r3: 0, r7: 0, por: {} }));
  for (const c of cars) {
    const j = c.tiempos.indexOf(bodega);
    for (let i = 0; i < c.n; i++) {
      const a = acc[db.mun[c.mu[i]][0]]; a.tot++;
      const p = (a.por[c.k] = a.por[c.k] || { n: 0, s: 0, tot: 0 }); p.tot++;
      const v = j >= 0 ? c.t[j][i] : null;
      if (typeof v === 'number') { a.s += v; a.n++; if (v <= 3) a.r3++; if (v <= 7) a.r7++; p.n++; p.s += v; }
    }
  }
  let out = acc.map((a, e) => ({
    estado: db.estados[e], asentamientos: a.tot, conTiempo: a.n,
    promedioDias: a.n ? Math.round((a.s / a.n) * 10) / 10 : null,
    pct3dias: a.n ? Math.round((a.r3 / a.n) * 100) : null, pct7dias: a.n ? Math.round((a.r7 / a.n) * 100) : null,
    transportadoras: Object.entries(a.por).map(([k, p]) => ({ k, asentamientos: p.tot, promedioDias: p.n ? Math.round((p.s / p.n) * 10) / 10 : null })).sort((x, y) => y.asentamientos - x.asentamientos),
  })).filter((x) => x.asentamientos > 0);
  const minA = Number(q.min) || 0; out = out.filter((x) => x.asentamientos >= minA);
  const orden = q.orden === 'cobertura' ? (a, b) => b.asentamientos - a.asentamientos : (a, b) => (a.promedioDias ?? 99) - (b.promedioDias ?? 99) || b.asentamientos - a.asentamientos;
  out.sort(orden);
  const lim = Math.min(Number(q.limite) || 40, 40);
  return {
    bodega, transportadora: ci >= 0 ? db.cars[ci].nombre : 'todas',
    nota: 'Días promedio de entrega desde esa bodega, calculado sobre los asentamientos que traen tiempo en el Excel. Afimex no trae tiempos. Solo Coordi y Quality Post traen MTY y GDL.',
    estados: out.slice(0, lim),
  };
}

// Torre logística: días por municipio de un estado, o por colonia de un municipio, desde una bodega.
function torre(q) {
  const db = load(), e = Number(q.e);
  if (!Number.isInteger(e) || e < 0 || e >= db.estados.length) return { error: 'Estado inválido', code: 400 };
  const bodega = bodegaKey(q.bodega || q.b), mq = q.m ? norm(q.m) : '';
  const r1 = (x) => Math.round(x * 10) / 10;
  if (!mq) {
    const mm = new Map();
    for (const c of db.cars) {
      const j = c.tiempos.indexOf(bodega);
      for (let i = 0; i < c.n; i++) {
        const mi = c.mu[i]; if (db.mun[mi][0] !== e) continue;
        let r = mm.get(mi); if (!r) mm.set(mi, (r = { m: db.mun[mi][1], por: {}, s: 0, t: 0, n: 0 }));
        const p = (r.por[c.k] = r.por[c.k] || { n: 0, s: 0, t: 0 }); p.n++; r.n++;
        const v = j >= 0 ? c.t[j][i] : null; if (typeof v === 'number') { p.s += v; p.t++; r.s += v; r.t++; }
      }
    }
    const municipios = [...mm.values()].map((r) => ({ m: r.m, asentamientos: r.n, promedioDias: r.t ? r1(r.s / r.t) : null,
      por: Object.fromEntries(Object.entries(r.por).map(([k, p]) => [k, { n: p.n, d: p.t ? r1(p.s / p.t) : null }])) }));
    return { estado: db.estados[e], bodega, nivel: 'municipios', municipios };
  }
  const cm = new Map(); let hallado = null;
  for (const c of db.cars) {
    const j = c.tiempos.indexOf(bodega);
    for (let i = 0; i < c.n; i++) {
      const mi = c.mu[i]; if (db.mun[mi][0] !== e || norm(db.mun[mi][1]) !== mq) continue;
      hallado = db.mun[mi][1]; const key = c.cp[i] + '|' + norm(c.co[i]);
      let r = cm.get(key); if (!r) cm.set(key, (r = { cp: c.cp[i], c: c.co[i], por: {} }));
      const v = j >= 0 ? c.t[j][i] : null;
      r.por[c.k] = { d: typeof v === 'number' ? v : null, r: c.r[i] || undefined };
    }
  }
  if (!hallado) return { error: 'Municipio no encontrado', code: 400 };
  const todas = [...cm.values()], LIM = 1500;
  return { estado: db.estados[e], municipio: hallado, bodega, nivel: 'colonias', total: todas.length, truncado: todas.length > LIM || undefined, colonias: todas.slice(0, LIM) };
}

function detalleEstado(q) {
  const db = load(), e = findEstado(db, q.estado);
  if (e < 0) return { error: 'Estado no encontrado: ' + q.estado, code: 400 };
  const por = db.cars.map((c) => {
    let n = 0, cps = new Set(); const s = c.tiempos.map(() => ({ s: 0, n: 0 })), rutas = {};
    for (let i = 0; i < c.n; i++) { if (db.mun[c.mu[i]][0] !== e) continue; n++; cps.add(c.cp[i]); if (c.r[i]) rutas[c.r[i]] = (rutas[c.r[i]] || 0) + 1; c.t.forEach((col, j) => { if (typeof col[i] === 'number') { s[j].s += col[i]; s[j].n++; } }); }
    return n ? { transportadora: c.nombre, asentamientos: n, codigosPostales: cps.size, rutas, diasPromedio: Object.fromEntries(c.tiempos.map((b, j) => [b, s[j].n ? Math.round((s[j].s / s[j].n) * 10) / 10 : null])) } : null;
  }).filter(Boolean);
  const m = estado({ e });
  return { estado: db.estados[e], transportadoras: por, municipiosPrincipales: m.municipios.sort((a, b) => b.total - a.total).slice(0, 12).map((x) => ({ municipio: x.m, asentamientos: x.total, transportadoras: Object.keys(x.por) })) };
}

const nombres = (db, r) => ({ ...r, grupos: undefined, resultados: (r.grupos || []).slice(0, 12).map((g) => ({
  cp: g.cp, colonia: g.c, municipio: g.m, estado: g.e,
  cobertura: g.cov.map((v) => { const c = db.cars.find((x) => x.k === v.k); return { transportadora: c.nombre, dias: Object.fromEntries(c.tiempos.map((b, j) => [b, v.t[j]])), ruta: v.r || undefined, pausaTemporal: v.w ? true : undefined }; }),
})) });

function consultar(q) {
  const db = load(); const p = { q: q.q || '', limit: 12 };
  if (q.estado) { const e = findEstado(db, q.estado); if (e < 0) return { error: 'Estado no encontrado: ' + q.estado, code: 400 }; p.e = String(e); }
  if (q.transportadora) { const ci = findCar(db, q.transportadora); if (ci < 0) return { error: 'Transportadora no encontrada: ' + q.transportadora, code: 400 }; p.c = db.cars[ci].k; }
  const r = buscar(p);
  return r.vacio ? { error: 'Indica un código postal, colonia, municipio o estado', code: 400 } : { totalAsentamientos: r.total, porTransportadora: r.cuenta, mostrando: Math.min(12, r.total), ...nombres(db, r) };
}

function transportadoras() {
  const r = resumen();
  return r.carriers.map((c) => ({ transportadora: c.nombre, asentamientos: c.asentamientos, estados: c.estados.length, estadosPrincipales: c.estados.slice(0, 5).map(([e, n]) => r.estados[e] + ' (' + n + ')'), tiempos: c.tiempos.map((t) => ({ bodega: t.bodega, promedioDias: t.prom === null ? null : Math.round(t.prom * 10) / 10, min: t.min, max: t.max })), rutas: c.rutas, pausaTemporal: c.pausa || undefined, enlaces: c.links }));
}

function handle(q) {
  const a = q.a;
  if (a === 'cob') return resumen();
  if (a === 'cobbuscar') return buscar(q);
  if (a === 'cobestado') return estado(q);
  if (a === 'cobrank') return ranking(q);
  if (a === 'cobtorre') return torre(q);
  return null;
}

module.exports = { torre, handle, resumen, buscar, estado, ranking, detalleEstado, consultar, transportadoras, load, norm };
