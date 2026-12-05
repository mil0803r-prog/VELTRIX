// Meta Ads: lee TODAS las cuentas publicitarias del token (o las de META_AD_ACCOUNT_ID) con la API Graph de Meta.
// Variables de Vercel: META_ACCESS_TOKEN (obligatoria, permiso ads_read), META_AD_ACCOUNT_ID (opcional, por defecto la cuenta mx),
// META_API_VERSION (opcional). El token nunca sale al navegador y la cuenta NO se puede cambiar desde la URL.
const DEFAULT_ACC = '1426099046336722'; // «ERICK LANZADOR mx»: por ahora la cuenta fija; pon META_AD_ACCOUNT_ID para cambiarla (vacía = todas las del token)
const ACCOUNT = () => String(process.env.META_AD_ACCOUNT_ID || '1426099046336722').replace(/\D/g, '');
const TOKEN = () => process.env.META_ACCESS_TOKEN || '';
const VERSION = () => process.env.META_API_VERSION || 'v23.0';
const BASE = () => (process.env.META_GRAPH_BASE || 'https://graph.facebook.com').replace(/\/$/, '');
const DEMO = () => !!process.env.VELTRIX_DEMO && !TOKEN();

const PRESETS = ['today', 'yesterday', 'last_3d', 'last_7d', 'last_14d', 'last_30d', 'this_month', 'last_month', 'last_90d'];
const LEVELS = { campaign: 'campaign', adset: 'adset', ad: 'ad' };
const FIELDS = 'spend,impressions,reach,clicks,inline_link_clicks,ctr,cpc,cpm,frequency,actions,action_values';

function rango(q) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.desde || '') && /^\d{4}-\d{2}-\d{2}$/.test(q.hasta || '') && q.desde <= q.hasta)
    return { time_range: JSON.stringify({ since: q.desde, until: q.hasta }), clave: q.desde + '_' + q.hasta };
  const p = PRESETS.includes(q.p) ? q.p : 'last_7d';
  return { date_preset: p, clave: p };
}

// ---- llamada a Graph con caché corta y paginación ----
const cache = new Map();
async function graph(path, params, { paginas = 1, ttl = 0 } = {}) {
  const t = TOKEN(); if (!t) throw Object.assign(new Error('Falta META_ACCESS_TOKEN'), { code: 503, sinMeta: true });
  const key = t + path + JSON.stringify(params) + paginas;
  const hit = cache.get(key); if (hit && Date.now() - hit.ts < ttl) return hit.data;
  let url = `${BASE()}/${VERSION()}/${path}?` + new URLSearchParams({ ...params, access_token: t }), out = [], last = null;
  for (let i = 0; i < paginas && url; i++) {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) {
      const m = (j.error && j.error.message) || 'HTTP ' + r.status;
      const e = new Error('Meta respondió: ' + String(m).replace(t, '***').slice(0, 300)); e.code = r.status === 401 || (j.error && j.error.code === 190) ? 401 : 502; e.meta = true; throw e;
    }
    last = j; if (Array.isArray(j.data)) out = out.concat(j.data); else out = j;
    url = j.paging && j.paging.next && Array.isArray(j.data) ? j.paging.next : null;
  }
  void last;
  if (cache.size > 200) cache.clear();
  cache.set(key, { ts: Date.now(), data: out }); return out;
}

// ---- helpers de métricas ----
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const act = (list, tipos) => { for (const t of tipos) { const a = (list || []).find((x) => x.action_type === t); if (a) return num(a.value); } return 0; };
const T = {
  compras: ['omni_purchase', 'offsite_conversion.fb_pixel_purchase', 'purchase'],
  carrito: ['omni_add_to_cart', 'offsite_conversion.fb_pixel_add_to_cart', 'add_to_cart'],
  checkout: ['omni_initiated_checkout', 'offsite_conversion.fb_pixel_initiate_checkout', 'initiate_checkout'],
  lpv: ['landing_page_view', 'omni_landing_page_view'],
  vc: ['omni_view_content', 'offsite_conversion.fb_pixel_view_content', 'view_content'],
  msg: ['onsite_conversion.messaging_conversation_started_7d', 'onsite_conversion.total_messaging_connection'],
  lead: ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead'],
  link: ['link_click'],
};
const r2 = (x) => Math.round(x * 100) / 100;

