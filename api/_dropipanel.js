// Servidor del panel Dropi multi-cuenta. Cada peticion lleva ?c=N; AsyncLocalStorage
// hace que S() devuelva la cuenta activa (cache y ajustes quedan separados por cuenta).
const { AsyncLocalStorage } = require('async_hooks');
const crypto = require('crypto');
const store = require('./_store');
const mock = require('./_mock');

const als = new AsyncLocalStorage();
const DEMO = () => process.env.VELTRIX_DEMO === '1';

// Datos por pais. Para otro pais: cambiar/agregar fila aqui + CTAS + variable en Vercel.
const MX = { pais: 'México', mon: 'MXN', sym: '$', dec: 2, wa: '52', base: 'https://api.dropi.mx' };
// Para sumar otro usuario de Dropi México: sube NCTA y crea DROPI_TOKEN_<n> en Vercel.
const NCTA = 4, IDS = Array.from({ length: NCTA }, (_, i) => i + 1);
const META = Object.fromEntries(IDS.map((n) => [n, n === 1 ? { ...MX } : { ...MX, pais: 'México ' + n }]));
// Conversion de pesos (MXN) a soles (PEN): valor editable desde el tablero; este es el inicial.
const DEF_PEN = () => Number(process.env.VELTRIX_MXN_PEN) || 0.2;
const tokenVar = (n) => (n === 1 ? 'DROPI_TOKEN' : 'DROPI_TOKEN_' + n);
const mk = (n) => ({
  n, tokenVar: tokenVar(n), meta: META[n],
  base: process.env['DROPI_API_BASE_' + n] || META[n].base,
  suf: n === 1 ? '' : String(n),
  cache: { ts: 0, data: null },
});
const CTAS = Object.fromEntries(IDS.map((n) => [n, mk(n)]));
const S = () => als.getStore();

const TTL = 120000, MAX_ORDERS = 4000, PAGE = 100;
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

// ---------- Dropi ----------
async function dropi(path, opts = {}) {
  const s = S(), token = process.env[s.tokenVar];
  if (!token) throw Object.assign(new Error('Cuenta sin token (' + s.tokenVar + ')'), { code: 503 });
  const url = s.base + path;
  const call = (headers) => fetch(url, {
    method: opts.method || 'GET',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let r = await call({ 'dropi-integration-key': token }); // cabecera oficial de la API de integraciones
  if (r.status === 401 || r.status === 403) r = await call({ Authorization: 'Bearer ' + token });
  s.rl = { restante: Number(r.headers.get('x-ratelimit-remaining')), ts: Date.now() };
  if (r.status === 429) { const w = Number(r.headers.get('retry-after')) || 60; throw Object.assign(new Error('Dropi pide esperar ' + w + ' s (límite de 50 consultas por minuto por llave)'), { code: 429, status: 429, espera: w }); }
  if (!r.ok) {
    let msg = ''; try { const j = await r.json(); msg = String(j.message || j.error || j.msg || '').slice(0, 300); } catch (e) { /* sin cuerpo */ }
    throw Object.assign(new Error('Dropi respondió ' + r.status + (msg ? ': ' + msg : '')), { code: 502, status: r.status });
  }
  return r.json();
}
// Extrae la lista de una respuesta de Dropi sin importar si viene como lista, {objects:[..]}, {objects:{cities:[..]}} o un mapa {id:{..}}
const rows = (j) => {
  const KEYS = ['objects', 'data', 'orders', 'cities', 'ciudades', 'trajectories', 'trajectory', 'items', 'results', 'result'];
  const pick = (o, d) => {
    if (Array.isArray(o)) return o;
    if (!o || typeof o !== 'object' || d > 3) return null;
    for (const k of KEYS) if (k in o) { const r = pick(o[k], d + 1); if (r) return r; }
    for (const v of Object.values(o)) if (Array.isArray(v) && v.length && v[0] && typeof v[0] === 'object') return v;
    const vals = Object.values(o);
    if (vals.length && vals.every((v) => v && typeof v === 'object' && !Array.isArray(v)) && vals.some((v) => v.id != null || v.name)) return vals;
    return null;
  };
  return pick(j, 0) || [];
};

async function allOrders(fresh) {
  const s = S();
  if (!fresh && s.cache.data && Date.now() - s.cache.ts < TTL) return s.cache.data;
  let list = [];
  if (DEMO() && !process.env[s.tokenVar]) list = mock.orders(s.n);
  else {
    for (let start = 0; start < MAX_ORDERS; start += PAGE) {
      const page = rows(await dropi(`/integrations/orders/myorders?result_number=${PAGE}&start=${start}`));
      list = list.concat(page);
      if (page.length < PAGE) break;
    }
  }
  s.cache = { ts: Date.now(), data: list };
  return list;
}

// ---------- Clasificacion ----------
function groupOf(o) {
  const st = norm(o.status);
  if (/CANCEL|ANULAD|GUIA NO EXISTE/.test(st)) return 'cancelado';
  if (/DEVOL|DEVUELT|RECHAZ|REMITENTE|NO ENTREGADO|REZAGO|INDEMNIZ|SINIESTRO|INCAUTAD|RETENCION|\bDEV\b/.test(st)) return 'devolucion';
  if (/SOLUCIONAD|ENTREGADO A TRANSPORTADORA|ENTREGADA A CONEXIONES/.test(st)) return 'proceso';
  if (/NOVEDAD|INCIDENC|INTENTO|ORDEN PUBLICO|CIERRE DE VIAS|NO SE CUBRE|MAL ZONIFICADO|CLIMATOLOG|NO HAY QUIEN|FISICO NO|NO LLEGO|INVESTIGACION|STAND BY|ERROR/.test(st)) return 'novedad';
  if (/ENTREGAD[OA]|ENTREGA EXITOSA|ENTREGA VERIFICADA|^ENTREGA( DIGITALIZADA)?$|DESPACHO EFECTIVO|PRUEBA DE ENTREGA|CUMPLIDO/.test(st)) return 'entregado';
  return 'proceso';
}
const costOf = (o) => (o.orderdetails || []).reduce((a, d) =>
  a + num(d.quantity || 1) * num(d.supplier_price ?? d.product?.supplier_price ?? d.product?.sale_price), 0);
const supplierOf = (o) => { const d = (o.orderdetails || [])[0] || {}; return d.product?.user?.name || o.supplier_name || 'Sin proveedor'; };
const prodOf = (o) => (o.orderdetails || []).map((d) => d.product?.name || 'Producto').join(' + ') || 'Producto';
const telOf = (o) => String(o.phone || '').replace(/\D/g, '');
const day = (d) => String(d || '').slice(0, 10);
// Movimientos y estados REALES del pedido, tal cual los entrega Dropi: historial de estados de Dropi (histories/history…)
// y los movimientos de la transportadora (*_movements…). Cada paso lleva su fecha-hora exacta y el texto que traiga el objeto.
const MOV_ARR = /(_movements|movements|histories|history|historial|status_history|statuses|trackings?|tracking_history|events)$/i;
const TXT_KEYS = ['status', 'estado', 'description', 'descripcion', 'state', 'novedad', 'observation', 'observacion', 'observaciones', 'comment', 'comentario', 'message', 'mensaje', 'detail', 'detalle', 'event', 'evento', 'movement', 'movimiento', 'tracking_status', 'concept', 'concepto', 'title', 'titulo', 'name', 'nombre', 'nom_mov', 'nom_movimiento', 'nombre_mov', 'nombre_movimiento', 'desc_mov', 'descripcion_movimiento', 'mov_nombre', 'mov_descripcion', 'tipo_mov', 'tipo_movimiento'];
const DATE_KEYS = ['created_at', 'date', 'fecha', 'datetime', 'timestamp', 'updated_at', 'event_date', 'fecha_evento'];
const SKIP_KEYS = /^(id|.*_id|id_.*|created_at|updated_at|deleted_at|date|fecha|datetime|timestamp|event_date|fecha_evento|user|users|order|pivot|key_base_data|keybasedata)$/i;
const strOf = (v) => (v == null ? '' : typeof v === 'object' ? String(v.name || v.nombre || v.description || v.status || '') : String(v)).trim();
function movItem(m, origen) {
  if (!m || typeof m !== 'object') return null;
  let texto = ''; for (const k of TXT_KEYS) { const t = strOf(m[k]); if (t) { texto = t; break; } }
  if (!texto) for (const [k, v] of Object.entries(m)) { if (/(nom|nombre|desc|estado|status|mov|novedad)/i.test(k) && !SKIP_KEYS.test(k) && typeof v === 'string' && v.trim() && !/^\d+$/.test(v.trim())) { texto = v.trim(); m = { ...m, [k]: undefined }; break; } }
  const fk = DATE_KEYS.find((k) => m[k]); const raw = fk ? String(m[fk]) : '';
  const extra = Object.entries(m).filter(([k, v]) => !SKIP_KEYS.test(k) && !TXT_KEYS.includes(k) && v != null && typeof v !== 'object' && String(v).trim()).map(([k, v]) => k.replace(/_/g, ' ') + ': ' + String(v).slice(0, 120)).slice(0, 6).join(' · ');
  const ts = Date.parse(raw.includes('T') || raw.includes(' ') ? raw.replace(' ', 'T') : raw);
  return { fecha: raw.slice(0, 19).replace('T', ' '), ts: Number.isFinite(ts) ? ts : null, texto: texto.slice(0, 200), extra: extra.slice(0, 300), origen };
}
function movs(o) {
  const out = [], seen = new Set();
  for (const k of Object.keys(o)) {
    if (!MOV_ARR.test(k) || !Array.isArray(o[k])) continue;
    const origen = /histor|status|estado/i.test(k) ? 'Dropi' : 'Transportadora';
    for (const m of o[k]) { const it = movItem(m, origen); if (!it) continue; const key = it.origen + '|' + it.fecha + '|' + it.texto; if (seen.has(key)) continue; seen.add(key); out.push(it); }
  }
  const cur = strOf(o.status);
  if (cur && !out.some((m) => m.origen === 'Dropi' && m.texto === cur)) out.push({ fecha: String(o.updated_at || o.created_at || '').slice(0, 19).replace('T', ' '), ts: Date.parse(o.updated_at || o.created_at) || null, texto: cur, extra: '', origen: 'Dropi', actual: true });
  const tc0 = Date.parse(o.created_at);
  if (Number.isFinite(tc0) && !out.some((m) => m.origen === 'Dropi' && m.ts != null && Math.abs(m.ts - tc0) < 120000)) out.push({ fecha: String(o.created_at).slice(0, 19).replace('T', ' '), ts: Date.parse(o.created_at) || null, texto: 'Pedido creado', extra: '', origen: 'Dropi', creado: true });
  return out.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0) || b.fecha.localeCompare(a.fecha)).slice(0, 80);
}

