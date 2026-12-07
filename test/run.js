// Pruebas con datos simulados: node test/run.js
process.env.VELTRIX_DEMO = '1'; process.env.VELTRIX_PASSWORD = 'pw'; process.env.VELTRIX_SECRET = 's';
const assert = require('assert'), auth = require('../api/_auth'), panel = require('../api/_dropipanel'), dropi = require('../api/dropi');
const call = (h, req) => new Promise((ok) => {
  const res = { h: {}, setHeader(k, v) { this.h[k] = v; return this; }, status(c) { this.code = c; return this; }, json(b) { ok({ code: this.code, body: b }); }, end() { ok({ code: this.code }); } };
  h({ headers: {}, method: 'GET', query: {}, ...req }, res);
});
const ck = { cookie: 'vx_s=' + auth.make() };
(async () => {
  let r = await call(dropi, { query: { a: 'data' } }); assert.equal(r.code, 401, 'sin sesión → 401');
  r = await call(dropi, { headers: { cookie: 'vx_s=1.abc' }, query: { a: 'data' } }); assert.equal(r.code, 401, 'cookie falsa → 401');
  assert.ok(auth.checkPass('pw') && !auth.checkPass('x'));
  for (const c of [1, 2, 3, 4]) {
    r = await call(dropi, { headers: ck, query: { a: 'data', c: String(c), d: 'all' } });
    assert.equal(r.code, 200); const k = r.body.kpis;
    assert.equal(k.entregados + k.devueltos + k.cancelados + k.novedad + k.proceso, k.total, 'grupos suman el total (cuenta ' + c + ')');
    assert.ok(k.efectividad >= 0 && k.efectividad <= 100); assert.ok(r.body.transportadoras.length > 0);
  }
  r = await call(dropi, { headers: { ...ck, 'content-type': 'application/json' }, method: 'POST', query: { a: 'cuentas', c: '1' }, body: { n: 2, nombre: '  Carlos <b>Perez  ' } });
  assert.equal(r.body.cuentas[1].nombre, 'Carlos bPerez', 'renombrar limpia espacios y < >');
  r = await call(dropi, { headers: { ...ck, 'content-type': 'application/json' }, method: 'POST', query: { a: 'cuentas', c: '1' }, body: { n: 9, nombre: 'x' } }); assert.equal(r.code, 400, 'cuenta inválida');
  r = await call(dropi, { headers: { ...ck, 'content-type': 'application/json' }, method: 'POST', query: { a: 'cuentas', c: '1' }, body: { n: 2, nombre: '' } });
  assert.equal(r.body.cuentas[1].nombre, 'México 2', 'vacío restablece el nombre original');
  // cobertura (Excel de transportadoras): los totales deben coincidir con las hojas originales
  r = await call(dropi, { query: { a: 'cob' } }); assert.equal(r.code, 401, 'cobertura requiere sesión');
  r = await call(dropi, { headers: ck, query: { a: 'cob' } }); assert.equal(r.code, 200);
  const tot = Object.fromEntries(r.body.carriers.map((c) => [c.k, c.asentamientos]));
  assert.deepEqual(tot, { afimex: 7755, ampm: 8257, coordi: 16501, tiui: 11656, veloces: 1458, quality: 81263 }, 'asentamientos por transportadora');
  assert.equal(r.body.total, 126890, 'total general'); assert.equal(r.body.general.find((g) => g.nombre === 'NUEVO LEÓN').total, 11466, 'Nuevo León');
  assert.equal(r.body.carriers.find((c) => c.k === 'ampm').pausa, 1450, 'AMPM pausa temporal');
  r = await call(dropi, { headers: ck, query: { a: 'cobbuscar', q: '31000' } }); assert.equal(r.code, 200); assert.ok(r.body.total > 0 && r.body.grupos[0].cp === 31000, 'buscar por CP');
  r = await call(dropi, { headers: ck, query: { a: 'cobbuscar', q: 'polanco', c: 'coordi' } }); assert.ok(r.body.grupos.every((g) => g.cov.every((v) => v.k === 'coordi')), 'filtro de transportadora');
  r = await call(dropi, { headers: ck, query: { a: 'cobbuscar' } }); assert.equal(r.body.vacio, true, 'sin criterio no recorre todo');
  r = await call(dropi, { headers: ck, query: { a: 'cobestado', e: '99' } }); assert.equal(r.code, 400, 'estado inválido');
  r = await call(dropi, { headers: ck, query: { a: 'cobestado', e: '20' } }); assert.ok(r.body.municipios.length > 10 && r.body.estado === 'CIUDAD DE MÉXICO');
  for (const a of ['prov', 'huella', 'gest', 'cuentas', 'retiros', 'registro']) { r = await call(dropi, { headers: ck, query: { a, c: '1' } }); assert.equal(r.code, 200, a); }
  r = await call(dropi, { headers: { ...ck, 'content-type': 'application/json' }, method: 'POST', query: { a: 'retiros', c: '1' }, body: { banco: 'X', monto: 100, comision: 5 } });
  assert.equal(r.body.retiros[0].neta, 95); // separado por cuenta
  r = await call(dropi, { headers: ck, query: { a: 'retiros', c: '2' } }); assert.equal(r.body.retiros.length, 0, 'retiros separados por cuenta');
  r = await call(dropi, { headers: { ...ck, 'content-type': 'application/json' }, method: 'POST', query: { a: 'retiros', c: '1' }, body: { monto: -1 } }); assert.equal(r.code, 400);
  r = await call(dropi, { headers: ck, query: { a: 'nada', c: '1' } }); assert.equal(r.code, 404);
  for (const a of ['oficina', 'alertas', 'pagos', 'favs']) { r = await call(dropi, { headers: ck, query: { a, c: '1' } }); assert.equal(r.code, 200, a); }
  r = await call(dropi, { headers: ck, query: { a: 'data', c: '1', d: 'all' } });
  assert.ok(r.body.estados.length && r.body.zonas[0].utilidad !== undefined && r.body.kpis.diasMax >= 0 && r.body.kpis.fletes > 0 && r.body.kpis.fletePromedio > 0 && r.body.transportadoras[0].fleteProm > 0 && r.body.zonas[0].fleteProm > 0 && r.body.productos[0].unidades > 0, 'datos del resumen');
  const J = { ...ck, 'content-type': 'application/json' };
  r = await call(dropi, { headers: J, method: 'POST', query: { a: 'favs', c: '1' }, body: { op: 'add', item: { name: 'Prod X', prov: 'Prov Y', wa: '52 55 1234 5678' } } });
  assert.equal(r.body.dir['Prov Y'], '525512345678'); assert.equal(r.body.items[0].name, 'Prod X');
  r = await call(dropi, { headers: J, method: 'POST', query: { a: 'pagos', c: '1' }, body: { ids: [1, 2], pagado: true } }); assert.ok(r.body.pagados['1']);
  r = await call(dropi, { headers: J, method: 'POST', query: { a: 'pagos', c: '1' }, body: { ids: [1], pagado: false } }); assert.ok(!r.body.pagados['1'] && r.body.pagados['2']);
  r = await call(dropi, { headers: J, method: 'POST', query: { a: 'gest', c: '1' }, body: { id: 9, estado: 'seguimiento', fecha: '2026-12-01' } }); assert.equal(r.body.notas['9'].fecha, '2026-12-01');
  r = await call(dropi, { headers: J, method: 'POST', query: { a: 'colores', c: '1' }, body: { estado: 'Mi Estado Ñ', cls: 'e-inv' } }); assert.equal(r.body.colores['MI ESTADO N'], 'e-inv');
  r = await call(dropi, { headers: J, method: 'POST', query: { a: 'colores', c: '1' }, body: { estado: 'Mi Estado Ñ', cls: 'auto' } }); assert.ok(!r.body.colores['MI ESTADO N']);
  { // enlazar producto por ID: el costo del producto se usa en cada pedido
    r = await call(dropi, { headers: J, query: { a: 'data', c: '1', d: 'all' } });
    const top = r.body.productos[0], antes = r.body.pedidos.find((x) => x.prod === top.nombre);
    r = await call(dropi, { headers: J, method: 'POST', query: { a: 'enlazar', c: '1' }, body: { nombre: top.nombre, id: 'abc' } }); assert.equal(r.code, 400);
    r = await call(dropi, { headers: J, method: 'POST', query: { a: 'enlazar', c: '1' }, body: { nombre: top.nombre, id: 100 } }); assert.equal(r.code, 200); assert.equal(r.body.enlace.costo, 90);
    r = await call(dropi, { headers: J, query: { a: 'data', c: '1', d: 'all' } });
    assert.equal(r.body.productos[0].enlace.id, 100);
    const des = r.body.pedidos.find((x) => x.id === antes.id); assert.ok(des.enlazado && des.costo > 0, 'el pedido usa el costo enlazado');
    r = await call(dropi, { headers: J, method: 'POST', query: { a: 'enlazar', c: '1' }, body: { nombre: top.nombre, quitar: 1 } }); assert.deepEqual(r.body.enlaces, {});
  }
  const ped = (await call(dropi, { headers: ck, query: { a: 'data', c: '1', d: 'all' } })).body;
  assert.ok(ped.estados.some((e) => e.estado === 'EN RUTA'), 'mock con EN RUTA');
  const base = { name: 'Ana', surname: 'Pérez', phone: '+52 55 1234 5678', dir: 'Calle 1 #2, Col. Centro', state: 'Jalisco', city: 'Guadalajara', zip_code: '44100', rate_type: 'CON RECAUDO', products: [{ id: 100, name: 'X', price: 250, quantity: 2 }] };
  const POST = (b, c = '2') => call(dropi, { headers: J, method: 'POST', query: { a: 'crear', c }, body: b });
  for (const [mal, texto] of [[{ name: '' }, /nombre/], [{ phone: '123' }, /Teléfono/], [{ zip_code: '123' }, /postal/], [{ rate_type: 'X' }, /pago/], [{ products: [] }, /producto/i], [{ products: [{ id: 1, price: -1, quantity: 1 }] }, /Precio/], [{ products: [{ id: 1, price: 1, quantity: 0 }] }, /Cantidad/], [{ client_email: 'no' }, /Correo/]]) {
    r = await POST({ ...base, ...mal }); assert.equal(r.code, 400); assert.match(r.body.error, texto);
  }
  r = await POST(base); assert.equal(r.code, 200); assert.ok(r.body.ok && /^DEMO-/.test(r.body.orden.id) && r.body.orden.total === 500 && r.body.orden.demo);
  assert.ok(!JSON.stringify(r.body).includes('Ana') && !JSON.stringify(r.body).includes('Guadalajara'), 'sin datos del cliente en el historial');
  r = await POST(base); assert.equal(r.code, 409); assert.ok(r.body.duplicado);
  r = await POST({ ...base, forzar: true }); assert.equal(r.code, 200);
  r = await POST({ ...base, products: [{ id: 101, price: 10, quantity: 1 }] }); assert.equal(r.code, 200);
  r = await call(dropi, { headers: ck, query: { a: 'crear', c: '2' } }); assert.equal(r.body.ordenes.filter((o) => !o.dropi).length, 3); assert.ok(r.body.ordenes.some((o) => o.dropi && o.id), 'incluye pedidos que ya están en Dropi'); assert.ok(r.body.ordenes.every((o) => !('hash' in o)));
  r = await call(dropi, { headers: ck, query: { a: 'crear', c: '3' } }); assert.equal(r.body.ordenes.filter((o) => !o.dropi).length, 0, 'historial separado por cuenta');
  r = await call(dropi, { headers: ck, query: { a: 'productos', c: '1', q: 'faja' } }); assert.equal(r.code, 200); assert.ok(r.body.productos[0].variations.length === 6 && r.body.productos[0].suggested > 0);
  r = await call(dropi, { headers: ck, query: { a: 'productos', c: '1', id: '103' } }); assert.equal(r.body.productos.length, 1); assert.equal(r.body.productos[0].id, 103);
  r = await call(dropi, { headers: ck, query: { a: 'productos', c: '1', id: '99999' } }); assert.equal(r.body.productos.length, 0);
  r = await call(dropi, { headers: ck, query: { a: 'productos', c: '1', id: 'abc' } }); assert.equal(r.code, 400);
  r = await call(dropi, { headers: J, method: 'POST', query: { a: 'favs', c: '1' }, body: { op: 'add', item: { name: 'Fav con ID', prov: 'P', id: '103' } } }); assert.equal(r.body.items[0].id, 103);
  r = await call(dropi, { headers: J, method: 'POST', query: { a: 'favs', c: '1' }, body: { op: 'add', item: { name: 'Fav malo', prov: 'P', id: 'xx' } } }); assert.equal(r.code, 400);
  r = await call(dropi, { headers: J, method: 'POST', query: { a: 'favs', c: '1' }, body: { op: 'prov', name: 'Fav con ID', prov: 'Otro' } }); assert.equal(r.body.items[0].id, 103, 'editar proveedor conserva el ID');
  r = await call(dropi, { headers: ck, query: { a: 'productos', c: '1', id: '100' } });
  const v0 = r.body.productos[0].variations; assert.equal(v0.length, 6); assert.equal(v0[0].label, 'Color: Dorado'); assert.equal(v0[0].color, 'Dorado'); assert.equal(v0[1].stock, 0); assert.ok(v0[0].suggested > 0);
  assert.ok(/^https:/.test(r.body.productos[0].img), 'imagen https');
  r = await call(dropi, { headers: ck, query: { a: 'transportadoras', c: '1' } }); assert.ok(r.body.transportadoras.length >= 2 && r.body.transportadoras.every((t) => t.id >= 1 && t.name && t.n >= 0));
  const { buildOrderPayload, parseQuote } = require('../api/_dropipanel');
  const pl = buildOrderPayload({ rate_type: 'CON RECAUDO', total: 520.4, state: 'Jalisco', city: 'Guadalajara', name: 'A', surname: 'B', dir: 'C', phone: '5512345678', zip_code: '44100', client_email: '', colonia: 'X', notes: '', shop_order_id: '', distribution_company_id: 6,
    products: [{ id: 1, price: 260.2, quantity: 2 }, { id: 2, price: 10, quantity: 1, variation_id: 77 }] });
  assert.equal(pl.payment_method_id, 1); assert.equal(pl.type, 'FINAL_ORDER'); assert.equal(pl.total_order, 520); assert.ok(/^VX-\d+$/.test(pl.shop_order_id));
  assert.deepEqual(pl.distributionCompany, { id: 6 }); assert.ok(!('distribution_company_id' in pl) && pl.client_email === '' && !('notes' in pl)); assert.equal(pl.products[0].variation_id, null); assert.equal(pl.products[1].variation_id, 77); assert.equal(pl.calculate_costs_and_shiping, true);
  assert.deepEqual(parseQuote({ objects: [{ distribution_company: { id: 6, name: 'Veloces' }, shipping_cost: 99 }, { name: 'Tiui', id: 11, price: '120.5' }, { name: 'Afimex', error: 'sin cobertura' }] }).map((c) => [c.id, c.name, c.cost, !!c.error]), [[6, 'Veloces', 99, false], [11, 'Tiui', 120.5, false], [null, 'Afimex', null, true]]);
  r = await call(dropi, { headers: ck, query: { a: 'geo', c: '1', t: 'deps' } }); assert.equal(r.body.departamentos.length, 32);
  r = await call(dropi, { headers: ck, query: { a: 'geo', c: '1', t: 'ciudades', dep: '15' } }); assert.ok(r.body.ciudades.some((c) => c.name === 'Guadalajara') && r.body.ciudades[0].id > 0);
  r = await call(dropi, { headers: ck, query: { a: 'geo', c: '1', t: 'ciudades', dep: 'x' } }); assert.equal(r.code, 400);
  const Q = (b) => call(dropi, { headers: J, method: 'POST', query: { a: 'cotizar', c: '1' }, body: b });
  const prodsQ = [{ id: 100, price: 200, quantity: 1 }];
  r = await Q({ city: { id: 1501 }, zip_code: '44100', cod: true, products: prodsQ }); assert.equal(r.code, 200); assert.equal(r.body.carriers.length, 6); assert.ok(r.body.carriers.every((c) => c.cost > 0 || c.error));
  const cs = r.body.carriers[0].cost; r = await Q({ city: { id: 1501 }, zip_code: '44100', cod: false, products: prodsQ }); assert.ok(r.body.carriers[0].cost < cs, 'sin recaudo es más barato');
  r = await Q({ city: { id: 0 }, zip_code: '44100', products: prodsQ }); assert.equal(r.code, 400); r = await Q({ city: { id: 5 }, zip_code: '4', products: prodsQ }); assert.equal(r.code, 400); r = await Q({ city: { id: 5 }, zip_code: '44100', products: [] }); assert.equal(r.code, 400);
  r = await call(dropi, { headers: ck, query: { a: 'huella', c: '1', tel: '5555555555' } }); assert.equal(r.code, 200);
  r = await call(dropi, { headers: ck, query: { a: 'favoritos', c: '1' } }); assert.equal(r.code, 200); const fv = r.body.favoritos;
  assert.ok(fv.length >= 3 && fv.every((p) => p.d7.length === 7 && p.d30.length === 30 && /^https:/.test(p.img) && p.categoria && p.prov && p.stock >= 0), 'tarjetas de favoritos completas');
  assert.equal(fv[0].type, 'VARIABLE'); assert.ok(fv.some((p) => p.d30.some((d) => d.n > 0)), 'ventas propias por producto');
  // forma real de la respuesta del cotizador de Dropi (documentación oficial) y la del conector
  const real = parseQuote({ isSuccess: true, objects: [{ distributionCompany: { id: 6, name: 'VELOCES' }, transportadora: 'VELOCES', transportadora_id: 6, objects: { precioEnvio: 12050, trayecto: '' } }, { distributionCompany: { id: 11, name: 'TIUI' }, transportadora: 'TIUI', transportadora_id: 11, objects: { precioEnvio: 12800, trayecto: 'NACIONAL' } }] });
  assert.deepEqual(real.map((c) => [c.id, c.name, c.cost, c.trayecto]), [[6, 'Veloces', 12050, ''], [11, 'Tiui', 12800, 'NACIONAL']]);
  const mcp = parseQuote({ carriers: [{ carrier: 'VELOCES', shipping_cost: 16450, trajectory: '', error: null }, { carrier: 'AFIMEX', shipping_cost: null, error: 'La transportadora no está disponible para este envío.' }] });
  assert.deepEqual(mcp.map((c) => [c.id, c.name, c.cost, !!c.error]), [[null, 'Veloces', 16450, false], [null, 'Afimex', null, true]]);
  assert.deepEqual(parseQuote({ objects: [{ transportadora: 'SERVIENTREGA', transportadora_id: 1, objects: { precioEnvio: 1 } }, { transportadora: 'Quality Post', transportadora_id: 14, objects: { precioEnvio: 50 } }] }).map((c) => c.name), ['Quality-post'], 'solo transportadoras de México, con el nombre de Dropi México');
  r = await call(dropi, { headers: ck, query: { a: 'transportadoras', c: '1' } }); assert.ok(r.body.transportadoras.length >= 5 && r.body.transportadoras.every((t) => t.id > 0 && t.name), 'lista de transportadoras con ID aunque no haya pedidos');
  const { evaluar, semCtx } = require('../api/_dropipanel');
  const now = Date.now(), H = (id, g, dh, sig = 'a') => ({ id, g, ts: now - dh * 36e5, sig });
  const ctx = { byTel: { '5512345678': [H(1, 'entregado', 900), H(2, 'entregado', 800), H(3, 'entregado', 700)], '5500000001': [H(4, 'devolucion', 900), H(5, 'devolucion', 800)], '5500000002': [H(6, 'pendiente', 3, 'x,y')], '5500000003': [H(7, 'entregado', 3000), H(8, 'devolucion', 2000)] }, zonas: { 'Jalisco': { fin: 10, dev: 50 }, 'CDMX': { fin: 10, dev: 5 } } };
  const E = (o) => evaluar({ id: 99, tel: '5599999999', dir: 'Calle 12 #34, Col. Centro', depto: 'CDMX', pago: 'CON RECAUDO', ts: now, sig: 'a', ...o }, ctx);
  let ev = E({}); assert.equal(ev.estado, 'despacha'); assert.deepEqual(ev.motivos, ['Dirección completa', 'Cliente nuevo']);
  ev = E({ tel: '5512345678' }); assert.equal(ev.estado, 'despacha'); assert.ok(ev.motivos.includes('Recibe siempre') && ev.huella.entregados === 3);
  ev = E({ dir: 'Av. Principal esquina con la iglesia' }); assert.equal(ev.estado, 'confirmar'); assert.ok(ev.motivos.includes('Dirección sin número'));
  ev = E({ tel: '5500000001' }); assert.equal(ev.estado, 'frenado'); assert.ok(ev.motivos[0].startsWith('Rechazó 2 pedidos'));
  ev = E({ tel: '5500000003' }); assert.equal(ev.estado, 'confirmar'); assert.ok(ev.motivos.includes('Tuvo 1 devolución'), 'una devolución con un entregado = confirmar');
  ev = E({ tel: '5500000002', sig: 'x,y' }); assert.equal(ev.estado, 'frenado'); assert.ok(ev.motivos.includes('Mismo pedido dos veces hoy'));
  ev = E({ tel: '5500000002', sig: 'otro' }); assert.equal(ev.estado, 'confirmar'); assert.ok(ev.motivos.includes('Otro pedido hoy del mismo cliente'));
  ev = E({ tel: '123' }); assert.equal(ev.estado, 'frenado'); assert.ok(ev.motivos.includes('Teléfono incompleto'));
  ev = E({ depto: 'Jalisco' }); assert.equal(ev.estado, 'confirmar'); assert.ok(ev.motivos[0].startsWith('Zona con 50%'));
  ev = E({ depto: 'Jalisco', pago: 'SIN RECAUDO' }); assert.equal(ev.estado, 'despacha'); assert.ok(ev.motivos.includes('Ya pagó: sin recaudo'), 'prepagado no se frena por la zona');
  r = await call(dropi, { headers: ck, query: { a: 'semaforo', c: '1' } }); assert.equal(r.code, 200); const sm = r.body;
  assert.ok(sm.items.length >= 5 && sm.resumen.total === sm.items.length && sm.resumen.despacha + sm.resumen.confirmar + sm.resumen.frenado === sm.resumen.total, 'resumen suma el total');
  assert.ok(sm.items.every((x) => ['despacha', 'confirmar', 'frenado'].includes(x.estado) && x.motivos.length > 0 && x.id), 'todos con estado y motivo');
  assert.ok(sm.resumen.frenado >= 1 && sm.resumen.confirmar >= 1 && sm.resumen.despacha >= 1, 'el demo muestra los tres colores');
  assert.deepEqual(sm.items.map((x) => x.estado).filter((v, i, a) => a.indexOf(v) === i), ['frenado', 'confirmar', 'despacha'].filter((k) => sm.items.some((x) => x.estado === k)), 'ordenados: frenados primero');
  r = await call(dropi, { headers: ck, query: { a: 'semaforo', c: '1', tel: '5512345678', dir: 'x', rate: 'CON RECAUDO', depto: 'Jalisco', sig: '100' } }); assert.equal(r.code, 200); assert.ok(['despacha', 'confirmar', 'frenado'].includes(r.body.estado) && r.body.huella);
  // calculadora: reproduce las cifras de la calculadora de referencia (costos en Q, mostrados en S/ con factor 0.4539)
  const { calcular, semaforo, fin9 } = require('../public/calc.js'), K = 0.4539, near = (a, b, tol = 0.02, msg) => assert.ok(Math.abs(a - b) <= tol, (msg || '') + ' ' + a + ' vs ' + b);
  assert.deepEqual([288.83, 292.5, 289, 100, 5, 0].map(fin9), [289, 299, 289, 109, 9, 0]);
  const C = calcular({ costoUnidad: 59, unidades: 2, flete: 40, entregaDespacho: 70, entregaFinal: 70, cpa: 25, admin: 14.43, fulfillment: 0, utilidad: 22, pedidosDia: 5, entrega1: 70, objetivo: 5281, periodo: 'mes', entrega2: 70 });
  near(C.costos.prov * K, 53.56, .02, 'proveedor'); near(C.costos.flete * K, 25.94, .02, 'flete con devoluciones'); near(C.costos.cpa * K, 16.21, .02, 'CPA costeado'); near(C.costos.adm * K, 6.55, .02, 'admin');
  near(C.costos.total * K, 102.26, .02, 'costos totales'); near(C.precioRec * K, 131.10, .02, 'precio recomendado'); assert.equal(C.precioPub, 289, 'se publica terminando en 9');
  near(C.precioPub * K, 131.18, .02, 'precio publicar'); near(C.ganas * K, 28.92, .02, 'ganas'); near(C.tachado * K, 262.35, .03, 'precio tachado'); near(C.equilibrio * K, 102.26, .02, 'equilibrio');
  const [x1, x2, x3] = C.escalera; near(x1.costo * K, 75.48, .02); near(x1.precio * K, 99.40, .02); near(x1.ganas * K, 23.93, .02); near(x1.margen * 100, 24.1, .1);
  near(x3.costo * K, 129.04, .02); near(x3.precio * K, 167.49, .03); near(x3.ganas * K, 38.45, .03); near(x3.margen * 100, 23.0, .1); assert.ok(x2.actual && !x1.actual);
  near(C.o1.entregasDia, 3.5, .001); near(C.o1.gananciaDia * K, 101.22, .03); near(C.o1.utilidad30 * K, 3036.52, .5); near(C.o1.ventaMes * K, 13773.6, .5); near(C.o1.pautaDia * K, 56.74, .02);
  near(C.o2.entregasMes, 83, .15); near(C.o2.entregasDia, 2.76, .01); near(C.o2.pedidosMes, 118, .5); near(C.o2.pedidosDia, 3.95, .01); near(C.o2.ventaMes * K, 10872.94, 2); near(C.o2.pautaDia * K, 44.79, .05);
  assert.equal(semaforo(22).nivel, 'verde'); assert.equal(semaforo(16).nivel, 'amarillo'); assert.equal(semaforo(10).nivel, 'naranja'); assert.equal(semaforo(3).nivel, 'rojo');
  assert.equal(calcular({ costoUnidad: 0, flete: 0, cpa: 0 }).precioPub, 0, 'sin costos no hay precio'); assert.ok(Number.isFinite(calcular({ costoUnidad: 10, entregaFinal: 0, entregaDespacho: 0 }).precioPub), 'entrega 0% no revienta');
  const CD = { unidades: 2, costoUnidad: 59, flete: 40, entregaDespacho: 70, entregaFinal: 70, cpa: 25, admin: 14.43, fulfillment: 0, utilidad: 22, pedidosDia: 5, objetivo: 5281, moneda: 'mxn', periodo: 'mes', nombre: 'Acid Uric x2' };
  r = await call(dropi, { headers: J, method: 'POST', query: { a: 'calculos', c: '1' }, body: { nombre: 'Acid Uric', datos: CD } }); assert.equal(r.code, 200); assert.equal(r.body.calculos[0].datos.costoUnidad, 59);
  r = await call(dropi, { headers: J, method: 'POST', query: { a: 'calculos', c: '1' }, body: { nombre: 'Malo', datos: { ...CD, flete: -5 } } }); assert.equal(r.code, 400);
  r = await call(dropi, { headers: J, method: 'POST', query: { a: 'calculos', c: '1' }, body: { nombre: '', datos: CD } }); assert.equal(r.code, 400);
  const id = (await call(dropi, { headers: ck, query: { a: 'calculos', c: '1' } })).body.calculos[0].id;
  r = await call(dropi, { headers: { ...ck, 'content-type': 'application/json' }, method: 'DELETE', query: { a: 'calculos', c: '1', id: String(id) } }); assert.equal(r.body.calculos.length, 0);
  console.log('OK: todas las pruebas pasaron');
})().catch((e) => { console.error('FALLÓ:', e.message); process.exit(1); });
