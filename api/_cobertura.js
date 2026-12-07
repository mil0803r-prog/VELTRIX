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

// ---------- Validar un pedido: estado, municipio, colonia y CP contra la cobertura ----------
const STOP = new Set(['COL', 'COLONIA', 'FRACC', 'FRACCIONAMIENTO', 'DE', 'DEL', 'LA', 'LAS', 'LOS', 'EL', 'Y', 'U', 'BARRIO', 'UNIDAD', 'U.', 'HAB', 'HABITACIONAL']);
const toks = (s) => norm(s).replace(/[^A-Z0-9 ]/g, ' ').split(' ').filter((t) => t && !STOP.has(t));
const clean = (s) => toks(s).join(' ');
// busca `txt` en `list` (nombres): exacto, contenido (único) o parecido; devuelve también sugerencias
function mejor(list, txt) {
  const t = clean(txt); if (!t) return { ok: false, valor: '', coincide: '', sugerencias: [] };
  const items = [...new Set(list)].map((n) => ({ n, c: clean(n) }));
  const ex = items.find((x) => x.c === t); if (ex) return { ok: true, valor: ex.n, coincide: 'exacto', sugerencias: [] };
  const tt = new Set(t.split(' '));
  const sc = items.map((x) => { const a = new Set(x.c.split(' ')); let i = 0; for (const w of a) if (tt.has(w)) i++; const u = a.size + tt.size - i; return { n: x.n, c: x.c, s: u ? i / u : 0, inc: x.c.includes(t) || t.includes(x.c) }; });
  const inc = sc.filter((x) => x.inc && x.c.length >= 3);
  if (inc.length === 1) return { ok: true, valor: inc[0].n, coincide: 'parecido', sugerencias: [] };
  const sug = sc.filter((x) => x.s > 0.2 || x.inc).sort((a, b) => b.s - a.s || a.n.localeCompare(b.n)).slice(0, 6).map((x) => x.n);
  return { ok: false, valor: '', coincide: '', sugerencias: sug };
}
const ESTADO_ALIAS = [[/\b(CDMX|D F|DF|DISTRITO FEDERAL|CIUDAD DE MEXICO)\b/, 'CIUDAD DE MEXICO'], [/\b(ESTADO DE MEXICO|EDO MEX|EDOMEX|EDO DE MEXICO)\b/, 'MEXICO'], [/\bVERACRUZ\b/, 'VERACRUZ DE IGNACIO DE LA LLAVE'], [/\bCOAHUILA\b/, 'COAHUILA DE ZARAGOZA']];
function estadoIdx(db, txt) {
  const t = ' ' + norm(txt).replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ') + ' '; if (t.trim() === '') return -1;
  for (const [re, nom] of ESTADO_ALIAS) if (re.test(t.trim())) { const i = db.normEst.indexOf(nom); if (i >= 0) return i; }
  let i = db.normEst.indexOf(t.trim()); if (i >= 0) return i;
  let best = -1, bl = 0; db.normEst.forEach((n, k) => { if ((t.includes(' ' + n + ' ') || n.includes(t.trim())) && n.length > bl) { best = k; bl = n.length; } }); return best;
}
function validar(q) {
  const db = load(), cp = String(q.cp || '').replace(/\D/g, '').padStart(String(q.cp || '').replace(/\D/g, '') ? 5 : 0, '0').slice(0, 5);
  const e = estadoIdx(db, q.estado), out = { entrada: { estado: q.estado || '', municipio: q.municipio || '', colonia: q.colonia || '', cp }, mensajes: [] };
  out.estado = e >= 0 ? { ok: true, valor: db.estados[e] } : { ok: false, valor: '', sugerencias: q.estado ? db.estados.filter((n) => mejor([n], q.estado).ok).slice(0, 5) : [] };
  // CP primero: aunque el estado o municipio vengan mal, el CP dice dónde está
  const cpRows = cp ? (db.byCp.get(Number(cp)) || []) : [];
  const cpInfo = new Map(); for (let j = 0; j < cpRows.length; j += 2) { const c = db.cars[cpRows[j]], i = cpRows[j + 1], m = db.mun[c.mu[i]]; cpInfo.set(m[0] + '|' + m[1] + '|' + c.ncol[i], { e: m[0], m: m[1], c: c.co[i] }); }
  // municipio dentro del estado (o en todo el país si el estado no se reconoció)
  const munIdx = []; db.mun.forEach((m, k) => { if (e < 0 || m[0] === e) munIdx.push(k); });
  const munNames = munIdx.map((k) => db.mun[k][1]);
  const mm = mejor(munNames, q.municipio);
  out.municipio = mm.ok ? { ok: true, valor: mm.valor, coincide: mm.coincide } : { ok: false, valor: '', sugerencias: mm.sugerencias };
  let munSel = mm.ok ? munIdx.filter((k) => db.mun[k][1] === mm.valor) : [];
  if (q.soloCp && !munSel.length && cpInfo.size) { const ks = new Set([...cpInfo.values()].map((x) => x.e + '|' + x.m)); munSel = db.mun.map((m, k) => k).filter((k) => ks.has(db.mun[k][0] + '|' + db.mun[k][1])); } // para días de entrega: si el municipio no vino, el CP lo dice
  // colonias de ese municipio en cualquier transportadora
  const cols = new Map(); // ncol -> {c, cp:Set}
  if (munSel.length) { const ms = new Set(munSel); db.cars.forEach((c) => { for (let i = 0; i < c.n; i++) if (ms.has(c.mu[i])) { let r = cols.get(c.ncol[i]); if (!r) cols.set(c.ncol[i], (r = { c: c.co[i], cps: new Set() })); r.cps.add(c.cp[i]); } }); }
  // colonias que existen en ese CP (el CP manda: la colonia se revisa primero contra ellas)
  const coloniasCp = [...new Set([...cpInfo.values()].map((x) => x.c))].sort();
  let cm = mejor([...cols.values()].map((x) => x.c), q.colonia);
  const cmCp = coloniasCp.length ? mejor(coloniasCp, q.colonia) : { ok: false };
  let porCp = false;
  if (cmCp.ok && (!cm.ok || norm(cm.valor) !== norm(cmCp.valor))) { // la del CP gana si la otra no es del CP
    const enCpNorm = new Set(coloniasCp.map(norm));
    if (!cm.ok || !enCpNorm.has(norm(cm.valor))) { cm = cmCp; porCp = true; }
  }
  out.colonia = cm.ok ? { ok: true, valor: cm.valor, coincide: cm.coincide, ...(porCp ? { porCp: true } : {}) } : { ok: false, valor: '', sugerencias: cm.sugerencias };
  out.coloniasDelCp = coloniasCp.slice(0, 40);
  if (!cm.ok && coloniasCp.length) out.colonia.sugerencias = [...new Set([...(cm.sugerencias || []), ...coloniasCp])].slice(0, 8);
  // CP
  if (cp) {
    const enCp = [...cpInfo.values()], colN = cm.ok ? norm(cm.valor) : '';
    out.cp = { ok: enCp.length > 0, valor: cp, enMunicipio: enCp.some((x) => munSel.includes(db.mun.findIndex((m, k) => m[0] === x.e && m[1] === x.m && munSel.includes(k)))), coincideColonia: !!colN && enCp.some((x) => norm(x.c) === colN), ubicacion: enCp.slice(0, 6).map((x) => ({ estado: db.estados[x.e], municipio: x.m, colonia: x.c })) };
    if (cm.ok && cols.get(colN)) out.cp.cpsDeColonia = [...cols.get(colN).cps].sort((a, b) => a - b).map((n) => String(n).padStart(5, '0'));
  } else out.cp = { ok: false, valor: '', falta: true };
  // cobertura de la colonia validada (si hay CP que coincide, solo ese CP)
  const grupos = new Map();
  if (cm.ok) { const colN = norm(cm.valor), ms = new Set(munSel);
    db.cars.forEach((c, ci) => { for (let i = 0; i < c.n; i++) if (ms.has(c.mu[i]) && c.ncol[i] === colN && (!cp || !out.cp.coincideColonia || String(c.cp[i]).padStart(5, '0') === cp)) { const key = c.cp[i] + '|' + c.ncol[i]; let g = grupos.get(key); if (!g) grupos.set(key, (g = { ...row(db, c, i), cov: [] })); g.cov.push(cell(db, c, i)); } }); }
  out.grupos = [...grupos.values()].map((g) => ({ ...g, e: db.estados[g.e] }));
  // veredicto
  const hayLibre = out.grupos.some((g) => g.cov.some((v) => !v.w)), hayCob = out.grupos.length > 0;
  const M = out.mensajes;
  if (!out.estado.ok) M.push('No reconozco el estado «' + (q.estado || '') + '».'); else M.push('Estado: ' + out.estado.valor + '.');
  if (!out.municipio.ok) M.push('El municipio «' + (q.municipio || '') + '» no aparece en la cobertura' + (e >= 0 ? ' de ' + out.estado.valor : '') + '.'); else if (mm.coincide === 'parecido') M.push('Municipio parecido: «' + mm.valor + '» (tú escribiste «' + q.municipio + '»).');
  if (munSel.length && !cm.ok) M.push('La colonia «' + (q.colonia || '') + '» no está en la cobertura de ' + out.municipio.valor + '.'); else if (cm.ok && cm.coincide === 'parecido') M.push('Colonia parecida: «' + cm.valor + '» (tú escribiste «' + q.colonia + '»).');
  if (porCp) M.push('Colonia tomada del código postal ' + cp + ': «' + cm.valor + '» (tú escribiste «' + q.colonia + '»).');
  if (cp && out.cp.ok && !out.colonia.ok && coloniasCp.length) M.push('Las colonias del CP ' + cp + ' son: ' + coloniasCp.slice(0, 8).join(', ') + (coloniasCp.length > 8 ? '…' : '') + '.');
  if (cp && !out.cp.ok) M.push('El código postal ' + cp + ' no aparece en la cobertura.');
  else if (cp && cm.ok && !out.cp.coincideColonia) M.push('El CP ' + cp + ' no corresponde a esa colonia' + (out.cp.cpsDeColonia ? ' (sus CP son ' + out.cp.cpsDeColonia.join(', ') + ')' : '') + '.');
  if (cp && out.cp.ok && (!out.estado.ok || !out.municipio.ok) && out.cp.ubicacion[0]) { const u = out.cp.ubicacion[0]; M.push('El CP ' + cp + ' corresponde a ' + u.colonia + ', ' + u.municipio + ', ' + u.estado + '. Revisa el estado y el municipio.'); }
  out.veredicto = !hayCob ? (out.cp.ok || out.municipio.ok ? 'revisar' : 'sin') : (hayLibre ? 'cubierta' : 'pausa');
  if (out.veredicto === 'cubierta' && cp && out.cp.ok && !out.cp.coincideColonia) out.veredicto = 'revisar';
  return out;
}