// Flujos de estados de Dropi (lista oficial de Dropi por transportadora; las que no están usan el flujo general + los estados que aparezcan en tus pedidos)
const FLUJO_GENERAL = {
  ok: ['PENDIENTE CONFIRMACION', 'PENDIENTE', 'GENERANDO_GUIA', 'GUIA_GENERADA', 'PREPARADO PARA TRANSPORTADORA', 'ENTREGADO A TRANSPORTADORA', 'EN TRANSITO', 'EN REPARTO', 'ENTREGADO'],
  desvio: ['NOVEDAD', 'NOVEDAD SOLUCIONADA', 'DEVOLUCION EN TRANSITO', 'DEVOLUCION', 'RECHAZADO', 'CANCELADO'],
};
const FLUJOS = {
  VELOCES: {
    ok: ['PENDIENTE', 'GUIA_GENERADA', 'RECOLECCION', 'RECOGIDO', 'EN BODEGA ORIGEN', 'EN TRANSITO', 'BODEGA DESTINO', 'EN RUTA', 'EN CAMINO', 'RECIBIDO PUNTO DE VENTA', 'ENTREGADO'],
    desvio: ['NOVEDAD', 'EN PROCESO DE DEVOLUCION', 'DEVOLUCION EN RUTA', 'DEVOLUCION EN BODEGA', 'NOVEDAD DEVOLUCION', 'TRANSITO A DEVOLUCION PROVEEDOR', 'DEVOLUCION', 'SINIESTRO', 'INCAUTADO', 'CANCELADO'],
  },
};
const lastMov = (o) => { const m = movs(o).find((x) => x.origen === 'Transportadora' && x.texto) || movs(o).find((x) => x.texto && !x.creado); return m ? m.texto.slice(0, 120) : ''; };

function inPeriod(list, d) {
  if (!d || d === 'all') return list;
  const from = Date.now() - Number(d) * 864e5;
  return list.filter((o) => new Date(o.created_at).getTime() >= from);
}

const ageDays = (d) => { const t = new Date(d).getTime(); return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 864e5)) : 0; };
const SIN_DESPACHAR = /PENDIENTE|GENERAD|GENERANDO|INVENTARIO|BODEGA DROPI|RECIBIDO|PREPAR|ALISTAD|SIN DESPACH/;

function slim(o) {
  const g = groupOf(o), total = num(o.total_order), ship = num(o.shipping_amount), enl = (S() && S().enl || {})[norm(prodOf(o))], cost = enl ? ((o.orderdetails || []).reduce((a, d) => a + num(d.quantity || 1) * ((enl.vars && enl.vars[String(d.variation_id ?? d.variation?.id ?? '')]) || enl.costo), 0) || enl.costo) : costOf(o);
  return {
    id: o.id, fecha: day(o.created_at), estado: o.status, grupo: g,
    cliente: [o.name, o.surname].filter(Boolean).join(' '), tel: telOf(o),
    ciudad: o.city || '', depto: o.state || '', transp: o.distribution_company?.name || 'Sin transportadora',
    guia: o.shipping_guide || '', total, flete: ship, costo: cost, enlazado: !!enl,
    utilidad: g === 'cancelado' ? 0 : total - cost - ship, prod: prodOf(o), mov: lastMov(o),
    prov: supplierOf(o), dir: String(o.dir || o.address || o.direction || '').slice(0, 160),
    dias: g === 'proceso' || g === 'novedad' ? ageDays(o.created_at) : null,
    ofi: (g === 'proceso' || g === 'novedad') && norm(o.status).includes('OFICINA'), diasOfi: ageDays(o.updated_at || o.created_at),
    sinDespachar: g === 'proceso' && SIN_DESPACHAR.test(norm(o.status)),
  };
}

// ---------- Calculos ----------
function build(list) {
  const k = { total: list.length, ventas: 0, ventasEntregadas: 0, entregados: 0, devueltos: 0, cancelados: 0, novedad: 0, proceso: 0, utilidad: 0, perdidaDev: 0, valorDevuelto: 0, porCobrar: 0, utilEnCurso: 0, fletes: 0, fleteEntregados: 0, nFlete: 0 };
  const tr = {}, zn = {}, dias = {}, pr = {};
  let diasSum = 0, diasN = 0, diasMax = 0; const est = {};
  for (const o of list) {
    const p = slim(o), g = p.grupo;
    if (g !== 'cancelado') { k.ventas += p.total; k.fletes += p.flete; k.nFlete++; }
    if (g === 'entregado') { k.entregados++; k.utilidad += p.utilidad; k.ventasEntregadas += p.total; k.fleteEntregados += p.flete; }
    else if (g === 'devolucion') { k.devueltos++; k.perdidaDev += p.flete; k.valorDevuelto += p.total; }
    else if (g === 'cancelado') k.cancelados++;
    else if (g === 'novedad') { k.novedad++; k.porCobrar += p.total; k.utilEnCurso += p.utilidad; }
    else { k.proceso++; k.porCobrar += p.total; k.utilEnCurso += p.utilidad; }
    const e = (est[p.estado || 'SIN ESTADO'] ||= { estado: p.estado || 'SIN ESTADO', grupo: g, n: 0 }); e.n++;
    let d = null;
    if (g === 'entregado' && o.updated_at) { d = (new Date(o.updated_at) - new Date(o.created_at)) / 864e5; if (d >= 0) { diasSum += d; diasN++; if (d > diasMax) diasMax = d; } }
    const t = (tr[p.transp] ||= { nombre: p.transp, total: 0, entregados: 0, devoluciones: 0, cancelados: 0, proceso: 0, novedad: 0, recaudo: 0, fletes: 0, nf: 0, utilidad: 0, dias: 0, diasN: 0 });
    if (g !== 'cancelado') { t.fletes += p.flete; t.nf++; }
    if (g === 'cancelado') t.cancelados++; else if (g === 'proceso') t.proceso++; else if (g === 'novedad') t.novedad++;
    if (g === 'entregado') t.recaudo += p.total;
    t.total++; t.utilidad += g === 'entregado' ? p.utilidad : 0;
    if (g === 'entregado') { t.entregados++; if (d != null && d >= 0) { t.dias += d; t.diasN++; } }
    if (g === 'devolucion') t.devoluciones++;
    const z = (zn[p.depto || 'Sin dato'] ||= { nombre: p.depto || 'Sin dato', total: 0, entregados: 0, devoluciones: 0, fletes: 0, nf: 0, utilidad: 0, dias: 0, diasN: 0 });
    if (g !== 'cancelado') { z.fletes += p.flete; z.nf++; }
    if (g === 'entregado') { z.utilidad += p.utilidad; if (d != null && d >= 0) { z.dias += d; z.diasN++; } }
    z.total++; if (g === 'entregado') z.entregados++; if (g === 'devolucion') z.devoluciones++;
    const dd = (dias[p.fecha] ||= { fecha: p.fecha, pedidos: 0, ventas: 0, recaudo: 0, entregados: 0, utilidad: 0 });
    if (g === 'entregado') { dd.utilidad += p.utilidad; dd.recaudo += p.total; }
    dd.pedidos++; if (g !== 'cancelado') dd.ventas += p.total; if (g === 'entregado') dd.entregados++;
    const pp = (pr[p.prod] ||= { nombre: p.prod, prov: p.prov, pid: (o.orderdetails || []).length === 1 ? (o.orderdetails[0].product?.id ?? null) : null, total: 0, unidades: 0, entregados: 0, devoluciones: 0, utilidad: 0 });
    pp.unidades += (o.orderdetails || []).reduce((a, x) => a + num(x.quantity || 1), 0) || 1;
    pp.total++; if (g === 'entregado') { pp.entregados++; pp.utilidad += p.utilidad; } if (g === 'devolucion') pp.devoluciones++;
  }
  const eff = (a, b) => (a + b ? Math.round((a / (a + b)) * 1000) / 10 : 0);
  k.efectividad = eff(k.entregados, k.devueltos);
  k.utilEsperada = Math.round(k.utilEnCurso * (k.efectividad / 100));
  k.diasPromedio = diasN ? Math.round((diasSum / diasN) * 10) / 10 : 0;
  k.diasMax = Math.ceil(diasMax);
  k.fletePromedio = k.nFlete ? k.fletes / k.nFlete : 0;
  const fin = (x) => ({ ...x, efectividad: eff(x.entregados, x.devoluciones) });
  return {
    kpis: k,
    transportadoras: Object.values(tr).map((t) => ({ ...fin(t), dias: t.diasN ? Math.round((t.dias / t.diasN) * 10) / 10 : 0, fleteProm: t.nf ? t.fletes / t.nf : 0 })).sort((a, b) => b.total - a.total),
    zonas: Object.values(zn).map((z) => ({ ...fin(z), dias: z.diasN ? Math.round((z.dias / z.diasN) * 10) / 10 : null, fleteProm: z.nf ? z.fletes / z.nf : 0 })).sort((a, b) => b.total - a.total),
    estados: Object.values(est).sort((a, b) => b.n - a.n),
    tendencia: Object.values(dias).sort((a, b) => a.fecha.localeCompare(b.fecha)),
    productos: Object.values(pr).map((x) => { const e = (S() && S().enl || {})[norm(x.nombre)]; return fin(e ? { ...x, enlace: { id: e.id, nombre: e.nombre, costo: e.costo } } : x); }).sort((a, b) => b.unidades - a.unidades).slice(0, 60),
  };
}

