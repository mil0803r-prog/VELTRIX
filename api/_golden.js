// Panel Golden: acciones gd* (resumen, novedades, actores, decisiones, semáforo, efectividad, finanzas,
// clientes, pauta, trazabilidad y envíos por Chatea/WhatsApp). Se llama desde _dropipanel.route con el
// paquete H de ayudas (pedidos, store, etc.) dentro de la cuenta activa (?c=N).
const crypto = require('crypto');
const meta = require('./_meta');
const cob = require('./_cobertura');
const chatea = require('./_chatea');
const g2 = require('./_golden2');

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


// ---- cartera (history_wallet): si el neto es positivo el pedido ya se cobró aunque hoy diga otro estado ----
const POS = /ENTRADA|INGRESO|ABONO|CREDIT|GANANCIA|PAGO|DEPOSIT|\bIN\b/i, NEG = /SALIDA|EGRESO|DEBIT|DESCUENTO|RETIRO|COBRO|DEVOLUCION|\bOUT\b/i;
function walletNet(o) {
  const w = Array.isArray(o.history_wallet) ? o.history_wallet : [];
  let net = 0;
  for (const x of w) { const a = Number(x.amount ?? x.monto ?? x.value ?? 0) || 0, t = String(x.type || x.tipo || x.movement_type || x.description || ''); net += a < 0 ? a : NEG.test(t) && !POS.test(t) ? -Math.abs(a) : Math.abs(a); }
  return net;
}
// Un pedido editado en Dropi cambia de id: el viejo queda anulado para no contar la misma venta dos veces.
const PREV_KEYS = ['previous_order_id', 'order_id_old', 'old_order_id', 'parent_order_id', 'edited_from', 'id_order_origin', 'original_order_id'];
function anuladosDe(todos, manual) {
  const s = new Set((manual || []).map(String));
  for (const o of todos) for (const k of PREV_KEYS) if (o[k] && String(o[k]) !== String(o.id)) s.add(String(o[k]));
  return s;
}
const RET_KEYS = ['return_shipping_amount', 'shipping_return_amount', 'return_amount', 'devolution_amount', 'costo_devolucion'];
function prep(H, o, anul) {
  const p = H.slim(o);
  const w = walletNet(o); p.cobrado = w > 0;
  if (anul.has(String(o.id))) { p.anulado = true; p.grupo = 'cancelado'; p.utilidad = 0; }
  else if (p.cobrado && (p.grupo === 'proceso' || p.grupo === 'novedad')) p.grupo = 'entregado'; // la cartera manda sobre el estado
  const rk = RET_KEYS.find((k) => Number(o[k]) > 0);
  p.fleteDev = rk ? Number(o[rk]) : p.flete; p.devReal = !!rk;
  return p;
}

