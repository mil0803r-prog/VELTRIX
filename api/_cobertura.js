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

function handle(q) {
  const a = q.a;
  if (a === 'cob') return resumen();
  if (a === 'cobbuscar') return buscar(q);
  if (a === 'cobestado') return estado(q);
  return null;
}

module.exports = { handle, resumen, buscar, estado, load, norm };