function proveedores(list) {
  const m = {};
  for (const o of list) {
    const s = slim(o), n = supplierOf(o);
    const x = (m[n] ||= { nombre: n, total: 0, entregados: 0, devoluciones: 0, ventas: 0, costo: 0 });
    x.total++; if (s.grupo !== 'cancelado') { x.ventas += s.total; x.costo += s.costo; }
    if (s.grupo === 'entregado') x.entregados++; if (s.grupo === 'devolucion') x.devoluciones++;
  }
  return Object.values(m).map((x) => ({ ...x, efectividad: x.entregados + x.devoluciones ? Math.round((x.entregados / (x.entregados + x.devoluciones)) * 1000) / 10 : 0 }))
    .sort((a, b) => b.total - a.total);
}

// ---------- Semaforo de pedidos (huella del cliente): reglas, no IA ----------
const sigOf = (o) => (o.orderdetails || []).map((d) => d.product && d.product.id).filter((x) => x != null).sort().join(',');
function semCtx(all) {
  const byTel = {}, zonas = {};
  for (const o of all) {
    const t = telOf(o).slice(-10); if (t.length < 10) continue;
    (byTel[t] ||= []).push({ id: o.id, g: groupOf(o), ts: Date.parse(o.created_at) || 0, sig: sigOf(o) });
  }
  for (const z of build(all).zonas) { const f = z.entregados + z.devoluciones; zonas[z.nombre] = { fin: f, dev: f ? (z.devoluciones / f) * 100 : 0 }; }
  return { byTel, zonas };
}
// p = {id, tel, dir, depto, pago, ts, sig}. Devuelve estado (despacha | confirmar | frenado), motivos y la huella (historial por teléfono).
function evaluar(p, ctx) {
  const m = [], add = (n, t) => m.push({ n, t });
  const tel = String(p.tel || '').replace(/\D/g, ''), t10 = tel.slice(-10), dir = String(p.dir || '').trim();
  if (t10.length < 10) add(2, 'Teléfono incompleto');
  let dirOk = true;
  if (!dir) { add(2, 'Sin dirección'); dirOk = false; } else {
    if (!/\d/.test(dir)) { add(1, 'Dirección sin número'); dirOk = false; }
    if (dir.length < 12) { add(1, 'Dirección muy corta'); dirOk = false; }
  }
  if (dirOk) add(0, 'Dirección completa');
  const h = (ctx.byTel[t10] || []).filter((x) => String(x.id) !== String(p.id));
  const e = h.filter((x) => x.g === 'entregado').length, d = h.filter((x) => x.g === 'devolucion').length, c = h.filter((x) => x.g === 'cancelado').length;
  if ((d >= 2 && d >= e) || (d >= 1 && e === 0)) add(2, 'Rechazó ' + d + ' pedido' + (d > 1 ? 's' : '') + ' antes'); // solo devoluciones, o tantas como entregas
  else if (d >= 1) add(1, 'Tuvo ' + d + ' devolución' + (d > 1 ? 'es' : ''));
  if (c >= 2) add(1, 'Canceló ' + c + ' pedidos');
  if (!h.length) add(0, 'Cliente nuevo'); else if (e >= 1 && d === 0) add(0, e >= 3 ? 'Recibe siempre' : 'Ya recibió ' + e + ' pedido' + (e > 1 ? 's' : ''));
  const near = h.filter((x) => x.g !== 'cancelado' && Math.abs(x.ts - (p.ts || Date.now())) < 864e5);
  if (p.sig && near.some((x) => x.sig === p.sig)) add(2, 'Mismo pedido dos veces hoy'); else if (near.length) add(1, 'Otro pedido hoy del mismo cliente');
  const prepago = /SIN/i.test(String(p.pago || ''));
  if (prepago) add(0, 'Ya pagó: sin recaudo');
  const z = ctx.zonas[p.depto || 'Sin dato'];
  if (z && z.fin >= 4 && z.dev > 30 && !prepago) add(1, 'Zona con ' + Math.round(z.dev) + '% de devolución');
  const max = Math.max(0, ...m.map((x) => x.n)), estado = max === 2 ? 'frenado' : max === 1 ? 'confirmar' : 'despacha';
  const motivos = (estado === 'despacha' ? m.filter((x) => x.n === 0) : m.filter((x) => x.n >= 1).sort((a, b) => b.n - a.n)).map((x) => x.t).slice(0, 3);
  return { estado, motivos, huella: { total: h.length, entregados: e, devoluciones: d, cancelados: c } };
}

function huella(list, tel) {
  const m = {};
  for (const o of list) {
    const p = slim(o); if (!p.tel) continue;
    const x = (m[p.tel.slice(-10)] ||= { tel: p.tel, cliente: p.cliente, total: 0, entregados: 0, devoluciones: 0, cancelados: 0 });
    x.total++; if (p.grupo === 'entregado') x.entregados++; if (p.grupo === 'devolucion') x.devoluciones++; if (p.grupo === 'cancelado') x.cancelados++;
  }
  const risk = (x) => (x.devoluciones + x.cancelados >= 2 || (x.total >= 2 && x.devoluciones >= x.entregados) ? 'alto' : x.devoluciones + x.cancelados === 1 ? 'medio' : 'bajo');
  if (tel) { const x = m[String(tel).replace(/\D/g, '').slice(-10)]; return x ? { ...x, riesgo: risk(x) } : null; }
  return Object.values(m).filter((x) => x.devoluciones + x.cancelados > 0 || x.total > 1).map((x) => ({ ...x, riesgo: risk(x) }))
    .sort((a, b) => b.devoluciones + b.cancelados - (a.devoluciones + a.cancelados)).slice(0, 100);
}

