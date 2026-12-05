// Panel Golden: acciones gd* (resumen, novedades, actores, decisiones, semáforo, efectividad, finanzas,
// clientes, pauta, trazabilidad y envíos por Chatea/WhatsApp). Se llama desde _dropipanel.route con el
// paquete H de ayudas (pedidos, store, etc.) dentro de la cuenta activa (?c=N).
const crypto = require('crypto');
const meta = require('./_meta');
const cob = require('./_cobertura');
const chatea = require('./_chatea');

const day = (d) => String(d || '').slice(0, 10);
const r0 = (x) => Math.round(x);
const r1 = (x) => Math.round(x * 10) / 10;
const clip = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);

// ---- clave de acciones sensibles (registro IA, decisiones nuevas, envíos) ----
const KEY = () => process.env.GOLDEN_KEY || '';
function keyOk(req, body, H) {
  const k = KEY();
  if (!k) return H.DEMO();                    // sin clave configurada solo se permite en demostración
  const got = String((req.headers && req.headers['x-golden-key']) || body.key || '');
  const a = Buffer.from(got), b = Buffer.from(k);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---- períodos: hoy, ayer, 7, 30, mes, all o rango desde/hasta (fechas de México) ----
const iso = (t) => new Date(t - 6 * 36e5).toISOString().slice(0, 10); // UTC-6
function periodo(q) {
  const hoy = iso(Date.now());
  const back = (n) => iso(Date.now() - n * 864e5);
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.desde || '') && /^\d{4}-\d{2}-\d{2}$/.test(q.hasta || '') && q.desde <= q.hasta) return { desde: q.desde, hasta: q.hasta, nombre: q.desde + ' a ' + q.hasta };
  const p = String(q.d || '30');
  if (p === 'hoy') return { desde: hoy, hasta: hoy, nombre: 'Hoy' };
  if (p === 'ayer') return { desde: back(1), hasta: back(1), nombre: 'Ayer' };
  if (p === 'mes') return { desde: hoy.slice(0, 8) + '01', hasta: hoy, nombre: 'Este mes' };
  if (p === 'all') return { desde: '2000-01-01', hasta: hoy, nombre: 'Máximo' };
  const n = Math.min(Math.max(parseInt(p, 10) || 30, 1), 3650);
  return { desde: back(n - 1), hasta: hoy, nombre: 'Últimos ' + n + ' días' };
}
const enPeriodo = (list, p) => list.filter((o) => { const f = day(o.created_at); return f >= p.desde && f <= p.hasta; });

// ---- canal / actor de cada pedido ----
// Claude = registrado en el registro de la IA; Chatea = bot de WhatsApp; Formulario web = tienda (Shopify); Equipo humano = el resto.
const ACT = {
  web: { k: 'web', nombre: 'Formulario web', sub: 'Shopify · el cliente compra solo', color: '#2563eb' },
  chatea: { k: 'chatea', nombre: 'Bot de Chatea', sub: 'IA vende por WhatsApp', color: '#9333ea' },
  claude: { k: 'claude', nombre: 'Claude', sub: 'IA · montado a mano en Dropi', color: '#d97706' },
  humano: { k: 'humano', nombre: 'Equipo humano', sub: 'montado a mano en Dropi', color: '#059669' },
};
const textoOf = (o) => JSON.stringify([o.notes, o.note, o.observation, o.comments, o.source, o.origin, o.channel, o.shop_order_number, o.shop_id, o.shopify_order_id]).toLowerCase();
function actorDe(o, ctx) {
  const id = String(o.id);
  if (ctx.manual[id]) return ctx.manual[id];
  if (ctx.ia[id]) return 'claude';
  const t = textoOf(o);
  if (/chatea|chat-?center|whatsapp|wa\.me/.test(t)) return 'chatea';
  if (o.shop_order_number || o.shop_id || o.shopify_order_id || /shopify|tienda|web|formulario/.test(t)) return 'web';
  return 'humano';
}
async function ctxActores(H) {
  return {
    ia: await H.store.get('golden', H.key('ia'), {}),
    manual: await H.store.get('golden', H.key('canal'), {}),
    gestion: Number(await H.store.get('golden', H.key('gestion'), 0)) || 0,
  };
}