const BOD_CORTO = { 'VALLE MÉXICO': 'Valle', MTY: 'MTY', GDL: 'GDL', CDMX: 'CDMX' };
// días de entrega por transportadora para un destino (estado, municipio, colonia, cp), para mostrarlos en Subir pedido
function dias(q) {
  const v = validar({ ...q, soloCp: true }), db = load(), res = resumen(), out = { veredicto: v.veredicto, colonia: v.colonia.ok ? v.colonia.valor : '', carriers: {} };
  const meta = Object.fromEntries(res.carriers.map((c) => [c.k, c]));
  v.grupos.forEach((g) => g.cov.forEach((x) => {
    const m = meta[x.k] || { nombre: x.k, tiempos: [] }; let r = out.carriers[x.k]; if (!r) r = out.carriers[x.k] = { nombre: m.nombre, dias: [], w: 1, ruta: '' };
    x.t.forEach((d, j) => { if (typeof d !== 'number') return; const b = BOD_CORTO[(m.tiempos[j] || {}).bodega] || (m.tiempos[j] || {}).bodega || ''; const f = r.dias.find((z) => z.b === b); if (f) f.d = Math.min(f.d, d); else r.dias.push({ b, d }); });
    if (!x.w) r.w = 0; if (x.r && !r.ruta) r.ruta = x.r;
  }));
  return out;
}