function fila(i) {
  const spend = num(i.spend), imp = num(i.impressions), clicks = num(i.clicks), link = num(i.inline_link_clicks) || act(i.actions, T.link);
  const compras = act(i.actions, T.compras), valor = act(i.action_values, T.compras), msg = act(i.actions, T.msg), leads = act(i.actions, T.lead);
  return {
    gasto: r2(spend), impresiones: imp, alcance: num(i.reach), clics: clicks, clicsEnlace: link,
    ctr: imp ? r2((link / imp) * 100) : 0, cpc: link ? r2(spend / link) : 0, cpm: imp ? r2((spend / imp) * 1000) : 0, frecuencia: num(i.frequency),
    vistasPagina: act(i.actions, T.lpv), contenido: act(i.actions, T.vc), carrito: act(i.actions, T.carrito), checkout: act(i.actions, T.checkout),
    compras, valorCompras: r2(valor), roas: spend && valor ? r2(valor / spend) : 0, cpa: compras ? r2(spend / compras) : 0,
    conversaciones: msg, costoConversacion: msg ? r2(spend / msg) : 0, leads, costoLead: leads ? r2(spend / leads) : 0,
  };
}
// "Resultado" principal de una campaña según su objetivo (igual que Ads Manager)
function resultado(f, objetivo) {
  const o = String(objetivo || '');
  if (/SALES|CONVERSIONS|PRODUCT_CATALOG/.test(o) && f.compras) return { n: f.compras, tipo: 'compras' };
  if (/LEADS/.test(o)) return { n: f.leads || f.conversaciones, tipo: f.leads ? 'clientes potenciales' : 'conversaciones' };
  if (/ENGAGEMENT|MESSAGES/.test(o) && f.conversaciones) return { n: f.conversaciones, tipo: 'conversaciones' };
  if (f.compras) return { n: f.compras, tipo: 'compras' };
  if (f.conversaciones) return { n: f.conversaciones, tipo: 'conversaciones' };
  if (f.leads) return { n: f.leads, tipo: 'clientes potenciales' };
  return { n: f.clicsEnlace, tipo: 'clics en enlace' };
}