// ---- cifras de dinero ----
function cuenta(list, ctx, adsMx) {
  const c = { pedidos: 0, entregados: 0, enCamino: 0, devueltos: 0, cancelados: 0, ganEntregada: 0, ganCamino: 0, ventas: 0, fleteDev: 0, novedad: 0 };
  for (const o of list) {
    const p = o._p, g = p.grupo; c.pedidos++;
    if (g === 'cancelado') { c.cancelados++; continue; }
    c.ventas += p.total;
    if (g === 'entregado') { c.entregados++; c.ganEntregada += p.utilidad; }
    else if (g === 'devolucion') { c.devueltos++; c.fleteDev += p.flete; }
    else { c.enCamino++; c.ganCamino += p.utilidad; if (g === 'novedad') c.novedad++; }
  }
  const fin = c.entregados + c.devueltos;
  c.efectividad = fin ? r1((c.entregados / fin) * 100) : 0;
  const gp = c.entregados * ctx.gestion, gl = c.enCamino * ctx.gestion;
  const total = c.ganEntregada + c.ganCamino;
  c.recibido = r0(c.ganEntregada); c.faltaRecibir = r0(c.ganCamino); c.totalSiLlega = r0(total);
  c.ads = r0(adsMx); c.devoluciones = r0(c.fleteDev); c.gestionPagada = r0(gp); c.gestionSiLlega = r0(gl);
  c.utilEstimada = r0(total - adsMx - c.fleteDev - gp - gl);
  c.utilRecibida = r0(c.ganEntregada - adsMx - c.fleteDev - gp);
  // vista conservadora: de lo que va en camino solo cuenta la efectividad real del propio periodo (y nunca más que 85 %)
  const fe = Math.min(c.efectividad / 100, 0.85);
  c.utilConservadora = r0(c.ganEntregada + c.ganCamino * fe - adsMx - c.fleteDev - gp - gl * fe);
  c.ventas = r0(c.ventas);
  return c;
}

// ---- Meta: gasto en MXN por día (la cuenta puede estar en PEN) ----
async function pautaDias(H, p) {
  const r = await meta.handle({ a: 'meta', desde: p.desde, hasta: p.hasta, p: 'last_30d' }).catch((e) => ({ error: e.message }));
  if (!r || r.error) return { ok: false, error: r && r.error, dias: [], gastoMx: 0, instantanea: null };
  const cu = await meta.handle({ a: 'metacuenta' }).catch(() => null);
  const mon = (cu && cu.moneda) || 'PEN';
  const pen = Number(await H.store.get('settings', 'fxpen', 0.2)) || 0.2; // soles por peso mexicano
  const aMx = (v) => (mon === 'MXN' ? v : mon === 'PEN' ? v / pen : v / pen);
  const dias = (r.dias || []).filter((d) => d.fecha >= p.desde && d.fecha <= p.hasta).map((d) => ({ ...d, gastoMx: aMx(d.gasto), gastoOrig: d.gasto }));
  return { ok: true, moneda: mon, dias, gastoMx: dias.reduce((a, d) => a + d.gastoMx, 0), instantanea: r.instantanea || null, aMx, fixed: !!r.rangoFijo };
}

// ---- novedades: horas desde el último movimiento de novedad ----
function horasNovedad(o, H) {
  const ms = H.movs(o);
  const nov = ms.find((m) => /NOVEDAD|INCIDENC|INTENTO|NO HAY QUIEN|NO SE CUBRE|ORDEN PUBLICO|DIRECCION|CERRAD|AUSENTE|MAL ZONIF/i.test(H.norm(m.texto)) && m.ts);
  const t = nov ? nov.ts : Date.parse(o.updated_at || o.created_at);
  return { horas: Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 36e5)) : 0, motivo: nov ? nov.texto : (ms.find((m) => m.origen === 'Transportadora' && m.texto) || {}).texto || '' };
}

// ---- semáforo de despacho + cómo cobrar ----
function semaforo(p, ctx) {
  const ev = ctx.evaluar({ id: p.id, tel: p.tel, dir: p.dir, depto: p.depto, pago: p.pago, ts: Date.parse(p.fecha), sig: p.sig }, ctx.sem);
  const color = ev.estado === 'despacha' ? 'verde' : ev.estado === 'confirmar' ? 'amarillo' : 'rojo';
  const h = ev.huella;
  const prepago = /SIN/i.test(String(p.pago || ''));
  let cobro = 'contra entrega', razon = 'Sin señales de riesgo';
  if (prepago) { cobro = 'ya pagó'; razon = 'Pago por adelantado confirmado'; }
  else if (color === 'rojo' || (h.devoluciones >= 1 && h.entregados === 0) || h.devoluciones >= 2) { cobro = 'cobrar por adelantado'; razon = 'Riesgo: ' + (ev.motivos[0] || 'historial de devoluciones'); }
  else if (color === 'amarillo' && h.devoluciones >= 1) { cobro = 'cobrar el flete por adelantado'; razon = ev.motivos[0] || ''; }
  return { color, motivos: ev.motivos, huella: h, cobro, razon };
}

