// Panel Golden: acciones gd* en demostración (sin Dropi real, sin Chatea, sin Meta en vivo).
const assert = require('assert');
process.env.VELTRIX_DEMO = '1'; process.env.GOLDEN_KEY = 'clave-test'; delete process.env.META_ACCESS_TOKEN; delete process.env.CHATEA_TOKEN; delete process.env.CHATEA_API_BASE;
const h = require('../api/_dropipanel.js');
const call = (q, method = 'GET', body, headers = {}) => new Promise((r) => { const res = { status(c) { this.c = c; return this; }, json(b) { r({ code: this.c, body: b }); } }; h.handle({ method, query: { c: 1, d: 'all', ...q }, body, headers }, res); });
(async () => {
  let r = await call({ a: 'gdresumen' }); assert.equal(r.code, 200);
  const c = r.body.cuentaPaso;
  assert.equal(c.utilEstimada, c.totalSiLlega - c.ads - c.devoluciones - c.gestionPagada - c.gestionSiLlega, 'la cuenta paso a paso cuadra');
  assert.equal(c.utilRecibida, c.recibido - c.ads - c.devoluciones - c.gestionPagada);
  assert.ok(c.utilConservadora <= c.utilEstimada + 1);
  r = await call({ a: 'gdnovedades' }); assert.ok(r.body.total > 0 && r.body.items[0].horas >= r.body.items[r.body.items.length - 1].horas);
  r = await call({ a: 'gdactores' }); assert.equal(r.body.actores.length, 4); assert.ok(r.body.actores.reduce((a, x) => a + x.pedidos, 0) > 0);
  r = await call({ a: 'gdsemaforo' }); assert.ok(r.body.contadores.sinGuia > 0 && r.body.items.some((x) => x.semaforo));
  // registro de la IA: exige clave
  r = await call({ a: 'gdia' }, 'POST', { id: '10004', accion: 'crear' }); assert.equal(r.code, 401);
  r = await call({ a: 'gdia' }, 'POST', { id: '10004', accion: 'crear', chat: 'chat-1', key: 'clave-test' }); assert.equal(r.code, 200); assert.equal(r.body.total, 1);
  r = await call({ a: 'gdactores' }); assert.equal(r.body.actores.find((x) => x.k === 'claude').pedidos, 1, 'el pedido registrado cuenta como Claude');
  // decisiones: crear con clave, responder con sesión
  r = await call({ a: 'gddecisiones' }, 'POST', { op: 'nueva', pregunta: '¿Qué hacemos?', opciones: ['A', 'B'] }); assert.equal(r.code, 401);
  r = await call({ a: 'gddecisiones' }, 'POST', { op: 'nueva', key: 'clave-test', pregunta: '¿Qué hacemos?', opciones: ['A', 'B'], multiple: true }); assert.equal(r.body.pendientes.length, 1);
  const id = r.body.pendientes[0].id;
  r = await call({ a: 'gddecisiones' }, 'POST', { op: 'responder', id, elegidas: ['Z'] }); assert.equal(r.code, 400);
  r = await call({ a: 'gddecisiones' }, 'POST', { op: 'responder', id, elegidas: ['A', 'B'], nota: 'ok' }); assert.equal(r.body.pendientes.length, 0); assert.equal(r.body.respondidas[0].respuesta.elegidas.length, 2);
  // efectividad, finanzas, clientes, pauta
  r = await call({ a: 'gdefectividad', dim: 'ciudades' }); assert.ok(r.body.items.length && r.body.kpis.efectividad > 0);
  r = await call({ a: 'gdefectividad', modo: 'todo' }); assert.equal(r.code, 200); assert.ok(r.body.estados.length);
  r = await call({ a: 'gdfinanzas' }); assert.equal(r.body.cifras.length, 7);
  r = await call({ a: 'gdclientesmano' }, 'POST', { nombre: 'Ana', tel: '12' }); assert.equal(r.code, 400);
  r = await call({ a: 'gdclientesmano' }, 'POST', { nombre: 'Ana Test', tel: '525500001111', depto: 'CDMX' }); assert.equal(r.body.clientes.length, 1);
  r = await call({ a: 'gdclientes', f: 'manual' }); assert.equal(r.body.items.length, 1);
  r = await call({ a: 'gdpauta' }); assert.equal(r.code, 200); assert.ok(r.body.gastoMx > 0, 'convierte el gasto de Meta a pesos');
  r = await call({ a: 'gdpedido', id: '10004' }); assert.equal(r.code, 200); assert.ok(r.body.movimientos.length); assert.equal(r.body.ia.accion, 'crear');
  // Chatea sin token: simulación, nunca envío real
  r = await call({ a: 'gdplantillas' }); assert.ok(r.body.sinChatea && r.body.plantillas.length);
  r = await call({ a: 'gdenviar' }, 'POST', { tel: '525500001111', nombre: 'Ana', piezas: [{ tipo: 'texto', texto: 'Hola' }] }); assert.equal(r.code, 400, 'exige confirmar nombre y número');
  r = await call({ a: 'gdenviar' }, 'POST', { tel: '525500001111', nombre: 'Ana', confirmacion: { nombre: 'Ana', tel: '525500001111' }, piezas: [{ tipo: 'texto', texto: '{Hola|Buenas} {nombre}' }] }); assert.ok(r.body.simulado && r.body.enviados === 1);
  r = await call({ a: 'gdenviar' }, 'POST', { tel: '525500001111', nombre: 'Ana', confirmacion: { nombre: 'Ana', tel: '525500001111' }, piezas: [{ tipo: 'archivo', archivo: { mime: 'application/x-msdownload', data: 'x' } }] }); assert.equal(r.code, 400);
  r = await call({ a: 'gdsalud' }); assert.ok(r.body.conexiones.find((x) => x.k === 'chatea' && !x.ok));
  const ia = require('../api/_cobia');
  const g = await ia.golden('golden_finanzas', { periodo: 'all' }, 1); assert.equal(g.gdfinanzas.cifras.length, 7, 'el asistente lee la pestaña Finanzas');
  const l = await ia.golden('golden_logistica', {}, 1); assert.ok(l.gdnovedades.items.length <= 15 && l.gdresumen.cuentaPaso && l.gdactores.actores.length === 4);
  console.log('OK golden: cuenta, novedades, actores, IA, decisiones, semáforo, efectividad, finanzas, clientes, pauta y Chatea simulado');
})().catch((e) => { console.error(e); process.exit(1); });
