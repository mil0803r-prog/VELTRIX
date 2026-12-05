// Panel Golden · parte 2: clientes y envíos, efectividad (Mi operación + Torre), finanzas, pauta, trazabilidad,
// huella de todo Dropi, pagos de la tienda, Torre guardada, consumo de WhatsApp y archivos adjuntos.
// Lo llama _golden.js: simple() no necesita los pedidos; full() sí (recibe G con pedidos, periodo y cuentas).
const crypto = require('crypto');
const meta = require('./_meta');
const cob = require('./_cobertura');

const day = (d) => String(d || '').slice(0, 10);
const r0 = (x) => Math.round(x);
const r1 = (x) => Math.round(x * 10) / 10;
const clip = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);
const nrm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const last10 = (t) => String(t || '').replace(/\D/g, '').slice(-10);

// Nombres de lugares sin tildes, sin «D.C.» y con los alias de México (Estado de México = MEXICO, Ciudad de México = CDMX…)
const ALIAS = { 'CIUDAD DE MEXICO': 'CDMX', 'DISTRITO FEDERAL': 'CDMX', DF: 'CDMX', 'CD DE MEXICO': 'CDMX', 'CD MEXICO': 'CDMX', 'ESTADO DE MEXICO': 'MEXICO', 'EDO DE MEXICO': 'MEXICO', 'EDO MEXICO': 'MEXICO', EDOMEX: 'MEXICO', 'COAHUILA DE ZARAGOZA': 'COAHUILA', 'VERACRUZ DE IGNACIO DE LA LLAVE': 'VERACRUZ', 'MICHOACAN DE OCAMPO': 'MICHOACAN', 'NUEVO LEON': 'NUEVO LEON', 'VALLE DEL CAUCA': 'VALLE' };
function geo(s) { const t = String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\bD\.?\s?C\.?(?=\s|$)/g, ' ').replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim(); return ALIAS[t] || t; }