// ---- respuesta ----
module.exports.handle = async function handle(a, q, body, req, res, H) {
  const send = (code, o) => H.json(res, code, o);
  const post = req.method === 'POST', del = req.method === 'DELETE';
  const sensible = () => (keyOk(req, body, H) ? null : (send(KEY() ? 401 : 503, { error: KEY() ? 'Clave Golden incorrecta' : 'Falta la variable GOLDEN_KEY en Vercel (clave de las acciones sensibles)', sinClave: !KEY() }), true));

  // --- estado de conexiones (qué token falta) ---
  if (a === 'gdsalud') {
    const s = H.S();
    return send(200, {
      cuenta: s.n,
      conexiones: [
        { k: 'dropi', nombre: 'Dropi (llave de integración)', env: s.tokenVar, ok: !!process.env[s.tokenVar] || H.DEMO(), uso: 'Pedidos, estados, guías, productos' },
        { k: 'meta', nombre: 'Meta Ads (ads_read)', env: 'META_ACCESS_TOKEN', ok: !!process.env.META_ACCESS_TOKEN || H.DEMO(), uso: 'Pauta, campañas, conjuntos, anuncios', nota: process.env.META_ACCESS_TOKEN ? '' : 'Sin token: se muestra la copia guardada de la cuenta mx' },
        { k: 'chatea', nombre: 'Chatea Pro (token de la API)', env: chatea.tokenVar(s.n), ok: chatea.configurado(s.n), uso: 'Plantillas y envío por WhatsApp (chateapro.app/api)', nota: chatea.configurado(s.n) ? '' : 'Falta el token de Chatea: sin él los envíos y las plantillas funcionan en modo simulación' },
        { k: 'golden', nombre: 'Clave Golden (acciones sensibles)', env: 'GOLDEN_KEY', ok: !!KEY() || H.DEMO(), uso: 'Registro de la IA y decisiones nuevas que crean los chats de Claude' },
        { k: 'redis', nombre: 'Base de datos (Upstash Redis)', env: 'UPSTASH_REDIS_REST_URL / _TOKEN', ok: H.store.persistent || H.DEMO(), uso: 'Guarda decisiones, registro IA, clientes manuales' },
      ],
      demo: H.DEMO() && !process.env[s.tokenVar], limiteDropi: 50,
    });
  }

  // --- gestión: valor que se paga por pedido gestionado + canal manual ---
  if (a === 'gdconfig') {
    if (post) {
      if (body.gestion != null) { const g = Number(body.gestion); if (!(g >= 0 && g < 1e6)) return send(400, { error: 'Valor de gestión inválido' }); await H.store.set('golden', H.key('gestion'), g); }
      if (body.canal && body.id) {
        const m = await H.store.get('golden', H.key('canal'), {});
        if (ACT[body.canal]) m[String(body.id)] = body.canal; else delete m[String(body.id)];
        await H.store.set('golden', H.key('canal'), m);
      }
    }
    return send(200, { gestion: Number(await H.store.get('golden', H.key('gestion'), 0)) || 0 });
  }

  // --- registro de la IA (Claude anota lo que crea/cancela/modifica) ---
  if (a === 'gdia') {
    const reg = await H.store.get('golden', H.key('ia'), {});
    if (post) {
      const bad = sensible(); if (bad) return bad;
      const id = clip(body.id, 40); if (!id) return send(400, { error: 'Falta el id del pedido' });
      const accion = ['crear', 'cancelar', 'modificar', 'reenviar'].includes(body.accion) ? body.accion : 'crear';
      reg[id] = { accion, chat: clip(body.chat, 80), nota: clip(body.nota, 200), ts: Date.now() };
      const ks = Object.keys(reg); if (ks.length > 5000) for (const k of ks.sort((x, y) => reg[x].ts - reg[y].ts).slice(0, ks.length - 5000)) delete reg[k];
      await H.store.set('golden', H.key('ia'), reg);
    } else if (del) {
      const bad = sensible(); if (bad) return bad; delete reg[String(q.id)]; await H.store.set('golden', H.key('ia'), reg);
    }
    const ts = Object.values(reg).map((x) => x.ts).sort((x, y) => x - y)[0];
    return send(200, { total: Object.keys(reg).length, desde: ts ? new Date(ts).toISOString().slice(0, 10) : null, registro: reg });
  }

  // --- decisiones para el dueño ---
  if (a === 'gddecisiones') {
    const dec = await H.store.get('golden', H.key('decisiones'), []);
    if (post && body.op === 'nueva') {
      const bad = sensible(); if (bad) return bad;
      const opciones = (Array.isArray(body.opciones) ? body.opciones : []).map((x) => clip(x, 120)).filter(Boolean).slice(0, 8);
      if (!clip(body.pregunta, 240) || opciones.length < 2) return send(400, { error: 'Falta la pregunta o hay menos de dos opciones' });
      dec.unshift({ id: crypto.randomBytes(5).toString('hex'), pregunta: clip(body.pregunta, 240), contexto: clip(body.contexto, 400), quien: clip(body.quien || 'Claude', 80), pedido: clip(body.pedido, 40), multiple: !!body.multiple, opciones, ts: Date.now(), respuesta: null });
      await H.store.set('golden', H.key('decisiones'), dec.slice(0, 200));
    } else if (post && body.op === 'responder') { // el dueño ya está dentro del panel con sesión: no necesita la clave
      const d = dec.find((x) => x.id === body.id); if (!d) return send(404, { error: 'Decisión no encontrada' });
      const elegidas = (Array.isArray(body.elegidas) ? body.elegidas : [body.elegidas]).map((x) => clip(x, 120)).filter((x) => d.opciones.includes(x));
      if (!elegidas.length) return send(400, { error: 'Elige al menos una opción' });
      d.respuesta = { elegidas: d.multiple ? elegidas : elegidas.slice(0, 1), nota: clip(body.nota, 300), ts: Date.now() };
      await H.store.set('golden', H.key('decisiones'), dec);
    } else if (del) {
      const bad = sensible(); if (bad) return bad;
      await H.store.set('golden', H.key('decisiones'), dec.filter((x) => x.id !== q.id));
      return send(200, { pendientes: dec.filter((x) => !x.respuesta && x.id !== q.id), respondidas: dec.filter((x) => x.respuesta && x.id !== q.id).slice(0, 30) });
    }
    const cur = await H.store.get('golden', H.key('decisiones'), []);
    return send(200, { pendientes: cur.filter((x) => !x.respuesta), respondidas: cur.filter((x) => x.respuesta).slice(0, 30) });
  }

  // --- clientes a mano, huella, pantallazos y plantillas de la tienda de pago ---
  if (a === 'gdclientesmano') {
    const lst = await H.store.get('golden', H.key('clientes'), []);
    if (post) {
      const tel = String(body.tel || '').replace(/\D/g, '');
      if (tel.length < 8 || tel.length > 15) return send(400, { error: 'Teléfono inválido (8 a 15 dígitos)' });
      const nombre = clip(body.nombre, 80); if (!nombre) return send(400, { error: 'Falta el nombre' });
      const i = lst.findIndex((x) => x.tel === tel); const it = { tel, nombre, depto: clip(body.depto, 60), ciudad: clip(body.ciudad, 60), nota: clip(body.nota, 300), pantallazo: /^data:image\/(png|jpe?g|webp);base64,/.test(body.pantallazo || '') && body.pantallazo.length < 700000 ? body.pantallazo : (i >= 0 ? lst[i].pantallazo : ''), ts: Date.now() };
      if (i >= 0) lst[i] = { ...lst[i], ...it }; else lst.unshift(it);
      await H.store.set('golden', H.key('clientes'), lst.slice(0, 1000));
    } else if (del) {
      await H.store.set('golden', H.key('clientes'), lst.filter((x) => x.tel !== String(q.tel))); return send(200, { clientes: lst.filter((x) => x.tel !== String(q.tel)) });
    }
    return send(200, { clientes: await H.store.get('golden', H.key('clientes'), []) });
  }
  if (a === 'gdhuella') { // marcas de huella (riesgo) puestas a mano por teléfono
    const hs = await H.store.get('golden', H.key('huellas'), {});
    if (post) {
      const t = String(body.tel || '').replace(/\D/g, '').slice(-10); if (t.length < 8) return send(400, { error: 'Teléfono inválido' });
      if (body.quitar) delete hs[t]; else hs[t] = { riesgo: ['alto', 'medio', 'bajo'].includes(body.riesgo) ? body.riesgo : 'medio', nota: clip(body.nota, 200), ts: Date.now() };
      await H.store.set('golden', H.key('huellas'), hs);
    }
    return send(200, { huellas: hs });
  }

  // --- WhatsApp / Chatea: plantillas, envíos, secuencias ---
  if (a === 'gdplantillas') {
    const r = await chatea.plantillas(H.S().n, q);
    return send(r.code || 200, r.body);
  }
  if (a === 'gdenviar') {
    if (!post) return send(405, { error: 'Usa POST' });
    const r = await chatea.enviar(H.S().n, body, H);
    return send(r.code || 200, r.body);
  }

  // --- resto: necesita los pedidos ---
  const todos = await H.allOrders(q.fresh === '1');
  const per = periodo(q);
  const crudos = enPeriodo(todos, per);
  for (const o of crudos) o._p = H.slim(o);
  const ctx = await ctxActores(H);

  if (a === 'gdresumen') {
    const ads = await pautaDias(H, per);
    const c = cuenta(crudos, ctx, ads.gastoMx || 0);
    const nov = crudos.concat([]).filter((o) => o._p.grupo === 'novedad').map((o) => horasNovedad(o, H));
    return send(200, {
      cuenta: H.S().n, periodo: per, cuentaPaso: c, ads: { ok: ads.ok, error: ads.error || null, moneda: ads.moneda, gastoMx: r0(ads.gastoMx || 0), copia: ads.instantanea, rangoFijo: ads.fixed },
      novedades: { total: nov.length, vencidas: nov.filter((x) => x.horas >= 48).length, porVencer: nov.filter((x) => x.horas >= 24 && x.horas < 48).length, nuevas: nov.filter((x) => x.horas < 24).length },
      demo: H.DEMO() && !process.env[H.S().tokenVar], actualizado: new Date(H.S().cache.ts || Date.now()).toISOString(), gestionUnidad: ctx.gestion,
    });
  }

  if (a === 'gdnovedades') { // las novedades se miran siempre completas (sin filtro de período): lo vencido no debe esconderse
    const items = todos.filter((o) => H.groupOf(o) === 'novedad').map((o) => {
      const p = H.slim(o), h = horasNovedad(o, H);
      return { id: o.id, cliente: p.cliente, tel: p.tel, ciudad: p.ciudad, depto: p.depto, transp: p.transp, guia: p.guia, total: p.total, prod: p.prod, estado: p.estado, motivo: h.motivo || p.mov || '', horas: h.horas, nivel: h.horas >= 48 ? 'vencida' : h.horas >= 24 ? 'porVencer' : 'nueva' };
    }).sort((x, y) => y.horas - x.horas);
    return send(200, { total: items.length, vencidas: items.filter((x) => x.nivel === 'vencida').length, porVencer: items.filter((x) => x.nivel === 'porVencer').length, nuevas: items.filter((x) => x.nivel === 'nueva').length, items: items.slice(0, 300), plazos: { porVencer: 24, vencida: 48 } });
  }

  if (a === 'gdactores') {
    const prodsSet = new Set(), act = {};
    for (const k of Object.keys(ACT)) act[k] = { ...ACT[k], pedidos: 0, entregados: 0, devueltos: 0, cancelados: 0, ganado: 0, perdido: 0, productos: {} };
    for (const o of crudos) {
      const k = actorDe(o, ctx), x = act[k], p = o._p; x.pedidos++; prodsSet.add(p.prod);
      const pr = (x.productos[p.prod] ||= { entregados: 0, devueltos: 0, ganado: 0, perdido: 0, pedidos: 0 }); pr.pedidos++;
      if (p.grupo === 'entregado') { x.entregados++; x.ganado += p.utilidad; pr.entregados++; pr.ganado += p.utilidad; }
      else if (p.grupo === 'devolucion') { x.devueltos++; x.perdido += p.flete; pr.devueltos++; pr.perdido += p.flete; }
      else if (p.grupo === 'cancelado') x.cancelados++;
    }
    const tot = crudos.length || 1, eff = (e, d) => (e + d ? r1((e / (e + d)) * 100) : null);
    const out = Object.values(act).map((x) => ({ ...x, pct: r0((x.pedidos / tot) * 100), efectividad: eff(x.entregados, x.devueltos), ganado: r0(x.ganado), perdido: r0(x.perdido), productos: undefined }));
    const filtro = q.prod ? String(q.prod) : '';
    const prods = [...prodsSet].sort().map((n) => ({ nombre: n, por: Object.fromEntries(Object.keys(act).map((k) => { const p = act[k].productos[n]; return [k, p ? { pedidos: p.pedidos, efectividad: eff(p.entregados, p.devueltos), ganado: r0(p.ganado), perdido: r0(p.perdido) } : null]; })) })).filter((x) => !filtro || x.nombre === filtro);
    const reg = ctx.ia;
    const canceladores = { claude: 0, equipo: 0 };
    for (const o of crudos) if (o._p.grupo === 'cancelado') { if (reg[String(o.id)] && reg[String(o.id)].accion === 'cancelar') canceladores.claude++; else canceladores.equipo++; }
    const ts = Object.values(reg).map((x) => x.ts).sort((x, y) => x - y)[0];
    return send(200, { actores: out, productos: prods, lista: [...prodsSet].sort(), canceladores, registroDesde: ts ? new Date(ts).toISOString().slice(0, 10) : null, nota: 'Efectividad = entregadas ÷ (entregadas + devueltas); lo que va en camino todavía no cuenta.' });
  }

  if (a === 'gdsemaforo') { // pedidos sin guía + pedidos con guía
    const sem = H.semCtx(todos), hs = await H.store.get('golden', H.key('huellas'), {});
    const ev = (o) => { const p = H.slim(o); p.pago = o.rate_type || ''; p.sig = o.orderdetails ? o.orderdetails.map((d) => d.product && d.product.id).filter((x) => x != null).sort().join(',') : ''; return { p, s: semaforo(p, { evaluar: H.evaluar, sem }) }; };
    const items = crudos.map((o) => {
      const { p, s } = ev(o), man = hs[p.tel.slice(-10)];
      if (man && man.riesgo === 'alto' && s.color !== 'rojo') { s.color = 'rojo'; s.motivos.unshift('Marcado de riesgo alto: ' + (man.nota || 'a mano')); s.cobro = 'cobrar por adelantado'; }
      return { id: o.id, fecha: p.fecha, cliente: p.cliente, tel: p.tel, ciudad: p.ciudad, depto: p.depto, transp: p.transp, guia: p.guia, estado: p.estado, grupo: p.grupo, total: p.total, prod: p.prod, canal: actorDe(o, ctx), sinGuia: !p.guia, semaforo: s.color, motivos: s.motivos, huella: s.huella, cobro: s.cobro, razon: s.razon, rate: o.rate_type || '' };
    }).sort((x, y) => y.fecha.localeCompare(x.fecha));
    const sg = items.filter((x) => x.sinGuia && x.grupo !== 'cancelado' && x.grupo !== 'entregado' && x.grupo !== 'devolucion');
    return send(200, {
      periodo: per, total: items.length,
      contadores: { sinGuia: sg.length, verde: sg.filter((x) => x.semaforo === 'verde').length, amarillo: sg.filter((x) => x.semaforo === 'amarillo').length, rojo: sg.filter((x) => x.semaforo === 'rojo').length, adelantado: sg.filter((x) => /adelantado/.test(x.cobro)).length, contraEntrega: sg.filter((x) => x.cobro === 'contra entrega').length },
      items: items.slice(0, 400),
    });
  }

  if (a === 'gdpedido') { // trazabilidad de un pedido: guía, enlace de rastreo, movimientos
    const id = String(q.id || '');
    const o = todos.find((x) => String(x.id) === id); if (!o) return send(404, { error: 'Pedido no encontrado' });
    const p = H.slim(o), t = String(p.transp || '').toLowerCase();
    const RASTREO = { coordinadora: 'https://coordinadora.com/rastreo/rastreo-de-guia/?guia=', envia: 'https://www.envia.com/es-MX/tracking?label=', estafeta: 'https://rastreositecnoapps.estafeta.com/Tracking/searchByGet?wayBill=', dhl: 'https://www.dhl.com/mx-es/home/tracking.html?tracking-id=', fedex: 'https://www.fedex.com/fedextrack/?trknbr=', redpack: 'https://www.redpack.com.mx/es/rastreo/?guias=', paquetexpress: 'https://www.paquetexpress.com.mx/rastreo?guia=', '99minutos': 'https://tracking.99minutos.com/search/', tracusa: '', veloces: '', quality: '', tiui: '', afimex: '' };
    const kk = Object.keys(RASTREO).find((k) => t.includes(k));
    return send(200, { pedido: p, guia: p.guia, canal: actorDe(o, ctx), rastreo: kk && p.guia && RASTREO[kk] ? RASTREO[kk] + encodeURIComponent(p.guia) : '', pdf: o.guia_urls3 || o.guia_pdf || o.guide_url || '', movimientos: H.movs(o).slice(0, 40), ia: ctx.ia[id] || null });
  }

  if (a === 'gdefectividad') {
    const modo = q.modo === 'todo' ? 'todo' : 'mi';
    if (modo === 'todo') { // Todo Dropi: Torre logística (tiempos por bodega/transportadora/estado)
      try {
        const r = cob.handle({ a: 'cobrank', bodega: q.bodega || 'VALLE MÉXICO', ...(q.transportadora ? { transportadora: q.transportadora } : {}) });
        if (r && r.error) return send(r.code || 400, { error: r.error });
        return send(200, { modo, fuente: 'Torre logística (Cobertura)', nota: 'Datos de TODAS las tiendas de Dropi (tiempos de entrega por bodega, estado y transportadora). No se suman con tus pedidos.', ...r });
      } catch (e) { return send(500, { error: 'No se pudo leer la Torre: ' + e.message }); }
    }
    const b = H.build(crudos);
    const dim = (k) => ({ productos: b.productos, ciudades: b.zonas, transportadoras: b.transportadoras }[k] || b.productos);
    const dimn = ['productos', 'ciudades', 'transportadoras'].includes(q.dim) ? q.dim : 'productos';
    const items = dim(dimn).map((x) => ({ nombre: x.nombre, total: x.total, entregados: x.entregados, devoluciones: x.devoluciones, efectividad: x.efectividad, dias: x.dias == null ? null : x.dias, utilidad: r0(x.utilidad || 0) })).filter((x) => x.entregados + x.devoluciones > 0 || x.total > 0).sort((x, y) => y.efectividad - x.efectividad || y.total - x.total);
    // cruce producto x ciudad (efectividad de cada producto por ciudad)
    const cruce = {};
    for (const o of crudos) { const p = o._p; if (p.grupo !== 'entregado' && p.grupo !== 'devolucion') continue; const k = p.prod + '|' + (p.ciudad || p.depto || 'Sin dato'); const x = (cruce[k] ||= { prod: p.prod, ciudad: p.ciudad || p.depto || 'Sin dato', e: 0, d: 0 }); if (p.grupo === 'entregado') x.e++; else x.d++; }
    const mejores = Object.values(cruce).filter((x) => x.e + x.d >= 3).map((x) => ({ ...x, efectividad: r1((x.e / (x.e + x.d)) * 100) })).sort((x, y) => y.efectividad - x.efectividad).slice(0, 40);
    return send(200, { modo, dim: dimn, periodo: per, kpis: { efectividad: b.kpis.efectividad, entregados: b.kpis.entregados, devueltos: b.kpis.devueltos, enCamino: b.kpis.proceso + b.kpis.novedad, diasPromedio: b.kpis.diasPromedio }, items: items.slice(0, 80), cruce: mejores, nota: 'Mi operación: solo tus pedidos. Efectividad = entregados ÷ (entregados + devueltos); lo que va en camino no cuenta.' });
  }

  if (a === 'gdfinanzas') {
    const ads = await pautaDias(H, per);
    const total = cuenta(crudos, ctx, ads.gastoMx || 0);
    const porOrigen = Object.fromEntries(Object.keys(ACT).map((k) => [k, crudos.filter((o) => actorDe(o, ctx) === k)]));
    const origen = Object.entries(porOrigen).map(([k, l]) => { const c = cuenta(l, ctx, 0); return { k, nombre: ACT[k].nombre, color: ACT[k].color, pedidos: c.pedidos, ventas: c.ventas, entregados: c.entregados, efectividad: c.efectividad, recibido: c.recibido, faltaRecibir: c.faltaRecibir }; });
    const ventas = total.ventas;
    return send(200, {
      periodo: per,
      cifras: [
        { k: 'ventas', t: 'Ventas del período', v: ventas, n: 'Sin canceladas' },
        { k: 'recibido', t: 'Ganancia recibida', v: total.recibido, n: total.entregados + ' entregadas' },
        { k: 'falta', t: 'Falta por recibir', v: total.faltaRecibir, n: total.enCamino + ' en camino' },
        { k: 'ads', t: 'Ads', v: total.ads, n: ads.ok ? 'Meta' + (ads.instantanea ? ' (copia del ' + ads.instantanea + ')' : '') : 'Meta sin conexión' },
        { k: 'dev', t: 'Devoluciones', v: total.devoluciones, n: total.devueltos + ' devueltas' },
        { k: 'est', t: 'Utilidad estimada', v: total.utilEstimada, n: 'Si llega todo lo que va en camino' },
        { k: 'cons', t: 'Utilidad conservadora', v: total.utilConservadora, n: 'Lo en camino solo cuenta con tu efectividad real' },
      ],
      cuenta: total, origen, ads: { ok: ads.ok, error: ads.error || null, moneda: ads.moneda }, gestionUnidad: ctx.gestion,
    });
  }

  if (a === 'gdclientes') {
    const term = norm(q.q), filtro = q.f || '';
    const mapa = {};
    for (const o of todos) {
      const p = H.slim(o); if (!p.tel) continue; const k = p.tel.slice(-10);
      const x = (mapa[k] ||= { tel: p.tel, cliente: p.cliente, ciudad: p.ciudad, depto: p.depto, pedidos: 0, entregados: 0, devoluciones: 0, cancelados: 0, enCamino: 0, valor: 0, ultimo: '', productos: new Set(), manual: false });
      x.pedidos++; x.productos.add(p.prod); if (p.fecha > x.ultimo) { x.ultimo = p.fecha; x.ciudad = p.ciudad; }
      if (p.grupo === 'entregado') { x.entregados++; x.valor += p.total; } else if (p.grupo === 'devolucion') x.devoluciones++; else if (p.grupo === 'cancelado') x.cancelados++; else x.enCamino++;
    }
    for (const m of await H.store.get('golden', H.key('clientes'), [])) { const k = m.tel.slice(-10); const x = (mapa[k] ||= { tel: m.tel, cliente: m.nombre, ciudad: m.ciudad, depto: m.depto, pedidos: 0, entregados: 0, devoluciones: 0, cancelados: 0, enCamino: 0, valor: 0, ultimo: '', productos: new Set() }); x.manual = true; x.nota = m.nota; x.pantallazo = m.pantallazo || ''; if (!x.cliente) x.cliente = m.nombre; }
    const hs = await H.store.get('golden', H.key('huellas'), {});
    let items = Object.entries(mapa).map(([k, x]) => {
      const riesgoAuto = x.devoluciones + x.cancelados >= 2 || (x.pedidos >= 2 && x.devoluciones >= x.entregados && x.devoluciones > 0) ? 'alto' : x.devoluciones + x.cancelados === 1 ? 'medio' : 'bajo';
      const man = hs[k];
      return { ...x, productos: [...x.productos].slice(0, 6), riesgo: man ? man.riesgo : riesgoAuto, huellaManual: man || null, recompra: x.entregados >= 2 };
    });
    if (term) items = items.filter((x) => norm([x.cliente, x.tel, x.ciudad, x.depto].join(' ')).includes(term));
    const f = { riesgo: (x) => x.riesgo === 'alto', recompra: (x) => x.recompra, nuevos: (x) => x.pedidos === 1, camino: (x) => x.enCamino > 0, devolvio: (x) => x.devoluciones > 0, manual: (x) => x.manual }[filtro];
    if (f) items = items.filter(f);
    if (q.depto) items = items.filter((x) => x.depto === q.depto);
    items.sort((x, y) => y.ultimo.localeCompare(x.ultimo) || y.pedidos - x.pedidos);
    const deptos = [...new Set(Object.values(mapa).map((x) => x.depto).filter(Boolean))].sort();
    return send(200, { total: items.length, deptos, items: items.slice(0, 300) });
  }

  if (a === 'gdpauta') {
    const ads = await pautaDias(H, per);
    const lvl = ['campaign', 'adset', 'ad'].includes(q.nivel) ? q.nivel : 'campaign';
    const niv = await meta.handle({ a: 'metaniveles', nivel: lvl, desde: per.desde, hasta: per.hasta, p: 'last_30d' }).catch(() => null);
    const cu = await meta.handle({ a: 'metacuenta' }).catch(() => null);
    const filas = niv && !niv.error ? (niv.filas || []).map((f) => ({ ...f, gastoMx: ads.aMx ? r0(ads.aMx(f.gasto || 0)) : null })) : [];
    // dónde se cierra la venta: landing (compras en pixel) vs WhatsApp (conversaciones)
    const t = (ads.dias || []).reduce((s, d) => ({ conv: s.conv + (d.conversaciones || 0), compras: s.compras + (d.compras || 0), gasto: s.gasto + d.gastoMx }), { conv: 0, compras: 0, gasto: 0 });
    const origen = (await (async () => { const l = crudos.filter((o) => o._p.grupo !== 'cancelado'); return { web: l.filter((o) => actorDe(o, ctx) === 'web').length, chatea: l.filter((o) => actorDe(o, ctx) === 'chatea').length, otros: l.filter((o) => !['web', 'chatea'].includes(actorDe(o, ctx))).length }; })());
    return send(200, { ok: ads.ok, error: ads.error || (niv && niv.error) || null, periodo: per, cuenta: cu && !cu.error ? { nombre: cu.nombre, moneda: cu.moneda, estado: cu.estado } : null, instantanea: ads.instantanea, rangoFijo: ads.fixed, gastoMx: r0(ads.gastoMx || 0), moneda: ads.moneda, nivel: lvl, filas, dias: (ads.dias || []).map((d) => ({ fecha: d.fecha, gastoMx: r0(d.gastoMx), conversaciones: d.conversaciones || 0, compras: d.compras || 0 })), cierre: { landing: t.compras, whatsapp: t.conv, pedidosWeb: origen.web, pedidosChatea: origen.chatea, otros: origen.otros } });
  }

  return send(404, { error: 'Acción Golden desconocida' });
};

function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); }
module.exports.periodo = periodo;
module.exports.cuenta = cuenta;
module.exports.actorDe = actorDe;