// Producto de Dropi -> forma que usa el panel (catalogo, favoritos y pedidos)
function mapProd(p) {
  const gallery = p.gallery && p.gallery[0]; const u = String((gallery && (gallery.urlS3 || gallery.url)) || p.img || '');
  const cat = p.categories && p.categories[0]; const stock = p.stock != null ? num(p.stock) : (p.warehouse_product || []).reduce((a, w) => a + num(w.stock), 0);
  const vars = (p.variations || []).map((v) => {
    const at = (v.attributes || v.attribute_values || []).map((x) => ({ n: String(x.name || (x.attribute && x.attribute.name) || '').slice(0, 30), v: String(x.value ?? '').slice(0, 40) })).filter((x) => x.v);
    return { id: v.id, label: at.map((x) => (x.n ? x.n + ': ' : '') + x.v).join(' · ') || String(v.label || v.sku || ('Variación ' + v.id)).slice(0, 60),
      color: (at.find((x) => /color|colour|estilo|modelo|dise/i.test(x.n)) || at[0] || {}).v || '', stock: v.stock == null ? null : num(v.stock), suggested: num(v.suggested_price), cost: num(v.sale_price) };
  });
  return { id: p.id, name: String(p.name || '').slice(0, 120), img: /^https:\/\//.test(u) ? u.slice(0, 300) : '', price: num(p.sale_price), cost: num(p.sale_price), suggested: num(p.suggested_price ?? p.sale_price),
    type: String(p.type || (vars.length ? 'VARIABLE' : 'SIMPLE')).toUpperCase(), categoria: String((cat && (cat.name || cat)) || '').slice(0, 40), stock,
    created: String(p.created_at || '').slice(0, 10), supplier_id: p.supplier_id ?? null,
    prov: String((p.user && (p.user.name || p.user.store_name)) || p.supplier_name || (p.supplier_id ? 'Proveedor ' + p.supplier_id : '')).slice(0, 60), variations: vars };
}

// ---------- Subir pedidos a Dropi ----------
const ORDER_PATH = () => process.env.DROPI_ORDER_PATH || '/integrations/orders/myorders';
const QUOTE_PATH = () => process.env.DROPI_QUOTE_PATH || '/integrations/orders/cotizaEnvioTransportadoraV2';
// Cuerpo de "Nueva Orden" segun la documentacion oficial de Dropi (payment_method_id=1, type=FINAL_ORDER, total_order entero, shop_order_id obligatorio).
function buildOrderPayload(o) {
  const p = { calculate_costs_and_shiping: true, type: 'FINAL_ORDER', payment_method_id: 1, rate_type: o.rate_type, total_order: Math.round(o.total),
    state: o.state, city: o.city, name: o.name, surname: o.surname, dir: o.dir, phone: o.phone,
    shop_order_id: o.shop_order_id || 'VX-' + Date.now(), products: o.products.map((x) => ({ id: x.id, price: x.price, quantity: x.quantity, variation_id: x.variation_id ?? null })) };
  for (const k of ['client_email', 'dni', 'colonia', 'zip_code', 'notes', 'shop_order_number']) if (o[k] !== '' && o[k] != null) p[k] = o[k];
  if (p.client_email === undefined) p.client_email = ''; // Dropi falla con «Undefined property: client_email» si la clave no viene, aunque el correo sea opcional
  if (o.distribution_company_id) p.distributionCompany = { id: o.distribution_company_id };
  return p;
}
// Transportadoras de Dropi México (se pueden ampliar con DROPI_CARRIERS="Veloces,Tiui,..."). Cualquier otra se ignora.
const MX_CARRIERS = () => (process.env.DROPI_CARRIERS || 'Veloces,Tiui,Ampm,Afimex,Coordi,Quality-post').split(',').map((x) => x.trim()).filter(Boolean);
const ckey = (n) => norm(n).replace(/[^A-Z0-9]/g, '');
const isMxCarrier = (n) => MX_CARRIERS().some((c) => ckey(c) === ckey(n));
function parseQuote(j) {
  let arr = Array.isArray(j) ? j : (j && (j.objects || j.data || j.carriers || j.options || j.result)) || [];
  if (arr && !Array.isArray(arr)) arr = Object.values(arr);
  return arr.filter((x) => x && typeof x === 'object').map((x) => {
    const dc = x.distributionCompany || x.distribution_company || x.carrier_data || {}, inner = x.objects && !Array.isArray(x.objects) && typeof x.objects === 'object' ? x.objects : {};
    const id = Number(x.transportadora_id ?? dc.id ?? x.distribution_company_id ?? x.distributionCompanyId ?? x.id), cost = inner.precioEnvio ?? x.precioEnvio ?? x.shipping_cost ?? x.shippingCost ?? x.price ?? x.precio ?? x.cost ?? x.valor ?? x.shipping_amount;
    const name = String(x.transportadora || dc.name || (typeof x.carrier === 'string' ? x.carrier : x.carrier && x.carrier.name) || x.name || '').slice(0, 60);
    return { id: Number.isInteger(id) && id > 0 ? id : null, name: name || 'Transportadora', cost: cost == null || cost === '' ? null : num(cost), trayecto: String(inner.trayecto ?? x.trajectory ?? '').slice(0, 30), error: x.error ? String(x.error).slice(0, 200) : null };
  }).filter((c) => isMxCarrier(c.name)).map((c) => ({ ...c, name: MX_CARRIERS().find((m) => ckey(m) === ckey(c.name)) })); // nombre como en Dropi México
}
// Transportadoras de México: siempre las de la lista (con su ID si Dropi lo informa: servicio oficial /distribution_companies o sus pedidos)
async function carriersList() {
  const s = S(); if (s.carCache && Date.now() - s.carCache.ts < 3600000) return s.carCache.data;
  const demo = DEMO() && !process.env[s.tokenVar], found = {}; // ckey -> {id, name, n}
  const add = (id, name, n) => { if (!isMxCarrier(name)) return; const k = ckey(name); const x = (found[k] ||= { id: null, name: MX_CARRIERS().find((c) => ckey(c) === k), n: 0 }); if (id > 0 && !x.id) x.id = id; x.n += n; };
  if (demo) for (const c of mock.quote(false, 1)) add(c.id, c.name, 0);
  else for (const path of ['/integrations/distribution_companies', '/api/distribution_companies']) {
    try { const l = rows(await dropi(path)); for (const c of l) if (!c.deleted_at) add(Number(c.id), String(c.name || ''), 0); if (l.length) break; } catch (e) { /* prueba la siguiente ruta */ }
  }
  try { for (const o of await allOrders()) { const dc = o.distribution_company || {}; add(Number(dc.id ?? o.distribution_company_id), String(dc.name || ''), 1); } } catch (e) { /* sin pedidos */ }
  const data = MX_CARRIERS().map((c) => found[ckey(c)] || { id: null, name: c, n: 0 });
  s.carCache = { ts: Date.now(), data }; return data;
}
// Ciudad de origen (de donde sale el producto): la pide el cotizador. Se busca en el detalle del producto.
function findDane(o, d) {
  if (!o || typeof o !== 'object' || d > 6) return '';
  if ((typeof o.cod_dane === 'string' || typeof o.cod_dane === 'number') && String(o.cod_dane)) return String(o.cod_dane);
  for (const k of Object.keys(o)) if (/^(warehouse_product|warehouse|warehouses|city|objects|data)$/.test(k)) {
    const v = Array.isArray(o[k]) ? o[k].map((x) => findDane(x, d + 1)).find(Boolean) : findDane(o[k], d + 1); if (v) return v;
  }
  return '';
}
async function senderDane(pid) {
  const s = S(); s.sd ||= {}; if (pid in s.sd) return s.sd[pid];
  let d = ''; try { d = findDane(await dropi('/integrations/products/v2/' + Number(pid)), 0); } catch (e) { /* sin detalle */ }
  return (s.sd[pid] = d);
}
function validarPedido(b) {
  const t = (v, max) => String(v ?? '').trim().slice(0, max);
  let phone = String(b.phone || '').replace(/\D/g, '');
  if (S().meta.wa && phone.length === S().meta.wa.length + 10 && phone.startsWith(S().meta.wa)) phone = phone.slice(S().meta.wa.length);
  const o = { name: t(b.name, 60), surname: t(b.surname, 60), phone, dir: t(b.dir, 200), state: t(b.state, 60), city: t(b.city, 80), colonia: t(b.colonia, 80),
    zip_code: String(b.zip_code || '').replace(/\D/g, ''), client_email: t(b.client_email, 100), dni: t(b.dni, 30), notes: t(b.notes, 300),
    shop_order_id: t(b.shop_order_id, 60), shop_order_number: t(b.shop_order_number, 60), rate_type: b.rate_type };
  for (const [k, l] of [['name', 'el nombre'], ['surname', 'el apellido'], ['dir', 'la dirección'], ['state', 'el estado'], ['city', 'la ciudad o municipio']]) if (!o[k]) return { error: 'Falta ' + l };
  if (o.phone.length < 8 || o.phone.length > 15) return { error: 'Teléfono inválido (de 8 a 15 dígitos)' };
  if (S().meta.mon === 'MXN' && !/^\d{5}$/.test(o.zip_code)) return { error: 'El código postal debe tener 5 dígitos' };
  if (o.client_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o.client_email)) return { error: 'Correo inválido' };
  if (!['CON RECAUDO', 'SIN RECAUDO'].includes(o.rate_type)) return { error: 'Elija el tipo de pago' };
  const dc = b.distribution_company_id;
  if (dc != null && dc !== '') { if (!Number.isInteger(Number(dc)) || Number(dc) < 1) return { error: 'Transportadora inválida' }; o.distribution_company_id = Number(dc); }
  if (!Array.isArray(b.products) || !b.products.length || b.products.length > 20) return { error: 'Agregue de 1 a 20 productos' };
  o.products = []; o.items = [];
  for (const p of b.products) {
    const id = Number(p.id), q = Number(p.quantity), pr = Number(p.price);
    if (!Number.isInteger(id) || id < 1) return { error: 'Producto inválido' };
    if (!Number.isInteger(q) || q < 1 || q > 50) return { error: 'Cantidad inválida (de 1 a 50)' };
    if (!(pr >= 0) || pr > 10000000) return { error: 'Precio inválido' };
    const it = { id, quantity: q, price: pr };
    if (p.variation_id != null && p.variation_id !== '') { const v = Number(p.variation_id); if (!Number.isInteger(v) || v < 1) return { error: 'Variación inválida' }; it.variation_id = v; }
    o.products.push(it); o.items.push({ n: t(p.name, 80) || ('Producto ' + id), q });
  }
  o.total = o.products.reduce((a, p) => a + p.price * p.quantity, 0);
  return { ok: o };
}