// ---- varias cuentas ----
// Sin META_AD_ACCOUNT_ID se leen TODAS las cuentas publicitarias que el token puede ver (/me/adaccounts); con la variable
// (una o varias separadas por coma) solo esas. Solo lectura (ads_read). El token nunca sale al navegador.
const store = require('./_store');
const MONEY = ['gasto', 'cpc', 'cpm', 'valorCompras', 'cpa', 'costoConversacion', 'costoLead', 'costoResultado', 'presupuestoDia', 'presupuestoTotal'];
const ADD = ['gasto', 'impresiones', 'alcance', 'clics', 'clicsEnlace', 'vistasPagina', 'contenido', 'carrito', 'checkout', 'compras', 'valorCompras', 'conversaciones', 'leads'];
async function listaCuentas() {
  const env = String(process.env.META_AD_ACCOUNT_ID === undefined ? DEFAULT_ACC : process.env.META_AD_ACCOUNT_ID).split(',').map((x) => x.replace(/\D/g, '')).filter(Boolean);
  const F = 'account_id,name,currency,account_status,timezone_name,amount_spent,balance';
  const map = (c, id) => ({ id: String(c.account_id || id), nombre: c.name, moneda: c.currency, st: c.account_status, zona: c.timezone_name, gastoTotal: num(c.amount_spent) / 100, saldo: num(c.balance) / 100 });
  // con META_AD_ACCOUNT_ID se pide cada cuenta directo (no depende de la lista del token)
  if (env.length) return Promise.all(env.map(async (id) => map(await graph('act_' + id, { fields: F }, { ttl: 3600000 }), id)));
  const j = await graph('me/adaccounts', { fields: F, limit: 100 }, { paginas: 3, ttl: 3600000 });
  return (Array.isArray(j) ? j : []).map(map);
}
const ESTADO = { 1: 'Activa', 2: 'Deshabilitada', 3: 'Con pago pendiente', 7: 'En revisión de riesgo', 8: 'En período de gracia', 9: 'En período de gracia', 100: 'Cierre pendiente', 101: 'Cerrada', 201: 'Cerrada', 202: 'Cerrada' };
let PEN = 0.2; // soles por peso mexicano (se lee del panel); todo se muestra en MXN cuando hay varias cuentas
async function fx() { try { PEN = Number(await store.get('settings', 'fxpen', 0.2)) || 0.2; } catch (e) { /* queda el último */ } }
const factor = (mo) => (mo === 'PEN' ? 1 / PEN : 1);
const conv = (o, k) => { const r = { ...o }; for (const m of MONEY) if (typeof r[m] === 'number') r[m] = r2(r[m] * k); return r; };
function sumar(list) {
  const t = {}; for (const k of ADD) t[k] = list.reduce((a, f) => a + (f[k] || 0), 0);
  t.gasto = r2(t.gasto); t.valorCompras = r2(t.valorCompras);
  t.ctr = t.impresiones ? r2((t.clicsEnlace / t.impresiones) * 100) : 0; t.cpc = t.clicsEnlace ? r2(t.gasto / t.clicsEnlace) : 0; t.cpm = t.impresiones ? r2((t.gasto / t.impresiones) * 1000) : 0;
  t.frecuencia = t.alcance ? r2(t.impresiones / t.alcance) : 0; t.roas = t.gasto && t.valorCompras ? r2(t.valorCompras / t.gasto) : 0; t.cpa = t.compras ? r2(t.gasto / t.compras) : 0;
  t.costoConversacion = t.conversaciones ? r2(t.gasto / t.conversaciones) : 0; t.costoLead = t.leads ? r2(t.gasto / t.leads) : 0; return t;
}
// elige las cuentas pedidas (q.cta = id o «all») y corre fn en cada una; devuelve [{cu, r}]
async function porCuentas(q, fn) {
  await fx(); const todas = await listaCuentas(); if (!todas.length) throw Object.assign(new Error('El token no ve ninguna cuenta publicitaria: asígnalas al usuario del sistema con permiso «Ver rendimiento» (Configuración del negocio → Usuarios del sistema → Asignar activos) o pon su ID en META_AD_ACCOUNT_ID.'), { code: 404 });
  const id = String(q.cta || '').replace(/\D/g, ''), sel = todas.filter((c) => c.id === id);
  const use = sel.length ? sel : todas.slice(0, 1); // nunca se mezclan cuentas: una sola a la vez (la primera si no se elige)
  const multi = false, out = [];
  for (let i = 0; i < use.length; i += 4) out.push(...await Promise.all(use.slice(i, i + 4).map(async (cu) => ({ cu, r: await fn(cu.id) }))));
  return { todas, use, multi, out, k: (cu) => (multi ? factor(cu.moneda) : 1) };
}

async function cuenta(q) {
  const P = await porCuentas(q, async () => null), un = P.use.length === 1 ? P.use[0] : null;
  const lista = P.todas.map((c) => ({ id: c.id, nombre: c.nombre, moneda: c.moneda, estado: ESTADO[c.st] || String(c.st), activa: c.st === 1 }));
  const k = (c) => (P.multi ? factor(c.moneda) : 1);
  return {
    id: un ? un.id : 'all', nombre: un ? un.nombre : 'Todas las cuentas (' + P.use.length + ')', moneda: P.multi ? 'MXN' : un.moneda,
    estado: un ? (ESTADO[un.st] || String(un.st)) : P.use.some((c) => c.st === 1) ? 'Activa' : 'Sin cuentas activas', activa: P.use.some((c) => c.st === 1),
    zona: un ? un.zona : '', gastoTotal: r2(P.use.reduce((a, c) => a + c.gastoTotal * k(c), 0)), saldo: r2(P.use.reduce((a, c) => a + c.saldo * k(c), 0)), cuentas: lista, seleccion: un ? un.id : 'all',
  };
}