// ---- clave de las acciones sensibles ----
const KEY = () => process.env.GOLDEN_KEY || '';
function keyOk(req, body, H) {
  const k = KEY(); if (!k) return H.DEMO();
  const got = String((req.headers && req.headers['x-golden-key']) || (body && body.key) || '');
  const a = Buffer.from(got), b = Buffer.from(k);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---- teléfono mexicano: 10 dígitos (acepta 52 o 521 delante) -> 52 + 10 ----
function telMx(t) {
  let d = String(t || '').replace(/\D/g, '');
  if (d.length === 13 && d.startsWith('521')) d = d.slice(3); else if (d.length === 12 && d.startsWith('52')) d = d.slice(2);
  return d.length === 10 ? '52' + d : '';
}

// ---- datos de ejemplo de la Torre (solo en demostración): misma forma que la que guarda Claude ----
function torreDemo() {
  let s = 4242; const R = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const rows = [];
  for (const d of ['CDMX', 'Jalisco', 'Nuevo León', 'Estado de México', 'Puebla', 'Veracruz', 'Querétaro', 'Yucatán'])
    for (let c = 1; c <= 9; c++) for (const t of ['Veloces', 'Tiui', 'Coordi', 'Ampm']) {
      const g = 20 + Math.floor(R() * 160), e = Math.round(g * (0.55 + R() * 0.35)), dv = Math.round(g * (0.05 + R() * 0.25));
      rows.push([d, d === 'CDMX' ? 'Alcaldía ' + c : 'Ciudad ' + c, t, e, dv, g, +(2 + R() * 5).toFixed(1), Math.round(90 + R() * 80)]);
    }
  return { generado: new Date().toISOString().slice(0, 10), demo: true, filas: rows };
}

// ============================================================ simple (sin pedidos)
async function simple(a, q, body, req, res, H, X) {
  const send = (c, o) => H.json(res, c, o), post = req.method === 'POST', del = req.method === 'DELETE';
  const denegar = () => { send(KEY() ? 401 : 503, { error: KEY() ? 'Clave Golden incorrecta' : 'Falta la variable GOLDEN_KEY en Vercel', sinClave: !KEY() }); return true; };
  const sens = () => (keyOk(req, body, H) ? false : denegar());

  // --- clientes a mano (con o sin pantallazo «por leer») ---
  if (a === 'gdclientesmano') {
    let lst = await H.store.get('golden', H.key('clientes'), []);
    if (post) {
      const id = clip(body.id, 20);
      const ex = id ? lst.find((x) => x.id === id) : null;
      const pant = /^data:image\/(png|jpe?g|webp);base64,/.test(body.pantallazo || '') && body.pantallazo.length < 700000 ? body.pantallazo : '';
      const telRaw = String(body.tel || '').replace(/\D/g, '');
      const tel = telRaw ? telMx(telRaw) : '';
      if (telRaw && !tel) return send(400, { error: 'El celular debe tener 10 dígitos (México)' });
      const nombre = clip(body.nombre, 60);
      if (!tel && !pant && !(ex && ex.pantallazo)) return send(400, { error: 'Falta el celular (o sube un pantallazo para que Claude lo lea)' });
      if (tel && !nombre) return send(400, { error: 'Falta el nombre' });
      const prev = ex || (tel ? lst.find((x) => x.tel === tel) : null);
      const it = { id: (prev && prev.id) || crypto.randomBytes(4).toString('hex'), nombre, apellido: clip(body.apellido, 60), tel, dir: clip(body.dir, 160), depto: clip(body.depto, 60), ciudad: clip(body.ciudad, 60), producto: clip(body.producto, 80), nota: clip(body.nota, 300), pantallazo: pant || (prev ? prev.pantallazo || '' : ''), ts: Date.now() };
      it.porLeer = !it.tel && !!it.pantallazo;
      if (prev) lst = lst.map((x) => (x === prev ? { ...prev, ...it } : x)); else lst.unshift(it);
      await H.store.set('golden', H.key('clientes'), lst.slice(0, 1000));
    } else if (del) {
      lst = lst.filter((x) => x.id !== String(q.id) && (!q.tel || x.tel !== telMx(q.tel)));
      await H.store.set('golden', H.key('clientes'), lst);
    }
    lst = await H.store.get('golden', H.key('clientes'), []);
    return send(200, { clientes: lst, porLeer: lst.filter((x) => x.porLeer).length });
  }

  // --- pagos de la tienda (los guarda Claude desde Shopify): pasarela, total, recibido, pendiente ---
  if (a === 'gdpagos') {
    const m = await H.store.get('golden', H.key('pagos'), {});
    if (post) {
      if (sens()) return;
      const k = clip(body.shop_order_number || body.pedido || body.tel, 40); if (!k) return send(400, { error: 'Falta el número de pedido de la tienda o el teléfono' });
      m[k] = { tel: last10(body.tel), pasarela: clip(body.pasarela, 60), total: Number(body.total) || 0, recibido: Number(body.recibido) || 0, pendiente: Number(body.pendiente) || 0, fecha: clip(body.fecha, 25), ts: Date.now() };
      const ks = Object.keys(m); if (ks.length > 5000) for (const x of ks.sort((u, v) => m[u].ts - m[v].ts).slice(0, ks.length - 5000)) delete m[x];
      await H.store.set('golden', H.key('pagos'), m);
    } else if (del) { if (sens()) return; delete m[String(q.id)]; await H.store.set('golden', H.key('pagos'), m); }
    return send(200, { total: Object.keys(m).length, pagos: m });
  }

  // --- huella del cliente en TODO Dropi (la API no la entrega: Claude la lee del panel de Dropi y la guarda) ---
  if (a === 'gdhuelladropi') {
    const m = await H.store.get('golden', H.key('huelladropi'), {});
    if (post) {
      if (sens()) return;
      const t = last10(body.tel); if (t.length < 8) return send(400, { error: 'Teléfono inválido' });
      const n = (v) => Math.max(0, Math.round(Number(v) || 0)), obj = (o) => (o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).slice(0, 30).map(([k, v]) => [clip(k, 40), typeof v === 'object' ? { entregados: n(v.entregados), devueltos: n(v.devueltos), total: n(v.total) } : n(v)])) : {});
      m[t] = { fuente: clip(body.fuente || 'Panel de Dropi', 60), total: n(body.total), propios: n(body.propios), otras: n(body.otras), entregados: n(body.entregados), devueltos: n(body.devueltos), enCamino: n(body.enCamino), porTransportadora: obj(body.porTransportadora), porTipo: obj(body.porTipo), porValor: obj(body.porValor), leida: clip(body.leida || new Date().toISOString().slice(0, 10), 25), ts: Date.now() };
      await H.store.set('golden', H.key('huelladropi'), m);
    }
    if (q.tel) return send(200, { huella: m[last10(q.tel)] || null });
    return send(200, { total: Object.keys(m).length, huellas: m });
  }

  // --- Torre logística de Dropi compactada: [depto, ciudad, transportadora, entregados, devueltos, generados, días, flete] ---
  if (a === 'gdtorre') {
    let t = await H.store.get('golden', 'torre', null);
    if (post) {
      if (sens()) return;
      const filas = (Array.isArray(body.filas) ? body.filas : []).slice(0, 12000).map((f) => (Array.isArray(f) ? [clip(f[0], 40), clip(f[1], 60), clip(f[2], 30), Math.round(+f[3]) || 0, Math.round(+f[4]) || 0, Math.round(+f[5]) || 0, +f[6] || 0, +f[7] || 0] : null)).filter((f) => f && f[0] && f[2]);
      if (!filas.length) return send(400, { error: 'Sin filas válidas. Formato: [departamento, ciudad, transportadora, entregados, devueltos, generados, días, flete]' });
      t = { generado: clip(body.generado || new Date().toISOString().slice(0, 10), 25), filas };
      await H.store.set('golden', 'torre', t);
    }
    return send(200, { guardada: !!t, filas: t ? t.filas.length : 0, generado: t ? t.generado : null, demo: !t && H.DEMO() });
  }

  // --- anuncio de origen de un pedido de Chatea, puesto a mano o por Claude ---
  if (a === 'gdatrib') {
    const m = await H.store.get('golden', H.key('atrib'), {});
    if (post) { const id = clip(body.id, 30); if (!id) return send(400, { error: 'Falta el pedido' }); if (body.anuncio) m[id] = clip(body.anuncio, 120); else delete m[id]; await H.store.set('golden', H.key('atrib'), m); }
    return send(200, { atribuciones: m });
  }

  // --- consumo de WhatsApp: cuánto se envió desde el panel, por día y tipo; quién ya recibió hoy ---
  if (a === 'gdconsumo') {
    const log = await H.store.get('golden', H.key('envios'), []);
    const hoy = new Date(Date.now() - 6 * 36e5).toISOString().slice(0, 10), hace30 = new Date(Date.now() - 6 * 36e5 - 30 * 864e5).toISOString().slice(0, 10);
    const dia = (x) => new Date(x.ts - 6 * 36e5).toISOString().slice(0, 10);
    const por = {}; for (const x of log) { const d = dia(x); if (d < hace30) continue; const o = (por[d] ||= { fecha: d, plantillas: 0, mensajes: 0, archivos: 0, fallidos: 0 }); if (!x.ok) o.fallidos++; else if (x.tipo === 'plantilla') o.plantillas++; else if (x.tipo === 'archivo') o.archivos++; else o.mensajes++; }
    return send(200, { hoy: [...new Set(log.filter((x) => x.ok && dia(x) === hoy).map((x) => x.tel))], dias: Object.values(por).sort((u, v) => u.fecha.localeCompare(v.fecha)), totales: { plantillas: log.filter((x) => x.ok && x.tipo === 'plantilla').length, mensajes: log.filter((x) => x.ok && x.tipo === 'texto').length, archivos: log.filter((x) => x.ok && x.tipo === 'archivo').length, fallidos: log.filter((x) => !x.ok).length }, nota: 'Solo cuenta lo enviado desde este panel. Meta cobra por conversación: mira el detalle en tu cuenta de WhatsApp Business.' });
  }

  // --- tasa de cambio del tablero (equivalente a la TRM del documento) ---
  if (a === 'gdtrm') {
    const pen = Number(await H.store.get('settings', 'fxpen', 0.2)) || 0.2;
    return send(200, { pen_por_mxn: pen, mxn_por_pen: r1(1 / pen * 100) / 100, nota: 'Tasa que fijas en el tablero (soles por 1 peso mexicano). Convierte el gasto de Meta a pesos.' });
  }

  // --- archivos para los envíos: Supabase (bucket público) o, sin él, una copia pública corta en la base ---
  if (a === 'gdsubir') {
    if (!post) return send(405, { error: 'Usa POST' });
    const r = await X.subir(body, H); return send(r.code, r.body);
  }
  return false;
}