// ---------- Ajustes guardados ----------
const key = (name) => name + S().suf;
const json = (res, code, body) => { res.status(code).json(body); };

async function names() {
  const saved = await store.get('settings', 'nombres', {});
  return IDS.map((n) => ({
    n, nombre: saved[n] || META[n].pais, pais: META[n].pais, mon: META[n].mon, sym: META[n].sym, dec: META[n].dec, wa: META[n].wa,
    base: CTAS[n].base.replace(/^https?:\/\//, ''), conectada: !!process.env[tokenVar(n)] || DEMO(),
  }));
}

async function route(req, res, q) {
  const t0 = Date.now();
  const a = q.a || 'data', body = req.body && typeof req.body === 'object' ? req.body : {};
  try {
    if (a !== 'cuentas') S().enl = await store.get('settings', key('enlaces'), {});
    if (a === 'cuentas') {
      if (req.method === 'POST' && body.n) { // renombrar cuenta (vacío = nombre original)
        const n = Number(body.n); if (!CTAS[n]) return json(res, 400, { error: 'Cuenta inválida' });
        const saved = await store.get('settings', 'nombres', {});
        const nombre = String(body.nombre || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40);
        if (nombre) saved[n] = nombre; else delete saved[n];
        await store.set('settings', 'nombres', saved);
      }
      return json(res, 200, { cuentas: await names(), pen: await store.get('settings', 'fxpen', DEF_PEN()) });
    }
    if (a === 'fx') { // tasa MXN -> PEN (soles por 1 peso mexicano)
      if (req.method === 'POST') {
        const r = Number(body.rate);
        if (!(r > 0.001 && r < 100)) return json(res, 400, { error: 'Tasa inválida' });
        await store.set('settings', 'fxpen', r);
      }
      return json(res, 200, { pen: await store.get('settings', 'fxpen', DEF_PEN()) });
    }
    if (/^gd/.test(a)) return require('./_golden').handle(a, q, body, req, res, { allOrders, slim, groupOf, movs, semCtx, evaluar, build, store, key, json, num, norm, S, DEMO, detalle: (id) => dropi(ORDER_PATH() + '/' + encodeURIComponent(id)) });
    if (a === 'retiros') {
      const cur = await store.get('settings', key('retiros'), []);
      if (req.method === 'POST') {
        const monto = num(body.monto), com = num(body.comision);
        if (monto <= 0) return json(res, 400, { error: 'Monto inválido' });
        cur.unshift({ id: Date.now(), banco: String(body.banco || '').slice(0, 60), monto, comision: com, neta: monto - com, fecha: day(body.fecha) || day(new Date().toISOString()) });
        await store.set('settings', key('retiros'), cur.slice(0, 500));
      } else if (req.method === 'DELETE') {
        const rest = cur.filter((r) => String(r.id) !== String(q.id));
        await store.set('settings', key('retiros'), rest); return json(res, 200, { retiros: rest });
      }
      return json(res, 200, { retiros: req.method === 'POST' ? await store.get('settings', key('retiros'), []) : cur, auto: false });
    }
    if (a === 'calculos') { // calculadora de precios: cálculos guardados
      const cur = await store.get('settings', 'calculos', []);
      if (req.method === 'POST') {
        const nombre = String(body.nombre || '').trim().slice(0, 60), d = body.datos && typeof body.datos === 'object' ? body.datos : null;
        if (!nombre || !d) return json(res, 400, { error: 'Falta el nombre o los datos' });
        const NUM = ['unidades', 'costoUnidad', 'flete', 'entregaDespacho', 'entregaFinal', 'cpa', 'admin', 'fulfillment', 'utilidad', 'pedidosDia', 'objetivo'], datos = {};
        for (const k of NUM) { const v = Number(d[k]); if (!Number.isFinite(v) || v < 0 || v > 1e9) return json(res, 400, { error: 'Valor inválido en ' + k }); datos[k] = v; }
        datos.moneda = d.moneda === 'pen' ? 'pen' : 'mxn'; datos.periodo = ['dia', 'semana', 'mes'].includes(d.periodo) ? d.periodo : 'mes'; datos.nombre = String(d.nombre || nombre).slice(0, 80);
        cur.unshift({ id: Date.now(), nombre, ts: Date.now(), datos });
        await store.set('settings', 'calculos', cur.slice(0, 50));
      } else if (req.method === 'DELETE') {
        const rest = cur.filter((x) => String(x.id) !== String(q.id)); await store.set('settings', 'calculos', rest); return json(res, 200, { calculos: rest });
      }
      return json(res, 200, { calculos: req.method === 'POST' ? await store.get('settings', 'calculos', []) : cur });
    }
    if (a === 'registro') { // registro diario global
      const cur = await store.get('settings', 'registro', {});
      if (req.method === 'POST') {
        const f = day(body.fecha); if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return json(res, 400, { error: 'Fecha inválida' });
        cur[f] = { gasto: num(body.gasto), ventas: num(body.ventas), nota: String(body.nota || '').slice(0, 300) };
        await store.set('settings', 'registro', cur);
      } else if (req.method === 'DELETE') { delete cur[q.f]; await store.set('settings', 'registro', cur); }
      return json(res, 200, { registro: cur });
    }
    if (a === 'favs') { // favoritos por proveedor, WhatsApp de cada proveedor y mensaje base
      const st = await store.get('settings', key('favs2'), {});
      st.items ||= []; st.hide ||= []; st.dir ||= {}; st.msg ||= '';
      if (req.method === 'POST') {
        const nm = (x) => String(x || '').slice(0, 120).trim(), digits = (x) => String(x || '').replace(/\D/g, '');
        const pidOf = (v) => { if (v == null || String(v).trim() === '') return null; const n = Number(v); return Number.isInteger(n) && n >= 1 && n < 1e12 ? n : false; };
        const setWa = (prov, wa) => { const w = digits(wa); if (!prov) return; if (!w) delete st.dir[prov]; else if (w.length >= 8 && w.length <= 15) st.dir[prov] = w; };
        if (body.op === 'add') {
          const it = body.item || {}, name = nm(it.name), prov = nm(it.prov), pid = pidOf(it.id);
          if (!name) return json(res, 400, { error: 'Falta el producto' });
          if (pid === false) return json(res, 400, { error: 'El ID del producto debe ser un número' });
          st.items = st.items.filter((x) => x.name.toLowerCase() !== name.toLowerCase()); st.items.unshift(pid ? { name, prov, id: pid } : { name, prov });
          st.hide = st.hide.filter((h) => h.toLowerCase() !== name.toLowerCase()); setWa(prov, it.wa);
        } else if (body.op === 'prov') {
          const name = nm(body.name), prov = nm(body.prov), pid = pidOf(body.id); if (!name) return json(res, 400, { error: 'Falta el producto' });
          if (pid === false) return json(res, 400, { error: 'El ID del producto debe ser un número' });
          const prev = st.items.find((x) => x.name === name); st.items = st.items.filter((x) => x.name !== name);
          const keep = pid === null ? (prev && prev.id) : pid; st.items.unshift(keep ? { name, prov, id: keep } : { name, prov }); setWa(prov, body.wa);
        } else if (body.op === 'wa') setWa(nm(body.prov), body.wa);
        else if (body.op === 'del') { const name = nm(body.name); st.items = st.items.filter((x) => x.name !== name); if (!st.hide.includes(name)) st.hide.push(name); st.hide = st.hide.slice(-500); }
        else if (body.op === 'msg') st.msg = String(body.msg || '').slice(0, 300);
        st.items = st.items.slice(0, 300);
        await store.set('settings', key('favs2'), st);
      }
      return json(res, 200, st);
    }
    if (a === 'productos') { // catalogo de Dropi para elegir productos al subir un pedido
      const qq = String(q.q || q.id || '').trim().slice(0, 80), byId = q.id != null && q.id !== '' ? Number(q.id) : null;
      if (byId !== null && !(Number.isInteger(byId) && byId >= 1)) return json(res, 400, { error: 'El ID del producto debe ser un número' });
      let raw = DEMO() && !process.env[S().tokenVar] ? mock.products(byId !== null ? '' : qq) : rows(await dropi('/integrations/products/index', { method: 'POST', body: { keywords: qq, pageSize: 20, startData: 0, no_count: true } }));
      if (byId !== null) raw = raw.filter((p) => Number(p.id) === byId);
      return json(res, 200, { productos: raw.slice(0, 20).map(mapProd) });
    }
    if (a === 'favoritos') { // solo los productos marcados como favoritos en Dropi, con ventas propias de 7 y 30 dias
      const demo = DEMO() && !process.env[S().tokenVar];
      const raw = demo ? mock.products('').slice(0, 6) : rows(await dropi('/integrations/products/index', { method: 'POST', body: { pageSize: 50, startData: 0, no_count: true, order_by: 'id', order_type: 'desc', favorite: true } }));
      const sold = {};
      let ords = []; try { ords = await allOrders(); } catch (e) { /* sin pedidos: las tarjetas salen igual, con 0 ventas */ }
      for (const o of ords) {
        if (groupOf(o) === 'cancelado') continue;
        const t = new Date(o.created_at).getTime(); if (!Number.isFinite(t)) continue;
        for (const d of o.orderdetails || []) { const id = d.product && d.product.id; if (id != null) (sold[id] ||= []).push([t, num(d.quantity || 1)]); }
      }
      const series = (id, n) => {
        const end = new Date(); end.setHours(23, 59, 59, 999); const arr = [];
        for (let i = n - 1; i >= 0; i--) { const to = end.getTime() - i * 864e5, from = to - 864e5; arr.push({ f: new Date(to - 36e5).toISOString().slice(0, 10), n: (sold[id] || []).filter(([t]) => t > from && t <= to).reduce((x, [, c]) => x + c, 0) }); }
        return arr;
      };
      return json(res, 200, { favoritos: raw.slice(0, 50).map((p) => ({ ...mapProd(p), d7: series(p.id, 7), d30: series(p.id, 30) })), demo });
    }
    if (a === 'geo') { // departamentos y ciudades de Dropi (para cotizar)
      const demo = DEMO() && !process.env[S().tokenVar];
      if (q.t === 'deps') {
        const raw = demo ? mock.deps() : rows(await dropi('/integrations/department'));
        return json(res, 200, { departamentos: raw.map((d) => ({ id: d.id, name: String(d.name || d.department || '').slice(0, 60) })).filter((x) => x.name && x.id != null).sort((a, b) => a.name.localeCompare(b.name, 'es')) });
      }
      if (q.t === 'ciudades') {
        const dep = Number(q.dep); if (!Number.isInteger(dep) || dep < 1) return json(res, 400, { error: 'Departamento inválido' });
        const rate = q.rate === 'SIN RECAUDO' ? 'SIN RECAUDO' : 'CON RECAUDO';
        const resp = demo ? null : await dropi('/integrations/trajectory/bycity', { method: 'POST', body: { rate_type: rate, department_id: dep } });
        const raw = demo ? mock.cities(dep) : rows(resp);
        const seen = new Set(), out = [];
        for (const c0 of raw) {
          if (!c0 || typeof c0 !== 'object') continue;
          const c = (c0.city && typeof c0.city === 'object' ? c0.city : null) || (c0.ciudad && typeof c0.ciudad === 'object' ? c0.ciudad : null) || c0;
          const id = typeof c0.city === 'string' ? (c0.city_id ?? c0.id) : (c.id ?? c0.city_id ?? c0.id), name = String((typeof c0.city === 'string' ? c0.city : null) || c.name || c.city_name || c.nombre || '').slice(0, 80);
          const dp = c.department_id ?? c0.department_id ?? (c.department && c.department.id) ?? null;
          if (!name || id == null || (dp != null && Number(dp) !== dep) || seen.has(String(id))) continue; // solo ESE estado, sin repetir (Dropi repite la ciudad por transportadora)
          seen.add(String(id)); out.push({ id, name, cod_dane: String(c.cod_dane ?? c0.cod_dane ?? ''), zip_code: String(c.zip_code ?? c0.zip_code ?? '') });
        }
        out.sort((x, y) => x.name.localeCompare(y.name, 'es')); out.splice(800);
        if (!out.length && !demo) {
          const top = resp && typeof resp === 'object' ? Object.keys(resp).slice(0, 8).join(', ') : typeof resp, first = raw[0] && typeof raw[0] === 'object' ? Object.keys(raw[0]).slice(0, 10).join(', ') : '';
          return json(res, 502, { error: 'Dropi no devolvió municipios reconocibles para este estado (claves de la respuesta: ' + (top || '—') + (first ? '; campos de cada elemento: ' + first : '') + ')' });
        }
        return json(res, 200, { ciudades: out, departamento: dep });
      }
      return json(res, 400, { error: 'Consulta inválida' });
    }
    if (a === 'cotizar') { // cotizador de flete por transportadora
      if (req.method !== 'POST') return json(res, 405, { error: 'Método no permitido' });
      const cid = Number(body.city && body.city.id), zip = String(body.zip_code || '').replace(/\D/g, '');
      if (!Number.isInteger(cid) || cid < 1) return json(res, 400, { error: 'Elija la ciudad de destino' });
      if (S().meta.mon === 'MXN' && !/^\d{5}$/.test(zip)) return json(res, 400, { error: 'Código postal de 5 dígitos' });
      const prods = (Array.isArray(body.products) ? body.products : []).slice(0, 20).map((p) => ({ id: Number(p.id), quantity: Number(p.quantity), price: Number(p.price), variation_id: p.variation_id ? Number(p.variation_id) : null }));
      if (!prods.length || prods.some((p) => !(p.id >= 1) || !(p.quantity >= 1) || !(p.price >= 0))) return json(res, 400, { error: 'Productos inválidos' });
      const cod = !!body.cod, amount = Math.round(prods.reduce((x, p) => x + p.price * p.quantity, 0));
      if (DEMO() && !process.env[S().tokenVar]) return json(res, 200, { carriers: mock.quote(cod, cid), demo: true, sender: body.sender_dane || null });
      const carriers = await carriersList().catch(() => []);
      const sender = String(body.sender_dane || '').replace(/\D/g, '').slice(0, 12) || process.env.DROPI_SENDER_DANE || await senderDane(prods[0].id);
      const payload = { EnvioConCobro: cod, amount, ciudad_destino: { id: cid, cod_dane: String(body.city.cod_dane || ''), zip_code: String(body.city.zip_code || '') }, zip_code: zip,
        products: prods.map((p) => ({ id: p.id, type: p.variation_id ? 'VARIABLE' : 'SIMPLE', quantity: p.quantity, price: p.price, variation_id: p.variation_id })) };
      if (sender) payload.ciudad_remitente = { cod_dane: String(sender) };
      const byName = (nm) => { const k = norm(nm); const c = carriers.find((x) => norm(x.name) === k); return c ? c.id : null; };
      const fallback = (err) => json(res, 200, { carriers: carriers.map((c) => ({ id: c.id, name: c.name, cost: null, error: null })), quoteError: err, needsSender: !sender, sender: sender || null });
      let list;
      try { list = parseQuote(await dropi(QUOTE_PATH(), { method: 'POST', body: payload })); } catch (e) { return fallback(e.message); }
      if (!list.length) return fallback('Dropi no devolvió tarifas para este envío');
      for (const c of list) if (!c.id) c.id = byName(c.name);
      const order = MX_CARRIERS().map(ckey); list.sort((a, b) => order.indexOf(ckey(a.name)) - order.indexOf(ckey(b.name)));
      return json(res, 200, { carriers: list, sender: sender || null });
    }
    if (a === 'transportadoras') return json(res, 200, { transportadoras: await carriersList() });
    if (a === 'crear') { // subir un pedido a Dropi (real: le llega al cliente final)
      const hist = await store.get('settings', key('ordenes'), []);
      if (req.method === 'GET') { // historial = lo subido desde VELTRIX + los pedidos que ya están en Dropi (así siempre aparece completo al recargar, aunque no haya base de datos)
        let drop = []; const ids = new Set(hist.map((h) => String(h.id)));
        try { drop = (await allOrders()).filter((o) => o.id != null && !ids.has(String(o.id))).map((o) => { const x = slim(o); return { id: String(x.id), ts: Date.parse(o.created_at) || 0, fecha: String(o.created_at || '').slice(0, 16).replace('T', ' '), estado: x.depto, items: [{ n: x.prod || 'Producto', q: 1 }], total: x.total, rate: o.rate_type || (num(o.shipping_amount) ? 'CON RECAUDO' : ''), status: 'creado', dropi: true, estadoDropi: x.estado || '', grupo: x.grupo }; }); } catch (e) { drop = []; }
        const all = hist.map(({ hash, ...x }) => x).concat(drop).sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 150);
        return json(res, 200, { ordenes: all, demo: DEMO() && !process.env[S().tokenVar], persistente: store.persistent });
      }
      if (req.method !== 'POST') return json(res, 405, { error: 'Método no permitido' });
      const v = validarPedido(body); if (v.error) return json(res, 400, { error: v.error });
      if (!v.ok.distribution_company_id && body.carrier_name) {
        const c = isMxCarrier(body.carrier_name) ? (await carriersList().catch(() => [])).find((x) => ckey(x.name) === ckey(body.carrier_name)) : null;
        if (!c || !c.id) return json(res, 400, { error: 'No encontré el ID de la transportadora ' + String(body.carrier_name).slice(0, 30) + ' en Dropi. Elija «Automática» o cotice para obtener su ID.' });
        v.ok.distribution_company_id = c.id;
      }
      const o = v.ok, demo = DEMO() && !process.env[S().tokenVar];
      const hash = crypto.createHash('sha256').update([o.phone, o.state, o.products.map((p) => p.id + ':' + (p.variation_id || 0) + ':' + p.quantity).join(',')].join('|')).digest('hex').slice(0, 24);
      const dup = hist.find((h) => h.hash === hash && Date.now() - h.ts < 180000);
      if (dup && !body.forzar) return json(res, 409, { error: 'Ya se envió un pedido igual hace menos de 3 minutos (mismo teléfono, estado y productos).', duplicado: true, id: dup.id });
      const entry = { id: null, ts: Date.now(), fecha: new Date().toISOString().slice(0, 16).replace('T', ' '), hash, estado: o.state, items: o.items, total: o.total, rate: o.rate_type, demo, status: 'enviando' };
      hist.unshift(entry); const save = () => store.set('settings', key('ordenes'), hist.slice(0, 200));
      await save(); // se registra ANTES de enviar: si falla la red, un reintento rapido se detecta como posible duplicado
      try {
        if (demo) entry.id = 'DEMO-' + Date.now().toString().slice(-6);
        else {
          const j = await dropi(ORDER_PATH(), { method: 'POST', body: buildOrderPayload(o) });
          if (j && (j.isSuccess === false || j.success === false)) throw Object.assign(new Error('Dropi rechazó el pedido: ' + String(j.message || 'sin detalle').slice(0, 300)), { code: 422, status: 422 });
          const d = (j && (j.objects || j.data)) || j || {};
          entry.id = String(d.id ?? d.order_id ?? j.id ?? '') || null;
        }
        entry.status = 'creado'; S().cache = { ts: 0, data: null }; await save();
        const { hash: _h, ...pub } = entry; return json(res, 200, { ok: true, orden: pub });
      } catch (e) {
        if (e.status && e.status < 500) { hist.splice(hist.indexOf(entry), 1); await save(); return json(res, e.code === 422 ? 422 : 502, { error: e.message, rechazado: true }); }
        entry.status = 'incierto'; await save();
        return json(res, 502, { error: (e.message || 'Error de red') + '. No se pudo confirmar si Dropi creó el pedido: revíselo en Resumen antes de reenviar.', incierto: true });
      }
    }
    if (a === 'crearestado') { // estado REAL en Dropi de los pedidos subidos desde VELTRIX (se consulta en vivo, sin caché)
      const hist = await store.get('settings', key('ordenes'), []);
      const ids = hist.filter((h) => h.id && !h.demo && h.status !== 'enviando').map((h) => String(h.id)).slice(0, 100);
      const found = new Map(); let error = '';
      if (ids.length && !(DEMO() && !process.env[S().tokenVar])) {
        try {
          for (let start = 0; start < 300 && found.size < ids.length; start += PAGE) {
            const page = rows(await dropi(`/integrations/orders/myorders?result_number=${PAGE}&start=${start}`));
            for (const o of page) if (ids.includes(String(o.id))) found.set(String(o.id), o);
            if (page.length < PAGE) break;
          }
        } catch (e) { error = e.message; }
        if (found.size < ids.length && S().cache.data) for (const o of S().cache.data) if (ids.includes(String(o.id)) && !found.has(String(o.id))) found.set(String(o.id), o);
      }
      return json(res, 200, { ts: Date.now(), error: error || undefined, estados: ids.map((id) => { const o = found.get(id); if (!o) return { id, estado: null }; const x = slim(o); return { id, estado: x.estado || 'SIN ESTADO', grupo: x.grupo, guia: x.guia, transp: x.transp, mov: x.mov }; }) });
    }
    if (a === 'ordenaccion') { // cancelar, confirmar o editar un pedido subido desde VELTRIX
      if (req.method !== 'POST') return json(res, 405, { error: 'Método no permitido' });
      const id = String(body.id || '').slice(0, 40), ac = String(body.accion || '');
      const hist = await store.get('settings', key('ordenes'), []);
      let e = hist.find((h) => h.id && String(h.id) === id), enDropi = false;
      if (!e) { try { enDropi = (await allOrders()).some((o) => String(o.id) === id); } catch (er) { enDropi = false; } if (!enDropi) return json(res, 404, { error: 'No encuentro ese pedido en el historial ni en Dropi' }); e = { id, ts: Date.now() }; hist.unshift(e); }
      let payload;
      if (ac === 'cancelar') payload = { status: 'CANCELADO' };
      else if (ac === 'confirmar') payload = { status: 'PENDIENTE' };
      else if (ac === 'editar') {
        const c = body.campos || {}; payload = {};
        for (const [k, n] of [['name', 60], ['surname', 60], ['phone', 15], ['dir', 200], ['colonia', 80], ['zip_code', 5], ['notes', 300], ['client_email', 100]]) { const v = String(c[k] ?? '').trim().slice(0, n); if (v) payload[k] = k === 'phone' ? v.replace(/\D/g, '').slice(-10) : k === 'zip_code' ? v.replace(/\D/g, '').slice(0, 5) : v; }
        if (payload.phone && payload.phone.length !== 10) return json(res, 400, { error: 'Teléfono: 10 dígitos' });
        if (payload.zip_code && payload.zip_code.length !== 5) return json(res, 400, { error: 'Código postal: 5 dígitos' });
        if (payload.client_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(payload.client_email)) return json(res, 400, { error: 'Correo inválido' });
        if (!Object.keys(payload).length) return json(res, 400, { error: 'No hay nada que cambiar' });
      } else return json(res, 400, { error: 'Acción no válida' });
      const demo = DEMO() && !process.env[S().tokenVar];
      try {
        if (!demo) {
          const j = await dropi((process.env.DROPI_ORDER_UPDATE_PATH || '/integrations/orders/myorders') + '/' + encodeURIComponent(id), { method: 'PUT', body: payload });
          if (j && (j.isSuccess === false || j.success === false)) throw Object.assign(new Error('Dropi rechazó el cambio: ' + String(j.message || 'sin detalle').slice(0, 300)), { code: 422 });
        }
      } catch (er) { return json(res, er.code === 429 ? 429 : 422, { error: er.message }); }
      e.accion = ac; e.accionTs = Date.now(); if (ac === 'cancelar') e.status = 'cancelado'; await store.set('settings', key('ordenes'), hist.slice(0, 200)); S().cache = { ts: 0, data: null };
      return json(res, 200, { ok: true, accion: ac, demo });
    }
    if (a === 'enlazar') { // enlaza un producto vendido con su ID de Dropi: su costo se usa en cada pedido
      const cur = await store.get('settings', key('enlaces'), {}), k = norm(body.nombre).slice(0, 300);
      if (req.method !== 'POST') return json(res, 200, { enlaces: cur });
      if (!k) return json(res, 400, { error: 'Falta el producto' });
      if (body.quitar) { delete cur[k]; await store.set('settings', key('enlaces'), cur); return json(res, 200, { enlaces: cur }); }
      const pid = Number(body.id);
      if (!(Number.isInteger(pid) && pid >= 1)) return json(res, 400, { error: 'El ID del producto debe ser un número' });
      let pr = null;
      if (DEMO() && !process.env[S().tokenVar]) pr = mock.products('').find((p) => Number(p.id) === pid) || null;
      else {
        // mismo camino que "Subir pedido" (catálogo de Dropi); si no aparece, el detalle del producto
        try { pr = rows(await dropi('/integrations/products/index', { method: 'POST', body: { keywords: String(pid), pageSize: 20, startData: 0, no_count: true } })).find((p) => Number(p.id) === pid) || null; } catch (e) { pr = null; }
        if (!pr) { try { const r = await dropi('/integrations/products/v2/' + pid); pr = (r && (r.objects || r.data || r.object)) || null; if (Array.isArray(pr)) pr = pr[0] || null; if (pr && pr.id == null) pr = { ...pr, id: pid }; } catch (e) { pr = null; } }
      }
      if (!pr) return json(res, 404, { error: 'No se encontró el producto ' + pid + ' en Dropi' });
      const vcost = {}; for (const v of pr.variations || []) { const c = num(v.sale_price ?? v.supplier_price); if (c > 0 && v.id != null) vcost[String(v.id)] = c; }
      const base = [num(pr.sale_price), num(pr.supplier_price), num(pr.cost), num(pr.price)].find((x) => x > 0) || Math.min(...Object.values(vcost), Infinity);
      const costo = Number.isFinite(base) ? base : 0;
      if (!(costo > 0)) return json(res, 422, { error: 'El producto ' + pid + ' no trae costo en Dropi' });
      cur[k] = { id: pid, nombre: String(pr.name || '').slice(0, 120), costo, vars: vcost, ts: Date.now() };
      await store.set('settings', key('enlaces'), cur);
      return json(res, 200, { enlaces: cur, enlace: cur[k] });
    }
    if (a === 'colores') { // color personalizado por estado (por cuenta)
      const cur = await store.get('settings', key('colores'), {});
      if (req.method === 'POST') {
        const k = norm(body.estado).slice(0, 80);
        if (!k) return json(res, 400, { error: 'Falta el estado' });
        if (['e-ok', 'e-ruta', 'e-pend', 'e-inv', 'e-ofi', 'e-nov', 'e-devt', 'e-dev', 'e-can'].includes(body.cls)) cur[k] = body.cls; else delete cur[k];
        await store.set('settings', key('colores'), cur);
      }
      return json(res, 200, { colores: cur });
    }
    if (a === 'pagos') { // entregados marcados como ya pagados (manual)
      const pg = await store.get('settings', key('pagos'), {});
      if (req.method === 'POST') {
        for (const id of (Array.isArray(body.ids) ? body.ids : []).slice(0, 500)) { if (body.pagado) pg[String(id)] = Date.now(); else delete pg[String(id)]; }
        await store.set('settings', key('pagos'), pg);
      }
      return json(res, 200, { pagados: pg });
    }
    if (a === 'carrestados') { // estados propios de una transportadora: los conocidos de Dropi + todos los que aparecen en SUS pedidos
      const t = norm(q.t); if (!t) return json(res, 400, { error: 'Falta la transportadora' });
      const mine = (await allOrders()).filter((o) => norm(o.distribution_company?.name || '') === t);
      const seen = new Map();
      for (const o of mine) for (const m of new Set([strOf(o.status), ...movs(o).filter((x) => !x.creado).map((x) => x.texto)].filter(Boolean))) seen.set(norm(m), { estado: m, n: (seen.get(norm(m))?.n || 0) + 1 });
      const base = FLUJOS[t] || FLUJO_GENERAL, known = new Set([...base.ok, ...base.desvio].map(norm));
      const mk = (arr) => arr.map((e) => ({ estado: e, n: seen.get(norm(e))?.n || 0 }));
      const otros = [...seen.entries()].filter(([k]) => !known.has(k)).map(([, v]) => v).sort((a, b) => b.n - a.n).slice(0, 40);
      return json(res, 200, { transportadora: q.t, pedidos: mine.length, propio: !!FLUJOS[t], flujo: mk(base.ok), desvios: mk(base.desvio), otros });
    }
    if (a === 'rastreo') {
      const term = String(q.q || '').trim().toLowerCase();
      if (term.length < 3) return json(res, 400, { error: 'Escriba al menos 3 caracteres' });
      const hit = (await allOrders()).filter((o) => [o.id, o.shipping_guide, o.phone, o.name, o.surname].join(' ').toLowerCase().includes(term)).slice(0, 20);
      return json(res, 200, { resultados: hit.map((o) => ({ ...slim(o), movs: movs(o) })) });
    }

    if (a === 'semaforo') {
      const all = await allOrders(q.fresh === '1'), ctx = semCtx(all);
      if (q.tel !== undefined) { // evaluacion de un pedido que aun no existe (pantalla Subir pedido)
        const tel = String(q.tel || '').replace(/\D/g, '').slice(0, 15);
        return json(res, 200, evaluar({ id: 'nuevo', tel, dir: String(q.dir || '').slice(0, 200), depto: String(q.depto || '').slice(0, 60), pago: q.rate === 'SIN RECAUDO' ? 'SIN RECAUDO' : 'CON RECAUDO', ts: Date.now(), sig: String(q.sig || '').replace(/[^\d,]/g, '').split(',').filter(Boolean).sort().join(',') }, ctx));
      }
      const items = all.filter((o) => slim(o).sinDespachar).map((o) => {
        const p = slim(o), ev = evaluar({ id: p.id, tel: p.tel, dir: p.dir, depto: p.depto, pago: o.rate_type || '', ts: Date.parse(o.created_at) || 0, sig: sigOf(o) }, ctx);
        return { id: p.id, fecha: p.fecha, ciudad: p.ciudad, depto: p.depto, cliente: p.cliente, tel: p.tel, estadoDropi: p.estado, total: p.total, ...ev };
      }).sort((x, y) => ['frenado', 'confirmar', 'despacha'].indexOf(x.estado) - ['frenado', 'confirmar', 'despacha'].indexOf(y.estado) || y.id - x.id).slice(0, 150);
      const cnt = (k) => items.filter((x) => x.estado === k).length;
      return json(res, 200, { items, resumen: { total: items.length, despacha: cnt('despacha'), confirmar: cnt('confirmar'), frenado: cnt('frenado') } });
    }
    if (a === 'oficina') { // pedidos en la oficina de la transportadora (sin filtro de periodo)
      const all = await allOrders(q.fresh === '1');
      const items = all.map(slim).filter((p) => p.ofi).sort((x, y) => y.diasOfi - x.diasOfi).slice(0, 500);
      return json(res, 200, { items, notas: await store.get('settings', key('gest'), {}), ms: Date.now() - t0, cache: new Date(S().cache.ts).toISOString() });
    }
    if (a === 'alertas') { // pedidos sin despachar por proveedor (sin filtro de periodo)
      const items = (await allOrders()).map(slim).filter((p) => p.sinDespachar)
        .map((p) => ({ id: p.id, prov: p.prov, dias: p.dias, estado: p.estado, cliente: p.cliente, guia: p.guia, transp: p.transp, prod: p.prod }))
        .sort((x, y) => y.dias - x.dias).slice(0, 500);
      return json(res, 200, { items });
    }

    // Todo lo demas parte de los pedidos
    const list = inPeriod(await allOrders(q.fresh === '1'), q.d || '30');
    const meta = S().meta;
    if (a === 'data') {
      const b = build(list);
      return json(res, 200, { cuenta: S().n, mon: meta.mon, ...b, pedidos: list.map(slim).sort((x, y) => y.fecha.localeCompare(x.fecha)).slice(0, 500), cache: new Date(S().cache.ts).toISOString(), ms: Date.now() - t0 });
    }
    if (a === 'prov') return json(res, 200, { proveedores: proveedores(list) });
    if (a === 'huella') return json(res, 200, q.tel ? { perfil: huella(list, q.tel) } : { clientes: huella(list) });
    if (a === 'gest') {
      let notas = await store.get('settings', key('gest'), {});
      if (req.method === 'POST') {
        if (!body.id) return json(res, 400, { error: 'Falta id' });
        notas[String(body.id)] = { estado: String(body.estado || 'pendiente').slice(0, 20), nota: String(body.nota || '').slice(0, 300), fecha: /^\d{4}-\d{2}-\d{2}$/.test(body.fecha || '') ? body.fecha : '', ts: Date.now() };
        await store.set('settings', key('gest'), notas);
      }
      const items = list.map(slim).filter((p) => p.grupo === 'novedad' || p.grupo === 'devolucion').sort((x, y) => y.fecha.localeCompare(x.fecha)).slice(0, 300);
      return json(res, 200, { items, notas });
    }
    return json(res, 404, { error: 'Acción desconocida' });
  } catch (e) {
    return json(res, e.code || 500, { error: e.message || 'Error' });
  }
}

async function handle(req, res) {
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const c = CTAS[Number(q.c)] ? Number(q.c) : 1;
  return als.run(CTAS[c], () => route(req, res, q));
}

module.exports = { handle, build, groupOf, CTAS, META, buildOrderPayload, parseQuote, evaluar, semCtx };