const rgp = (rg) => (rg.date_preset ? { date_preset: rg.date_preset } : { time_range: rg.time_range });
async function resumen(q) {
  const rg = rgp(rango(q)), base = { level: 'account', fields: FIELDS, ...rg };
  const P = await porCuentas(q, async (id) => {
    const [tot, dia] = await Promise.all([graph(`act_${id}/insights`, base), graph(`act_${id}/insights`, { ...base, time_increment: 1, limit: 100 }, { paginas: 2 })]);
    return { t: fila(tot[0] || {}), d: dia.map((d) => ({ fecha: d.date_start, ...fila(d) })) };
  });
  const tot = sumar(P.out.map(({ cu, r }) => conv(r.t, P.k(cu)))), por = new Map();
  for (const { cu, r } of P.out) for (const d of r.d) { const l = por.get(d.fecha) || []; l.push(conv(d, P.k(cu))); por.set(d.fecha, l); }
  return { rango: rango(q).clave, totales: tot, dias: [...por].map(([fecha, l]) => ({ fecha, ...sumar(l) })).sort((a, b) => a.fecha.localeCompare(b.fecha)), cuentas: P.use.length };
}

async function niveles(q) {
  const lvl = LEVELS[q.nivel] || 'campaign', rg = rgp(rango(q));
  const idf = lvl + '_id', nmf = lvl + '_name';
  const objf = lvl === 'campaign' ? 'id,name,effective_status,objective,daily_budget,lifetime_budget,start_time'
    : lvl === 'adset' ? 'id,name,effective_status,campaign_id,daily_budget,lifetime_budget,optimization_goal'
      : 'id,name,effective_status,adset_id,campaign_id';
  const edge = { campaign: 'campaigns', adset: 'adsets', ad: 'ads' }[lvl];
  const P = await porCuentas(q, async (id) => {
    const [ins, objs, camps] = await Promise.all([
      graph(`act_${id}/insights`, { level: lvl, fields: `${idf},${nmf},campaign_name,${FIELDS}`, ...rg, limit: 200 }, { paginas: 25 }),
      graph(`act_${id}/${edge}`, { fields: objf, limit: 200 }, { paginas: 25 }),
      lvl === 'campaign' ? Promise.resolve([]) : graph(`act_${id}/campaigns`, { fields: 'id,name,objective', limit: 200 }, { paginas: 10 }),
    ]);
    return { ins, objs, camps };
  });
  const rows = [];
  for (const { cu, r } of P.out) {
    const im = new Map(r.ins.map((x) => [String(x[idf]), x])), cm = new Map(r.camps.map((c) => [String(c.id), c]));
    for (const o of r.objs) {
      const i = im.get(String(o.id)) || {}, f = conv(fila(i), P.k(cu));
      const camp = lvl === 'campaign' ? o : cm.get(String(o.campaign_id)) || {};
      const res = resultado(f, camp.objective);
      rows.push({
        id: String(o.id), cuenta: P.multi ? cu.nombre : undefined, nombre: o.name || i[nmf] || '', estado: o.effective_status || '', campana: lvl === 'campaign' ? undefined : (camp.name || i.campaign_name || ''),
        objetivo: camp.objective || '', presupuestoDia: o.daily_budget ? r2(num(o.daily_budget) / 100 * P.k(cu)) : null, presupuestoTotal: o.lifetime_budget ? r2(num(o.lifetime_budget) / 100 * P.k(cu)) : null,
        ...f, resultados: res.n, tipoResultado: res.tipo, costoResultado: res.n ? r2(f.gasto / res.n) : 0,
      });
    }
  }
  return { nivel: lvl, rango: rango(q).clave, filas: rows };
}

async function regiones(q) {
  const rg = rgp(rango(q));
  const P = await porCuentas(q, (id) => graph(`act_${id}/insights`, { level: 'account', breakdowns: 'region', fields: FIELDS, ...rg, limit: 100 }, { paginas: 3 }));
  const por = new Map();
  for (const { cu, r } of P.out) for (const x of r) { const l = por.get(x.region) || []; l.push(conv(fila(x), P.k(cu))); por.set(x.region, l); }
  return { rango: rango(q).clave, filas: [...por].map(([region, l]) => ({ region, ...sumar(l) })).sort((a, b) => b.gasto - a.gasto) };
}