// ============================================================ full (con pedidos)
async function full(a, q, body, req, res, H, G) {
  const send = (c, o) => H.json(res, c, o), post = req.method === 'POST';
  const { todos, crudos, per, ctx, ACT, actorDe, cuenta, pautaDias, pOf, huellaD, pagos, atrib } = G;

  // ------------------------------------------------------------ CLIENTES
  if (a === 'gdclientes') {
    const term = nrm(q.q), filtro = q.f || '';
    const mapa = {}, hoy = await H.store.get('golden', H.key('envios'), []);
    const enPer = (o) => { const f = day(o.created_at); return f >= per.desde && f <= per.hasta; };
    for (const o of todos) {
      const p = pOf(o); if (!p.tel) continue; const k = p.tel.slice(-10);
      const x = (mapa[k] ||= { tel: p.tel, cliente: p.cliente, ciudad: p.ciudad, depto: p.depto, pedidos: 0, entregados: 0, devoluciones: 0, cancelados: 0, enCamino: 0, adelantado: 0, valor: 0, ultimo: '', todos: new Set(), enPeriodo: false, manual: false, ult: null });
      x.pedidos++; x.todos.add(p.prod); if (enPer(o)) x.enPeriodo = true;
      if (/SIN/i.test(String(o.rate_type || '')) && p.grupo !== 'cancelado') x.adelantado++;
      if (p.fecha >= x.ultimo) { x.ultimo = p.fecha; x.ciudad = p.ciudad; x.depto = p.depto; x.cliente = p.cliente || x.cliente; x.ult = { id: p.id, prod: p.prod, total: p.total, transp: p.transp, guia: p.guia, ciudad: p.ciudad, depto: p.depto, fecha: p.fecha, dir: p.dir, estado: p.estado }; }
      if (p.grupo === 'entregado') { x.entregados++; x.valor += p.total; } else if (p.grupo === 'devolucion') x.devoluciones++; else if (p.grupo === 'cancelado') x.cancelados++; else x.enCamino++;
    }
    const manuales = await H.store.get('golden', H.key('clientes'), []);
    for (const m of manuales) {
      if (!m.tel) continue; const k = last10(m.tel);
      const x = (mapa[k] ||= { tel: m.tel, cliente: '', ciudad: m.ciudad, depto: m.depto, pedidos: 0, entregados: 0, devoluciones: 0, cancelados: 0, enCamino: 0, adelantado: 0, valor: 0, ultimo: '', todos: new Set(), enPeriodo: true, manual: false, ult: null });
      x.manual = true; x.nota = m.nota; x.pantallazo = m.pantallazo || ''; x.interes = m.producto || ''; x.cliente = x.cliente || [m.nombre, m.apellido].filter(Boolean).join(' '); if (!x.ult) x.ult = { id: '', prod: m.producto || '', total: 0, transp: '', guia: '', ciudad: m.ciudad, depto: m.depto, fecha: '', dir: m.dir, estado: '' }; x.enPeriodo = true;
    }
    const hs = await H.store.get('golden', H.key('huellas'), {});
    const yaHoy = new Set(hoy.filter((e) => e.ok && new Date(e.ts - 6 * 36e5).toISOString().slice(0, 10) === new Date(Date.now() - 6 * 36e5).toISOString().slice(0, 10)).map((e) => last10(e.tel)));
    let all = Object.entries(mapa).filter(([, x]) => x.enPeriodo).map(([k, x]) => {
      const rojo = x.devoluciones > x.entregados && x.devoluciones > 0;
      const riesgoAuto = x.devoluciones + x.cancelados >= 2 || (x.pedidos >= 2 && x.devoluciones >= x.entregados && x.devoluciones > 0) ? 'alto' : x.devoluciones + x.cancelados === 1 ? 'medio' : 'bajo';
      const man = hs[k], hd = huellaD[k] || null;
      return { ...x, productos: [...x.todos].slice(0, 6), todos: undefined, productosAll: [...x.todos], riesgo: man ? man.riesgo : riesgoAuto, borde: rojo ? 'rojo' : '', huellaManual: man || null, huellaDropi: hd ? { total: hd.total, entregados: hd.entregados, devueltos: hd.devueltos, leida: hd.leida } : null, recompra: x.entregados >= 2, yaRecibioHoy: yaHoy.has(k) };
    });
    // filtros que alimentan los contadores
    if (term) all = all.filter((x) => nrm([x.cliente, x.tel, x.ciudad, x.depto].join(' ')).includes(term));
    const dq = q.depto ? geo(q.depto) : '', cq = q.ciudad ? geo(q.ciudad) : '';
    if (dq) all = all.filter((x) => geo(x.depto) === dq);
    if (cq) all = all.filter((x) => geo(x.ciudad) === cq);
    if (q.producto) all = all.filter((x) => x.productosAll.includes(q.producto));
    const contadores = { clientes: all.length, recompra: all.filter((x) => x.pedidos >= 2).length, conDevolucion: all.filter((x) => x.devoluciones > 0).length, adelantado: all.filter((x) => x.adelantado > 0).length };
    const f = { riesgo: (x) => x.riesgo === 'alto', recompra: (x) => x.recompra, nuevos: (x) => x.pedidos === 1, camino: (x) => x.enCamino > 0, devolvio: (x) => x.devoluciones > 0, manual: (x) => x.manual, adelantado: (x) => x.adelantado > 0 }[filtro];
    let items = f ? all.filter(f) : all;
    const ord = { pedidos: (u, v) => v.pedidos - u.pedidos, valor: (u, v) => v.valor - u.valor, devoluciones: (u, v) => v.devoluciones - u.devoluciones, nombre: (u, v) => String(u.cliente).localeCompare(String(v.cliente)), reciente: (u, v) => v.ultimo.localeCompare(u.ultimo) || v.pedidos - u.pedidos }[q.orden] || ((u, v) => v.ultimo.localeCompare(u.ultimo) || v.pedidos - u.pedidos);
    items = items.slice().sort(ord);
    const base = Object.values(mapa);
    const deptos = [...new Set(base.map((x) => x.depto).filter(Boolean))].sort();
    const ciudades = [...new Set(base.filter((x) => !dq || geo(x.depto) === dq).map((x) => x.ciudad).filter(Boolean))].sort();
    const productos = [...new Set(base.flatMap((x) => [...x.todos]))].sort();
    return send(200, { total: items.length, contadores, deptos, ciudades, productos, filtroTexto: [q.depto, q.ciudad, q.producto].filter(Boolean).join(' · '), porLeer: manuales.filter((m) => m.porLeer).length, items: items.slice(0, q.todos === '1' ? 2000 : 300) });
  }

  // ------------------------------------------------------------ EFECTIVIDAD
  if (a === 'gdefectividad') {
    const modo = q.modo === 'todo' ? 'todo' : 'mi';
    const min = Math.max(1, Math.min(200, parseInt(q.min, 10) || 3));
    const DIM = { producto: (p) => p.prod, departamento: (p) => p.depto || 'Sin dato', ciudad: (p) => p.ciudad || 'Sin dato', transportadora: (p) => p.transp };
    const dimOk = (x) => (DIM[x] ? x : '');
    const base = crudos.filter((o) => pOf(o).grupo !== 'cancelado');
    const opts = (fn) => [...new Set(base.map((o) => fn(pOf(o))).filter(Boolean))].sort();
    const fdq = q.fdepto ? geo(q.fdepto) : '';
    const filtros = { productos: opts(DIM.producto), deptos: opts(DIM.departamento), ciudades: [...new Set(base.filter((o) => !fdq || geo(pOf(o).depto) === fdq).map((o) => pOf(o).ciudad).filter(Boolean))].sort(), transportadoras: opts(DIM.transportadora) };
    const pasa = (p) => (!q.fprod || p.prod === q.fprod) && (!fdq || geo(p.depto) === fdq) && (!q.fciudad || geo(p.ciudad) === geo(q.fciudad)) && (!q.ftransp || p.transp === q.ftransp);
    const sel = base.filter((o) => pasa(pOf(o)));
    const mk = () => ({ total: 0, e: 0, d: 0, flete: 0, fleteN: 0, util: 0, dias: 0, diasN: 0 });
    const acc = (x, p, o) => { x.total++; if (p.grupo === 'entregado') x.e++; else if (p.grupo === 'devolucion') x.d++; x.flete += p.flete; x.fleteN++; x.util += p.utilidad; if (p.grupo === 'entregado') { const t0 = Date.parse(o.created_at), t1 = Date.parse(o.updated_at); if (t0 && t1 && t1 > t0) { x.dias += (t1 - t0) / 864e5; x.diasN++; } } };
    const fin = (x) => { const c = x.e + x.d, ef = c ? (x.e / c) * 100 : null, fp = x.fleteN ? x.flete / x.fleteN : 0; return { total: x.total, cerrados: c, entregados: x.e, devueltos: x.d, efectividad: ef == null ? null : r1(ef), fleteProm: r0(fp), fletePorEntrega: ef ? r0(fp / (ef / 100)) : null, dias: x.diasN ? r1(x.dias / x.diasN) : null, utilidad: r0(x.util) }; };
    const kpi = (() => { const x = mk(); for (const o of sel) acc(x, pOf(o), o); return fin(x); })();
    if (modo === 'mi') {
      const g1 = dimOk(q.g1) || 'producto', g2 = dimOk(q.g2) && dimOk(q.g2) !== g1 ? dimOk(q.g2) : '';
      const m = new Map();
      for (const o of sel) { const p = pOf(o), k1 = DIM[g1](p), k2 = g2 ? DIM[g2](p) : ''; const k = k1 + '\u0001' + k2; let x = m.get(k); if (!x) { x = { ...mk(), k1, k2 }; m.set(k, x); } acc(x, p, o); }
      let items = [...m.values()].map((x) => ({ k1: x.k1, k2: x.k2, ...fin(x) })).filter((x) => x.cerrados >= min);
      const ord = { volumen: (u, v) => v.total - u.total, flete: (u, v) => (v.fleteProm || 0) - (u.fleteProm || 0), fpe: (u, v) => (u.fletePorEntrega == null) - (v.fletePorEntrega == null) || (u.fletePorEntrega || 0) - (v.fletePorEntrega || 0), efectividad: (u, v) => (v.efectividad || 0) - (u.efectividad || 0) || v.cerrados - u.cerrados }[q.orden] || ((u, v) => (v.efectividad || 0) - (u.efectividad || 0) || v.cerrados - u.cerrados);
      items.sort(ord);
      return send(200, { modo, periodo: per, g1, g2, min, orden: q.orden || 'efectividad', filtros, kpis: { ...kpi, enCamino: sel.filter((o) => ['proceso', 'novedad'].includes(pOf(o).grupo)).length, diasPromedio: kpi.dias }, items: items.slice(0, 120), nota: 'Mi operación: solo tus pedidos. Efectividad = entregados ÷ (entregados + devueltos); lo que va en camino no cuenta y las canceladas se excluyen. «Flete por entrega lograda» = flete promedio ÷ efectividad: lo que pagas por cada pedido que sí llega.' });
    }
    // ---------- Todo Dropi: la Torre ----------
    let tr = await H.store.get('golden', 'torre', null), demoT = false;
    if (!tr && H.DEMO()) { tr = torreDemo(); demoT = true; }
    const mias = (fn) => { const mp = new Map(); for (const o of base) { const p = pOf(o); if (p.grupo !== 'entregado' && p.grupo !== 'devolucion') continue; const k = fn(p); const x = mp.get(k) || { e: 0, d: 0 }; if (p.grupo === 'entregado') x.e++; else x.d++; mp.set(k, x); } return mp; };
    const miaDep = mias((p) => geo(p.depto)), miaCiu = mias((p) => geo(p.depto) + '|' + geo(p.ciudad)), miaTr = mias((p) => geo(p.depto) + '|' + geo(p.ciudad) + '|' + nrm(p.transp)), miaDepTr = mias((p) => geo(p.depto) + '|' + nrm(p.transp));
    const mi = (x) => (x && x.e + x.d ? { cerrados: x.e + x.d, efectividad: r1((x.e / (x.e + x.d)) * 100) } : null);
    if (tr && tr.filas && tr.filas.length) {
      const dep = new Map(), ciu = new Map();
      const sumar = (mp, key, nom, f, extra) => { let x = mp.get(key); if (!x) { x = { nombre: nom, ...extra, e: 0, d: 0, g: 0, fl: 0, car: new Map() }; mp.set(key, x); } x.e += f[3]; x.d += f[4]; x.g += f[5]; x.fl += f[7] * f[5]; const ck = nrm(f[2]); const c = x.car.get(ck) || { transp: f[2], e: 0, d: 0, g: 0, fl: 0, dias: 0 }; c.e += f[3]; c.d += f[4]; c.g += f[5]; c.fl += f[7] * f[5]; c.dias += f[6] * f[5]; x.car.set(ck, c); };
      for (const f of tr.filas) { sumar(dep, geo(f[0]), f[0], f, {}); sumar(ciu, geo(f[0]) + '|' + geo(f[1]), f[1], f, { depto: f[0] }); }
      const rank = (mp, tipo) => [...mp.entries()].map(([k, x]) => {
        const c = x.e + x.d, car = [...x.car.values()].map((y) => ({ transp: y.transp, cerrados: y.e + y.d, efectividad: y.e + y.d ? r1((y.e / (y.e + y.d)) * 100) : null, generados: y.g, flete: y.g ? r0(y.fl / y.g) : 0, dias: y.g ? r1(y.dias / y.g) : null }));
        const mejor = car.filter((y) => y.cerrados >= Math.max(1, Math.floor(min / 2))).sort((u, v) => v.efectividad - u.efectividad || v.cerrados - u.cerrados)[0] || null;
        return { clave: k, nombre: x.nombre, depto: x.depto || '', cerrados: c, generados: x.g, efectividad: c ? r1((x.e / c) * 100) : null, flete: x.g ? r0(x.fl / x.g) : 0, mejor, mia: mi((tipo === 'dep' ? miaDep : miaCiu).get(k)), transportadoras: car };
      }).filter((x) => x.cerrados >= min);
      let deptos = rank(dep, 'dep').sort((u, v) => v.efectividad - u.efectividad || v.cerrados - u.cerrados);
      let ciudades = rank(ciu, 'ciu').sort((u, v) => v.efectividad - u.efectividad || v.cerrados - u.cerrados);
      if (fdq) ciudades = ciudades.filter((x) => geo(x.depto) === fdq);
      // transportadoras del lugar elegido con MI efectividad al lado
      let lugar = null;
      if (fdq) {
        const key = q.fciudad ? fdq + '|' + geo(q.fciudad) : fdq, nodo = (q.fciudad ? ciu : dep).get(key);
        if (nodo) lugar = { nombre: (q.fciudad ? q.fciudad + ', ' : '') + q.fdepto, transportadoras: [...nodo.car.values()].map((y) => ({ transp: y.transp, cerrados: y.e + y.d, efectividad: y.e + y.d ? r1((y.e / (y.e + y.d)) * 100) : null, flete: y.g ? r0(y.fl / y.g) : 0, dias: y.g ? r1(y.dias / y.g) : null, mia: mi((q.fciudad ? miaTr : miaDepTr).get(key + '|' + nrm(y.transp))) })).sort((u, v) => (v.efectividad || 0) - (u.efectividad || 0)) };
      }
      return send(200, { modo, fuente: 'torre', generado: tr.generado, demo: demoT, min, filtros, deptos: deptos.slice(0, 40), ciudades: ciudades.slice(0, 60), lugar, nota: 'Torre logística de TODO Dropi, compactada por municipio y transportadora. No separa por producto ni por nicho y no es una cotización viva: es lo que pasó en los últimos meses y hay que refrescarla cada tanto.' + (demoT ? ' (Datos de ejemplo de la demostración.)' : '') });
    }
    // sin Torre guardada: la cobertura solo trae días de entrega, no entregados ni devueltos
    let cr = null; try { cr = cob.handle({ a: 'cobrank', bodega: q.bodega || 'VALLE MÉXICO' }); } catch (e) { /* sin cobertura */ }
    const deptos = ((cr && cr.estados) || []).map((s) => { const mejor = (s.transportadoras || []).slice().sort((u, v) => u.promedioDias - v.promedioDias)[0]; return { nombre: s.estado, dias: s.promedioDias, pct7: s.pct7dias, asentamientos: s.asentamientos, mejor: mejor ? { transp: mejor.k, dias: mejor.promedioDias } : null, mia: mi(miaDep.get(geo(s.estado))) }; }).filter((x) => !fdq || geo(x.nombre) === fdq);
    return send(200, { modo, fuente: 'cobertura', sinTorre: true, min, filtros, deptos, ciudades: [], lugar: null, nota: 'Aún no hay Torre guardada. Lo que ves es la cobertura de transportadoras (días de entrega por estado y la que llega más rápido), NO efectividad. Para ver efectividad de todo Dropi dile a Claude en el chat: «lee la Torre logística de Dropi y guárdala en el panel Golden» (usa la acción gdtorre). No separa por producto y no es una cotización viva.' });
  }

  // ------------------------------------------------------------ FINANZAS
  if (a === 'gdfinanzas') {
    const ads = await pautaDias(H, per);
    const total = cuenta(crudos, ctx, ads.gastoMx || 0);
    // los siete números del embudo de pedidos
    const noAnul = crudos.filter((o) => !pOf(o).anulado);
    const sinConf = noAnul.filter((o) => /PENDIENTE CONFIRMACION|SIN CONFIRMAR|POR CONFIRMAR/.test(H.norm(o.status))).length;
    const canc = noAnul.filter((o) => pOf(o).grupo === 'cancelado').length;
    const rech = noAnul.filter((o) => pOf(o).grupo === 'devolucion' && /RECHAZ/.test(H.norm(o.status))).length;
    const devu = noAnul.filter((o) => pOf(o).grupo === 'devolucion').length - rech;
    const entr = noAnul.filter((o) => pOf(o).grupo === 'entregado').length;
    const embudo = { entraron: noAnul.length, confirmadas: noAnul.length - canc - sinConf, sinConfirmar: sinConf, canceladas: canc, devueltas: devu, rechazadas: rech, entregadas: entr };
    const decididos = embudo.confirmadas + canc, cerrados = entr + devu + rech;
    const pct = { confirmacion: decididos ? r1((embudo.confirmadas / decididos) * 100) : null, cancelacion: decididos ? r1((canc / decididos) * 100) : null, devolucion: cerrados ? r1(((devu + rech) / cerrados) * 100) : null };
    // pauta repartida al canal que de verdad vendió: compras del pixel = formulario web; conversaciones = Chatea
    const niv = await meta.handle({ a: 'metaniveles', nivel: 'campaign', desde: per.desde, hasta: per.hasta, p: 'last_30d' }).catch(() => null);
    const filasC = niv && !niv.error ? niv.filas || [] : [];
    let gw = 0, gc = 0, gs = 0;
    for (const f of filasC) { const g = ads.aMx ? ads.aMx(f.gasto || 0) : 0, cp = f.compras || 0, cv = f.conversaciones || 0; if (cp + cv > 0) { gw += g * cp / (cp + cv); gc += g * cv / (cp + cv); } else gs += g; }
    const suma = gw + gc + gs, T = ads.gastoMx || 0;
    const adsCanal = suma > 0 ? { web: T * gw / suma, chatea: T * gc / suma, sin: T * gs / suma } : { web: 0, chatea: 0, sin: T };
    const CAN = { web: ['web'], chatea: ['chatea'], manual: ['claude', 'humano'] };
    const NOM = { web: ['Shopify (formulario web)', '#2563eb'], chatea: ['Chatea PRO (bot)', '#9333ea'], manual: ['Manual (equipo y Claude)', '#059669'] };
    const filas = Object.keys(CAN).map((k) => { const lst = crudos.filter((o) => CAN[k].includes(actorDe(o, ctx))); const c = cuenta(lst, ctx, adsCanal[k] || 0); return { k, nombre: NOM[k][0], color: NOM[k][1], pedidos: c.pedidos, ventas: c.ventas, entregados: c.entregados, efectividad: c.efectividad, ganancia: c.totalSiLlega, ads: c.ads, devoluciones: c.devoluciones, gestion: c.gestionPagada + c.gestionSiLlega, utilidad: c.utilEstimada }; });
    const sinCanal = r0(adsCanal.sin);
    if (sinCanal) filas.push({ k: 'sin', nombre: 'Pauta sin ventas atribuidas', color: '#94a3a0', pedidos: 0, ventas: 0, entregados: 0, efectividad: null, ganancia: 0, ads: sinCanal, devoluciones: 0, gestion: 0, utilidad: -sinCanal });
    const dif = total.utilEstimada - filas.reduce((s, f) => s + f.utilidad, 0); if (dif && filas.length) { const m = filas.slice().sort((u, v) => v.pedidos - u.pedidos)[0]; m.utilidad += dif; if (m.k !== 'sin' && Math.abs(dif) <= 3) m.ads -= dif; }
    const totalFila = { nombre: 'Total (coincide con la utilidad estimada del resumen)', pedidos: total.pedidos, ventas: total.ventas, entregados: total.entregados, efectividad: total.efectividad, ganancia: total.totalSiLlega, ads: total.ads, devoluciones: total.devoluciones, gestion: total.gestionPagada + total.gestionSiLlega, utilidad: total.utilEstimada };
    // ventas de Chatea atribuidas a un anuncio de landing
    const adsMeta = await meta.handle({ a: 'metaniveles', nivel: 'ad', desde: per.desde, hasta: per.hasta, p: 'last_30d' }).catch(() => null);
    const gastoAd = {}; for (const f of (adsMeta && !adsMeta.error ? adsMeta.filas || [] : [])) gastoAd[nrm(f.nombre)] = ads.aMx ? r0(ads.aMx(f.gasto || 0)) : null;
    const ch = crudos.filter((o) => actorDe(o, ctx) === 'chatea' && pOf(o).grupo !== 'cancelado'), por = {}, organico = { pedidos: 0, entregados: 0, devueltos: 0, ventas: 0 };
    for (const o of ch) { const p = pOf(o), an = atrib(o); if (!an) { organico.pedidos++; organico.ventas += p.total; if (p.grupo === 'entregado') organico.entregados++; else if (p.grupo === 'devolucion') organico.devueltos++; continue; } const x = (por[an] ||= { anuncio: an, pedidos: 0, entregas: 0, devoluciones: 0, ventas: 0, fletePerdido: 0, gasto: gastoAd[nrm(an)] ?? null }); x.pedidos++; x.ventas += p.total; if (p.grupo === 'entregado') x.entregas++; else if (p.grupo === 'devolucion') { x.devoluciones++; x.fletePerdido += p.fleteDev; } }
    const anuncios = Object.values(por).map((x) => ({ ...x, ventas: r0(x.ventas), fletePerdido: r0(x.fletePerdido), efectividad: x.entregas + x.devoluciones ? r1((x.entregas / (x.entregas + x.devoluciones)) * 100) : null })).sort((u, v) => v.pedidos - u.pedidos);
    organico.ventas = r0(organico.ventas);
    const real = r0(total.ganEntregada - total.devoluciones - total.ads - total.gestionPagada);
    return send(200, {
      periodo: per, embudo, pct,
      cifras: [
        { k: 'ventas', t: 'Ventas del período', v: total.ventas, n: 'Sin canceladas' },
        { k: 'recibido', t: 'Ganancia recibida', v: total.recibido, n: total.entregados + ' entregadas' },
        { k: 'falta', t: 'Falta por recibir', v: total.faltaRecibir, n: total.enCamino + ' en camino' },
        { k: 'ads', t: 'Ads', v: total.ads, n: ads.ok ? 'Meta' + (ads.instantanea ? ' (copia del ' + ads.instantanea + ')' : '') : 'Meta sin conexión' },
        { k: 'dev', t: 'Devoluciones', v: total.devoluciones, n: total.devueltos + ' devueltas' },
        { k: 'est', t: 'Utilidad estimada', v: total.utilEstimada, n: 'Si llega todo lo que va en camino' },
        { k: 'cons', t: 'Utilidad conservadora', v: total.utilConservadora, n: 'Lo en camino solo cuenta con tu efectividad real' },
      ],
      cuenta: total, origen: filas, totalFila, anuncios, organico,
      conservadora: { realizada: r0(total.ganEntregada), devoluciones: total.devoluciones, neto: real, devEstimadas: total.devEstimadas, nota: (total.devEstimadas ? total.devEstimadas + ' devolución(es) aún no traen su costo real: se calculan con el flete de entrega. ' : '') + 'En contra entrega la entrega ocurre días después del gasto: en un rango corto el neto casi siempre sale en rojo aunque la campaña esté sana. Mira el mes.' },
      ads: { ok: ads.ok, error: ads.error || null, moneda: ads.moneda }, gestionUnidad: ctx.gestion,
    });
  }

  // ------------------------------------------------------------ PAUTA
  if (a === 'gdpauta') {
    const ads = await pautaDias(H, per);
    const lvl = ['campaign', 'adset', 'ad'].includes(q.nivel) ? q.nivel : 'campaign';
    const [niv, nivC, cu] = await Promise.all([
      meta.handle({ a: 'metaniveles', nivel: lvl, desde: per.desde, hasta: per.hasta, p: 'last_30d' }).catch(() => null),
      lvl === 'campaign' ? null : meta.handle({ a: 'metaniveles', nivel: 'campaign', desde: per.desde, hasta: per.hasta, p: 'last_30d' }).catch(() => null),
      meta.handle({ a: 'metacuenta' }).catch(() => null),
    ]);
    const aMx = (v) => (ads.aMx ? ads.aMx(v || 0) : 0);
    const filas = (niv && !niv.error ? niv.filas || [] : []).map((f) => {
      const g = aMx(f.gasto), cp = f.compras || 0, cv = f.conversaciones || 0, den = cp + cv;
      return { id: f.id, nombre: f.nombre, estado: f.estado, campana: f.campana || '', gasto: f.gasto, gastoMx: r0(g), clicsEnlace: f.clicsEnlace || 0, compras: cp, conversaciones: cv, costoConversacion: f.costoConversacion || 0, cpaMx: cp ? r0(g / cp) : null, ticketMx: cp ? r0(aMx(f.valorCompras) / cp) : null, roas: f.roas || (f.gasto ? r1(((f.valorCompras || 0) / f.gasto) * 100) / 100 : 0), valorMx: r0(aMx(f.valorCompras)), landingMx: den ? r0(g * cp / den) : 0, whatsappMx: den ? r0(g * cv / den) : 0, sinCanalMx: den ? 0 : r0(g), presupuestoDia: f.presupuestoDia };
    });
    const camp = lvl === 'campaign' ? filas : (nivC && !nivC.error ? nivC.filas || [] : []);
    const gastoMx = ads.gastoMx || 0, sum = (k) => camp.reduce((s, f) => s + (Number(f[k]) || 0), 0);
    const compras = lvl === 'campaign' ? sum('compras') : camp.reduce((s, f) => s + (f.compras || 0), 0), valor = lvl === 'campaign' ? filas.reduce((s, f) => s + f.valorMx, 0) : r0(aMx(camp.reduce((s, f) => s + (f.valorCompras || 0), 0)));
    const validas = crudos.filter((o) => pOf(o).grupo !== 'cancelado'), ventasReal = validas.reduce((s, o) => s + pOf(o).total, 0);
    const t = (ads.dias || []).reduce((s, d) => ({ conv: s.conv + (d.conversaciones || 0), compras: s.compras + (d.compras || 0) }), { conv: 0, compras: 0 });
    const cnt = (k) => validas.filter((o) => actorDe(o, ctx) === k).length;
    const presupuesto = camp.filter((f) => /ACTIVE/.test(String(f.estado)) && !/PAUSED/.test(String(f.estado))).reduce((s, f) => s + (Number(f.presupuestoDia) || 0), 0);
    return send(200, {
      ok: ads.ok, error: ads.error || (niv && niv.error) || null, periodo: per, instantanea: ads.instantanea, rangoFijo: ads.fixed, moneda: ads.moneda, nivel: lvl,
      cuentas: cu && !cu.error ? [{ nombre: cu.nombre, id: cu.id, moneda: cu.moneda, estado: cu.estado, presupuestoDiarioMx: r0(aMx(presupuesto)), gastadoMx: r0(gastoMx), saldoMx: r0(aMx(cu.saldo || 0)) }] : [],
      cifras: { gastoMx: r0(gastoMx), compras, cpaMx: compras ? r0(gastoMx / compras) : null, roas: gastoMx ? r1((valor / gastoMx) * 100) / 100 : null, ticketMx: validas.length ? r0(ventasReal / validas.length) : null, ordenes: validas.length },
      filas, dias: (ads.dias || []).map((d) => ({ fecha: d.fecha, gastoMx: r0(d.gastoMx), conversaciones: d.conversaciones || 0, compras: d.compras || 0 })),
      cierre: { landing: t.compras, whatsapp: t.conv, pedidosWeb: cnt('web'), pedidosChatea: cnt('chatea'), otros: validas.length - cnt('web') - cnt('chatea'), landingMx: filas.reduce((s, f) => s + f.landingMx, 0), whatsappMx: filas.reduce((s, f) => s + f.whatsappMx, 0) },
      nota: 'El CPA solo cuenta lo atribuido a anuncios; no se infla con las ventas orgánicas. El ticket promedio es la venta real dividida por las órdenes reales de Dropi. El gasto se convierte a pesos con la tasa del tablero.',
    });
  }

  // ------------------------------------------------------------ TRAZABILIDAD
  if (a === 'gdtraza') { // lista ancha con buscador y filtro de estado (todos los pedidos cargados)
    const term = nrm(q.q), est = q.estado || '';
    const base = todos.map((o) => { const p = pOf(o); return { id: o.id, fecha: p.fecha, cliente: p.cliente, tel: p.tel, guia: p.guia, estado: p.estado, grupo: p.grupo, transp: p.transp, total: p.total, prod: p.prod, ciudad: p.ciudad, shop: o.shop_order_number || '' }; }).sort((u, v) => v.fecha.localeCompare(u.fecha) || String(v.id).localeCompare(String(u.id)));
    const estados = {}; for (const x of base) estados[x.estado] = (estados[x.estado] || 0) + 1;
    let items = base.filter((x) => (!est || x.estado === est) && (!term || nrm([x.cliente, x.tel, x.guia, x.id, x.shop].join(' ')).includes(term)));
    // guía y PDF de cada pedido a la tabla propia (dropi_guia) cada vez que se lee Dropi
    const gm = await H.store.get('golden', H.key('guias'), {}); let cambio = 0;
    for (const o of todos) { const p = pOf(o); if (!p.guia) continue; const pdf = pdfDe(o), k = String(o.id), g = gm[k]; if (!g || g.guia !== p.guia || (pdf && g.pdf !== pdf)) { gm[k] = { guia: p.guia, pdf, transp: p.transp, tel: last10(p.tel), ts: Date.now() }; cambio++; } }
    if (cambio) { const ks = Object.keys(gm); if (ks.length > 8000) for (const k of ks.sort((u, v) => gm[u].ts - gm[v].ts).slice(0, ks.length - 8000)) delete gm[k]; await H.store.set('golden', H.key('guias'), gm); }
    const off = Math.max(0, parseInt(q.off, 10) || 0);
    return send(200, { total: items.length, estados: Object.entries(estados).sort((u, v) => v[1] - u[1]).map(([k, n]) => ({ estado: k, n })), items: items.slice(off, off + 80), guardadas: Object.keys(gm).length, sembradas: cambio });
  }
  if (a === 'gdpedido') { // detalle de un pedido: guía, PDF, rastreo, recorrido, historial, bodega, dinero y su cliente
    const id = String(q.id || '');
    const o0 = todos.find((x) => String(x.id) === id); if (!o0) return send(404, { error: 'Pedido no encontrado' });
    let o = o0, detalle = false;
    if (!(H.DEMO() && !process.env[H.S().tokenVar])) { try { const j = await H.detalle(id); const d = j && (j.objects || j.data || j); if (d && typeof d === 'object' && !Array.isArray(d)) { o = { ...o0, ...d }; detalle = true; } } catch (e) { if (e.code === 429) return send(429, { error: e.message, espera: e.espera }); } }
    const p = pOf(o0), t = String(p.transp || '').toLowerCase();
    const RASTREO = { coordinadora: 'https://coordinadora.com/rastreo/rastreo-de-guia/?guia=', coordi: 'https://coordinadora.com/rastreo/rastreo-de-guia/?guia=', envia: 'https://www.envia.com/es-MX/tracking?label=', estafeta: 'https://rastreositecnoapps.estafeta.com/Tracking/searchByGet?wayBill=', dhl: 'https://www.dhl.com/mx-es/home/tracking.html?tracking-id=', fedex: 'https://www.fedex.com/fedextrack/?trknbr=', redpack: 'https://www.redpack.com.mx/es/rastreo/?guias=', paquetexpress: 'https://www.paquetexpress.com.mx/rastreo?guia=', '99minutos': 'https://tracking.99minutos.com/search/', veloces: '', tiui: '', quality: '', afimex: '', ampm: '' };
    const kk = Object.keys(RASTREO).find((k) => t.includes(k));
    const mv = (k) => (Array.isArray(o[k]) ? o[k] : []);
    const recorrido = Object.keys(o).filter((k) => /_movements$|^movements$/i.test(k) && Array.isArray(o[k])).flatMap((k) => o[k].map((m) => ({ fecha: String(m.created_at || m.date || m.fecha || '').slice(0, 19).replace('T', ' '), concepto: clip(m.description || m.concepto || m.status || m.novedad || m.estado || '', 200), evidencia: clip(m.evidence || m.evidencia || m.photo || m.imagen || '', 300) }))).sort((u, v) => v.fecha.localeCompare(u.fecha)).slice(0, 60);
    const hist = (mv('history').length ? mv('history') : mv('histories')).map((h) => ({ fecha: String(h.created_at || h.date || '').slice(0, 19).replace('T', ' '), estado: clip(h.status || h.estado || h.name || '', 80), notas: clip(h.notes || h.note || h.observation || h.description || '', 200), usuario: clip((h.user && (h.user.name || h.user.email && h.user.name)) || h.user_name || h.usuario || '', 60), chatCenter: !!(h.chat_center || h.from_chat_center || h.origin === 'chat_center') })).sort((u, v) => v.fecha.localeCompare(u.fecha)).slice(0, 60);
    const bod = o.warehouse || o.bodega || o.warehouse_info || {};
    const bodega = bod && typeof bod === 'object' && Object.keys(bod).length ? { nombre: clip(bod.name || bod.nombre || '', 80), ciudad: clip((bod.city && (bod.city.name || bod.city)) || bod.ciudad || '', 60), direccion: clip(bod.address || bod.direccion || '', 160), telefono: clip(bod.phone || bod.telefono || '', 30) } : null;
    const wal = (Array.isArray(o.history_wallet) ? o.history_wallet : []).map((w) => ({ fecha: String(w.created_at || w.date || '').slice(0, 19).replace('T', ' '), tipo: clip(w.type || w.tipo || w.description || '', 60), monto: Number(w.amount ?? w.monto ?? 0) || 0 })).slice(0, 30);
    const gananciaDetalle = Number(o.dropshipper_amount_to_win);
    const rec = Number(o.rate_type && /SIN/i.test(o.rate_type) ? 0 : (o.total_order || 0));
    const dinero = { total: p.total, flete: p.flete, costo: p.costo, ganancia: Number.isFinite(gananciaDetalle) ? gananciaDetalle : p.utilidad, gananciaOrigen: Number.isFinite(gananciaDetalle) ? 'Dropi (dropshipper_amount_to_win)' : 'calculada (total − costo − flete)', recaudo: /SIN/i.test(String(o.rate_type || '')) ? 'Pagado por adelantado' : 'Contra entrega', recaudoMonto: /SIN/i.test(String(o.rate_type || '')) ? 0 : (rec || p.total), factura: clip(o.invoice || o.factura || o.invoice_number || '', 40), cartera: wal, carteraNeto: wal.reduce((s, w) => s + w.monto, 0) };
    const pg = pagos(o);
    const pago = pg ? { ...pg, porcentaje: pg.total ? r0((pg.recibido / pg.total) * 100) : null, descontadoDropi: r0(p.total - dinero.ganancia) } : null;
    // historial del comprador por su teléfono, con la guía de cada pedido
    const tel = p.tel.slice(-10), gm = await H.store.get('golden', H.key('guias'), {});
    const mias = todos.filter((x) => pOf(x).tel.slice(-10) === tel).map((x) => { const q2 = pOf(x), g = gm[String(x.id)] || {}; const kk2 = Object.keys(RASTREO).find((k) => String(q2.transp).toLowerCase().includes(k)); return { id: x.id, fecha: q2.fecha, estado: q2.estado, grupo: q2.grupo, prod: q2.prod, total: q2.total, transp: q2.transp, guia: q2.guia, pdf: pdfDe(x) || g.pdf || '', rastreo: kk2 && q2.guia && RASTREO[kk2] ? RASTREO[kk2] + encodeURIComponent(q2.guia) : '' }; }).sort((u, v) => v.fecha.localeCompare(u.fecha));
    const ent = mias.filter((x) => x.grupo === 'entregado').length, dev = mias.filter((x) => x.grupo === 'devolucion').length;
    return send(200, {
      pedido: p, detalleDropi: detalle, guia: p.guia, canal: actorDe(o0, ctx), rastreo: kk && p.guia && RASTREO[kk] ? RASTREO[kk] + encodeURIComponent(p.guia) : (p.guia ? 'copiar' : ''), pdf: pdfDe(o), movimientos: H.movs(o).slice(0, 40), recorrido, historial: hist, bodega, dinero, pago, ia: ctx.ia[id] || null, anulado: !!p.anulado,
      cliente: { tel: p.tel, nombre: p.cliente, pedidos: mias.length, entregados: ent, devueltos: dev, rojo: dev > ent, lista: mias.slice(0, 30), huellaDropi: huellaD[tel] || null },
      noTrae: ['Mensajero y código de trabajador: Dropi no los entrega por la API.'],
    });
  }
  return false;
}