// ---- cifras de dinero ----
function cuenta(list, ctx, adsMx) {
  const c = { pedidos: 0, entregados: 0, enCamino: 0, devueltos: 0, cancelados: 0, ganEntregada: 0, ganCamino: 0, ventas: 0, fleteDev: 0, novedad: 0, devEstimadas: 0 };
  for (const o of list) {
    const p = o._p, g = p.grupo; c.pedidos++;
    if (g === 'cancelado') { c.cancelados++; continue; }
    c.ventas += p.total;
    if (g === 'entregado') { c.entregados++; c.ganEntregada += p.utilidad; }
    else if (g === 'devolucion') { c.devueltos++; c.fleteDev += p.fleteDev; if (!p.devReal) c.devEstimadas++; }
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
// Cobro: ya pagó antes en mi tienda = enlace de pago; 2+ devoluciones o menos de 70 % de entrega en Dropi = cobrar por riesgo;
// buen historial = contra entrega; sin huella = falta leerla.
function semaforo(p, ctx) {
  const ev = ctx.evaluar({ id: p.id, tel: p.tel, dir: p.dir, depto: p.depto, pago: p.pago, ts: Date.parse(p.fecha), sig: p.sig }, ctx.sem);
  const color = ev.estado === 'despacha' ? 'verde' : ev.estado === 'confirmar' ? 'amarillo' : 'rojo';
  const h = ev.huella, hd = (ctx.huellaD || {})[p.tel.slice(-10)] || null, previo = (ctx.pagoPrevio || new Set()).has(p.tel.slice(-10));
  const prepago = /SIN/i.test(String(p.pago || ''));
  let cobro = 'contra entrega', razon = 'Sin señales de riesgo';
  const cerr = hd ? hd.entregados + hd.devueltos : 0, pctD = cerr ? (hd.entregados / cerr) * 100 : null;
  if (prepago) { cobro = 'ya pagó'; razon = 'Pago por adelantado confirmado'; }
  else if (previo) { cobro = 'enlace de pago'; razon = 'Ya pagó antes en tu tienda: mándale el enlace de pago'; }
  else if (hd && (hd.devueltos >= 2 || (pctD != null && pctD < 70))) { cobro = 'cobrar por adelantado'; razon = 'Riesgo en todo Dropi: ' + hd.devueltos + ' devueltos' + (pctD != null ? ', ' + Math.round(pctD) + ' % de entrega' : ''); }
  else if (color === 'rojo' || (h.devoluciones >= 1 && h.entregados === 0) || h.devoluciones >= 2) { cobro = 'cobrar por adelantado'; razon = 'Riesgo: ' + (ev.motivos[0] || 'historial de devoluciones'); }
  else if (color === 'amarillo' && h.devoluciones >= 1) { cobro = 'cobrar el flete por adelantado'; razon = ev.motivos[0] || ''; }
  else if (hd) { cobro = 'contra entrega'; razon = 'Buen historial en todo Dropi (' + hd.entregados + ' entregados, ' + hd.devueltos + ' devueltos)'; }
  else { cobro = 'contra entrega'; razon = 'Sin huella en todo Dropi: falta leerla'; }
  return { color, motivos: ev.motivos, huella: h, cobro, razon, sinHuella: !hd && !prepago };
}

// ---- respuesta ----
module.exports.handle = async function handle(a, q, body, req, res, H0) {
  // ?demo=1: datos inventados y separados (nada real, nada guardado junto a lo tuyo, nada sale por WhatsApp)
  const demoReq = q.demo === '1';
  const H = demoReq ? { ...H0, key: (n) => H0.key(n) + ':demo', DEMO: () => true, allOrders: async () => require('./_mock').orders(H0.S().n) } : H0;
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
        { k: 'meta', nombre: 'Meta Ads (ads_read)', env: 'META_ACCESS_TOKEN', ok: !!process.env.META_ACCESS_TOKEN || H.DEMO(), uso: 'Pauta, campañas, conjuntos, anuncios', nota: process.env.META_ACCESS_TOKEN ? 'Genera el token con caducidad «Nunca»: el de 60 días muere y el panel empezaría a mostrar utilidades sin restar la pauta.' : 'Sin token: se muestra la copia guardada de la cuenta mx' },
        { k: 'archivos', nombre: 'Archivos de los envíos (Supabase, bucket público panel-adjuntos)', env: 'SUPABASE_URL / SUPABASE_SERVICE_KEY', ok: !!(process.env.SUPABASE_URL && (process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SECRET_KEY)) || H.DEMO(), uso: 'Imágenes, PDF, audio y video hasta 4 MB', nota: process.env.SUPABASE_URL ? '' : 'Sin Supabase: solo archivos de hasta 700 KB (se guardan en la base y hace falta VELTRIX_PUBLIC_URL)' },
        { k: 'chatea', nombre: 'Chatea Pro (token de la API)', env: chatea.tokenVar(s.n), ok: chatea.configurado(s.n), uso: 'Plantillas y envío por WhatsApp (chateapro.app/api)', nota: chatea.configurado(s.n) ? '' : 'Falta el token de Chatea: sin él los envíos y las plantillas funcionan en modo simulación' },
        { k: 'golden', nombre: 'Clave Golden (acciones sensibles)', env: 'GOLDEN_KEY', ok: !!KEY() || H.DEMO(), uso: 'Registro de la IA y decisiones nuevas que crean los chats de Claude' },
        { k: 'redis', nombre: 'Base de datos (Upstash Redis)', env: 'UPSTASH_REDIS_REST_URL / _TOKEN', ok: H.store.persistent || H.DEMO(), uso: 'Guarda decisiones, registro IA, clientes manuales' },
      ],
      demo: H.DEMO() && !process.env[s.tokenVar], limiteDropi: 50, restanteDropi: s.rl && Date.now() - s.rl.ts < 120000 ? s.rl.restante : null,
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

  // --- marcas de huella (riesgo) puestas a mano ---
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
    const r = await chatea.enviar(H.S().n, body, H, { demo: demoReq, subir: g2.subir });
    // registro de lo enviado desde el panel (consumo y «no repetir a quien ya recibió hoy»)
    if (!(r.body && r.body.simulado)) {
      try {
        const log = await H.store.get('golden', H.key('envios'), []);
        const tel = String(body.tel || '').replace(/\D/g, '').slice(-10), ok = (r.code || 200) < 300, ts = Date.now();
        if (body.plantilla) log.push({ ts, tel, tipo: 'plantilla', ok });
        for (const p of (body.piezas || []).slice(0, 5)) log.push({ ts, tel, tipo: p.tipo === 'archivo' ? 'archivo' : 'texto', ok });
        await H.store.set('golden', H.key('envios'), log.slice(-3000));
      } catch (e) { /* el registro nunca debe impedir responder */ }
    }
    return send(r.code || 200, r.body);
  }

  // --- acciones que no necesitan los pedidos (clientes a mano, pagos, huella de Dropi, Torre, consumo, archivos) ---
  const sx = await g2.simple(a, q, body, req, res, H, { subir: g2.subir });
  if (sx !== false) return;

  // --- resto: necesita los pedidos ---
  const todos = await H.allOrders(q.fresh === '1');
  const per = periodo(q);
  const ctx = await ctxActores(H);
  const anul = anuladosDe(todos, await H.store.get('golden', H.key('anulados'), []));
  const pOf = (o) => (o._p ||= prep(H, o, anul));
  const crudos = enPeriodo(todos, per);
  for (const o of crudos) pOf(o);
  const huellaD = await H.store.get('golden', H.key('huelladropi'), {});
  const pagosM = await H.store.get('golden', H.key('pagos'), {}), atribM = await H.store.get('golden', H.key('atrib'), {});
  const pagoPrevio = new Set(todos.filter((o) => /SIN/i.test(String(o.rate_type || '')) && !['cancelado'].includes(pOf(o).grupo)).map((o) => pOf(o).tel.slice(-10)));
  const pagos = (o) => pagosM[String(o.shop_order_number || '')] || pagosM[String(o.id)] || pagosM[pOf(o).tel.slice(-10)] || null;
  const AD_RE = /(?:anuncio|ad_name|utm_content|utm_term)\s*[:=]\s*([^|,;\n"]{2,80})/i;
  const rawTxt = (o) => [o.notes, o.note, o.observation, o.comments, o.source, o.origin, o.channel, o.utm_content, o.utm_term, o.ad_name].filter(Boolean).join(' | ');
  const atrib = (o) => { if (atribM[String(o.id)]) return atribM[String(o.id)]; const m = AD_RE.exec(rawTxt(o)); return m ? m[1].trim() : ''; };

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
    const items = todos.filter((o) => H.groupOf(o) === 'novedad' && !anul.has(String(o.id))).map((o) => {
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
    const ev = (o) => { const p = { ...pOf(o) }; p.pago = o.rate_type || ''; p.sig = o.orderdetails ? o.orderdetails.map((d) => d.product && d.product.id).filter((x) => x != null).sort().join(',') : ''; return { p, s: semaforo(p, { evaluar: H.evaluar, sem, huellaD, pagoPrevio }) }; };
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

  const fx = await g2.full(a, q, body, req, res, H, { todos, crudos, per, ctx, ACT, actorDe, cuenta, pautaDias, pOf, huellaD, pagos, atrib });
  if (fx !== false) return;
  return send(404, { error: 'Acción Golden desconocida' });
};

function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); }
module.exports.periodo = periodo;
module.exports.cuenta = cuenta;
module.exports.actorDe = actorDe;