// ---- demo (solo con VELTRIX_DEMO y sin token) ----
function demo(a, q) {
  const seed = (s) => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 9973; return h; };
  const mk = (s, k = 1) => { const r = seed(s); const gasto = r2((20 + (r % 90)) * k), imp = Math.round(gasto * (110 + (r % 60))), link = Math.round(imp * (0.018 + (r % 7) / 1000)); const msg = Math.round(gasto / (3 + (r % 5))), compras = r % 3 ? Math.round(msg * 0.35) : 0;
    return { gasto, impresiones: imp, alcance: Math.round(imp * 0.78), clics: Math.round(link * 1.6), clicsEnlace: link, ctr: r2((link / imp) * 100), cpc: r2(gasto / link), cpm: r2((gasto / imp) * 1000), frecuencia: r2(1.1 + (r % 8) / 10), vistasPagina: Math.round(link * 0.7), contenido: Math.round(link * 0.6), carrito: Math.round(link * 0.09), checkout: Math.round(link * 0.05), compras, valorCompras: r2(compras * 349), roas: compras ? r2(compras * 349 / gasto) : 0, cpa: compras ? r2(gasto / compras) : 0, conversaciones: msg, costoConversacion: msg ? r2(gasto / msg) : 0, leads: 0, costoLead: 0 }; };
  if (a === 'metacuenta') return { id: ACCOUNT(), nombre: 'ERICK LANZADOR mx', moneda: 'PEN', estado: 'Activa', activa: true, zona: 'America/Lima', gastoTotal: 842.3, saldo: 0, demo: true };
  if (a === 'meta') { const dias = []; for (let i = 6; i >= 0; i--) { const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10); dias.push({ fecha: d, ...mk(d) }); }
    const sum = (k) => r2(dias.reduce((s, d) => s + d[k], 0)), t = { ...mk('tot', 7) }; ['gasto', 'impresiones', 'clicsEnlace', 'carrito', 'checkout', 'compras', 'valorCompras', 'conversaciones', 'vistasPagina', 'contenido', 'alcance', 'clics'].forEach((k) => { t[k] = sum(k); });
    t.ctr = r2((t.clicsEnlace / t.impresiones) * 100); t.cpc = r2(t.gasto / t.clicsEnlace); t.cpm = r2((t.gasto / t.impresiones) * 1000); t.roas = t.valorCompras && t.gasto ? r2(t.valorCompras / t.gasto) : 0; t.cpa = t.compras ? r2(t.gasto / t.compras) : 0; t.costoConversacion = t.conversaciones ? r2(t.gasto / t.conversaciones) : 0;
    return { rango: q.p || 'last_7d', totales: t, dias, demo: true }; }
  if (a === 'metaniveles') { const L = q.nivel === 'ad' ? ['Video 1 testimonio', 'Video 2 problema', 'Imagen oferta'] : q.nivel === 'adset' ? ['Abierto MX 25-55', 'Intereses mascotas', 'Lookalike compradores'] : ['TST COLLAR | INTERACCION WHATSAPP MX', 'VENTAS COLLAR | CBO', 'RETARGETING 7D'];
    return { nivel: q.nivel || 'campaign', rango: q.p || 'last_7d', demo: true, filas: L.map((n, i) => { const f = mk(n + i); const res = resultado(f, i === 1 ? 'OUTCOME_SALES' : 'OUTCOME_ENGAGEMENT'); return { id: 'd' + i, nombre: n, estado: i === 2 ? 'PAUSED' : 'ACTIVE', campana: q.nivel && q.nivel !== 'campaign' ? 'TST COLLAR | INTERACCION WHATSAPP MX' : undefined, objetivo: i === 1 ? 'OUTCOME_SALES' : 'OUTCOME_ENGAGEMENT', presupuestoDia: 25 + i * 10, presupuestoTotal: null, ...f, resultados: res.n, tipoResultado: res.tipo, costoResultado: res.n ? r2(f.gasto / res.n) : 0 }; }) }; }
  if (a === 'metareg') return { rango: q.p || 'last_7d', demo: true, filas: ['Mexico City', 'State of Mexico', 'Jalisco', 'Nuevo León', 'Puebla'].map((r, i) => ({ region: r, ...mk(r, 3 - i * 0.4) })) };
  return null;
}