// Entrega por código postal (opcionalmente solo una colonia): mínimo de días por transportadora y bodega. Lo usa el MCP.
function porCp(cpIn, colonia) {
  const db = load(), cp = Number(String(cpIn || '').replace(/\D/g, '')), rows = cp ? (db.byCp.get(cp) || []) : [], res = resumen();
  const meta = Object.fromEntries(res.carriers.map((c) => [c.k, c])), colN = colonia ? norm(colonia) : '', ubic = new Map(), car = {};
  for (let j = 0; j < rows.length; j += 2) {
    const c = db.cars[rows[j]], i = rows[j + 1];
    if (colN && c.ncol[i] !== colN) continue;
    const m = db.mun[c.mu[i]]; ubic.set(m[0] + '|' + m[1] + '|' + c.ncol[i], { estado: db.estados[m[0]], municipio: m[1], colonia: c.co[i] });
    const x = cell(db, c, i), mt = meta[x.k] || { nombre: x.k, tiempos: [] }; let r = car[x.k]; if (!r) r = car[x.k] = { k: x.k, nombre: mt.nombre, dias: [], pausa: true, ruta: '' };
    x.t.forEach((d, jj) => { if (typeof d !== 'number') return; const b = BOD_CORTO[(mt.tiempos[jj] || {}).bodega] || (mt.tiempos[jj] || {}).bodega || ''; const f = r.dias.find((z) => z.bodega === b); if (f) f.dias = Math.min(f.dias, d); else r.dias.push({ bodega: b, dias: d }); });
    if (!x.w) r.pausa = false; if (x.r && !r.ruta) r.ruta = x.r;
  }
  return { cp: cpIn ? String(cp).padStart(5, '0') : '', existe: ubic.size > 0, ubicaciones: [...ubic.values()], carriers: Object.values(car) };
}

function handle(q) {
  const a = q.a;
  if (a === 'cob') return resumen();
  if (a === 'cobbuscar') return buscar(q);
  if (a === 'cobestado') return estado(q);
  if (a === 'cobrank') return ranking(q);
  if (a === 'cobtorre') return torre(q);
  if (a === 'cobvalidar') return validar(q);
  if (a === 'cobdias') return dias(q);
  return null;
}

module.exports = { porCp, dias, validar, torre, handle, resumen, buscar, estado, ranking, detalleEstado, consultar, transportadoras, load, norm };