const pdfDe = (o) => { const g = o.guia_urls3 || o.guia_pdf || o.guide_url || (Array.isArray(o.guia_urls) && o.guia_urls[0]) || ''; if (!g) return ''; return /^https?:/i.test(g) ? g : 'https://d39ru7awumhhs2.cloudfront.net/' + String(g).replace(/^\/+/, ''); };

// ---- archivos de los envíos ----
const MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr', 'video/mp4': 'mp4' };
async function subir(body, H) {
  const mime = String(body.mime || '').toLowerCase(), ext = MIME[mime];
  if (!ext) return { code: 400, body: { error: 'Formato no permitido (JPG, PNG, WEBP, PDF, MP3, OGG, M4A, AAC, AMR o MP4)' } };
  const b64 = String(body.data || ''); if (!/^[A-Za-z0-9+/=]+$/.test(b64)) return { code: 400, body: { error: 'Archivo inválido' } };
  const buf = Buffer.from(b64, 'base64'); if (!buf.length || buf.length > 4 * 1024 * 1024) return { code: 400, body: { error: 'El archivo pesa más de 4 MB' } };
  const nombre = crypto.randomBytes(10).toString('hex') + '.' + ext;
  const SB = String(process.env.SUPABASE_URL || '').replace(/\/+$/, ''), SK = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SECRET_KEY || '', BK = process.env.SUPABASE_BUCKET || 'panel-adjuntos';
  if (SB && SK) {
    const r = await fetch(SB + '/storage/v1/object/' + BK + '/' + nombre, { method: 'POST', headers: { Authorization: 'Bearer ' + SK, apikey: SK, 'Content-Type': mime, 'x-upsert': 'false' }, body: buf });
    if (!r.ok) return { code: 502, body: { error: 'Supabase no guardó el archivo (' + r.status + ')' } };
    return { code: 200, body: { url: SB + '/storage/v1/object/public/' + BK + '/' + nombre, almacen: 'supabase' } };
  }
  if (buf.length > 700 * 1024) return { code: 400, body: { error: 'Sin Supabase solo se pueden subir archivos de hasta 700 KB. Pon SUPABASE_URL y SUPABASE_SERVICE_KEY (bucket público «panel-adjuntos») para llegar a 4 MB.' } };
  await H.store.set('adj', nombre.split('.')[0], { mime, data: b64, ts: Date.now() });
  const host = process.env.VELTRIX_PUBLIC_URL || '';
  return { code: 200, body: { url: (host ? host.replace(/\/+$/, '') : '') + '/api/adj?id=' + nombre.split('.')[0], relativa: !host, almacen: 'base', aviso: host ? '' : 'Pon VELTRIX_PUBLIC_URL (la dirección pública de tu panel) para que Chatea pueda descargar el archivo.' } };
}

module.exports = { simple, full, subir, geo, telMx, last10, pdfDe, torreDemo };