// Actualización controlada: lo último que se leyó queda guardado y se muestra siempre (también al recargar la página).
// Solo el botón Actualizar (q.fresh=1) vuelve a consultar a Meta, y como mucho una vez cada 2 minutos.
const MIN = 120000;
async function handle(q) {
  const a = q.a;
  if (!/^meta(cuenta|niveles|reg)?$/.test(a)) return null;
  if (!TOKEN()) {
    if (DEMO()) return demo(a, q);
    const sn = desdeSnap(a, q); if (sn) return sn;
    return { error: 'Meta Ads necesita la variable META_ACCESS_TOKEN en Vercel (token con permiso ads_read) y redesplegar.', code: 503, sinMeta: true };
  }
  const key = require('crypto').createHash('sha256').update(TOKEN() + '|' + String(process.env.META_AD_ACCOUNT_ID === undefined ? DEFAULT_ACC : process.env.META_AD_ACCOUNT_ID)).digest('hex').slice(0, 8) + '|' + a + '|' + JSON.stringify({ p: q.p || '', d: q.desde || '', h: q.hasta || '', n: q.nivel || '', c: String(q.cta || '') }), col = 'metacache';
  let hit = null; try { hit = await store.get(col, key, null); } catch (e) { /* sin caché */ }
  const edad = hit ? Date.now() - hit.ts : Infinity, quiere = String(q.fresh) === '1';
  if (hit && (!quiere || edad < MIN)) return { ...hit.data, actualizado: hit.ts, proxima: hit.ts + MIN, esperar: quiere ? Math.ceil((MIN - edad) / 1000) : 0 };
  try {
    const data = a === 'metacuenta' ? await cuenta(q) : a === 'meta' ? await resumen(q) : a === 'metaniveles' ? await niveles(q) : await regiones(q);
    const ts = Date.now(); try { await store.set(col, key, { ts, data }); } catch (e) { /* sin caché */ }
    return { ...data, actualizado: ts, proxima: ts + MIN, esperar: 0 };
  } catch (e) {
    if (hit) return { ...hit.data, actualizado: hit.ts, proxima: hit.ts + MIN, esperar: 0, aviso: 'No se pudo actualizar (' + e.message + '). Se muestra lo último guardado.' };
    return { error: e.message, code: e.code && e.code >= 400 ? e.code : 502 };
  }
}

// ---- instantánea (sin token): datos reales de la cuenta mx guardados en data/meta-mx.json ----
let SNAP;
function snap() { if (SNAP !== undefined) return SNAP; try { SNAP = JSON.parse(require('fs').readFileSync(require('path').join(process.cwd(), 'data', 'meta-mx.json'), 'utf8')); } catch (e) { SNAP = null; } return SNAP; }
function desdeSnap(a, q) {
  const s = snap(); if (!s) return null;
  const nota = { instantanea: s.generado, rangoFijo: 'Histórico completo de la cuenta (copia del ' + s.generado + '); con META_ACCESS_TOKEN se actualiza en vivo y se puede elegir el período.' };
  if (a === 'metacuenta') return { ...s.cuenta, zona: s.cuenta.zona || '', ...nota };
  if (a === 'meta') return { ...s.resumen, ...nota };
  if (a === 'metaniveles') return { nivel: LEVELS[q.nivel] || 'campaign', rango: s.rango, filas: s.niveles[LEVELS[q.nivel] || 'campaign'] || [], ...nota };
  return { rango: s.rango, filas: s.regiones, ...nota };
}

module.exports = { handle, fila, resultado, rango, ACCOUNT };
