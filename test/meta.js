// Meta Ads: prueba con un Graph API falso. Verifica que solo se lee la cuenta fija y que el token no se filtra.
const http = require('http'), assert = require('assert');
const seen = []; let calls2 = 0;
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); seen.push(u); const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (u.searchParams.get('access_token') === 'malo') return send(400, { error: { message: 'Invalid OAuth access token malo', code: 190 } });
  const p = u.pathname.replace('act_2002','act_1426099046336722');
  if (p === '/v23.0/me/adaccounts') return send(200, { data: [{ account_id: '1426099046336722', name: 'ERICK LANZADOR mx', currency: 'PEN', account_status: 1, timezone_name: 'America/Lima', amount_spent: '84230', balance: '0' }, { account_id: '2002', name: 'Segunda mx', currency: 'MXN', account_status: 1, timezone_name: 'America/Mexico_City', amount_spent: '10000', balance: '0' }] });
  if (u.pathname.startsWith('/v23.0/act_2002')) calls2++;
  if (u.pathname === '/v23.0/act_2002') return send(200, { account_id: '2002', name: 'Segunda mx', currency: 'MXN', account_status: 1, amount_spent: '10000', balance: '0' });
  if (p === '/v23.0/act_1426099046336722') return send(200, { name: 'ERICK LANZADOR mx', currency: 'PEN', account_status: 1, timezone_name: 'America/Lima', amount_spent: '84230', balance: '0' });
  if (p === '/v23.0/act_1426099046336722/insights') {
    const lv = u.searchParams.get('level'), act = [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '10' }, { action_type: 'link_click', value: '50' }, { action_type: 'omni_purchase', value: '2' }], av = [{ action_type: 'omni_purchase', value: '600' }];
    const row = { spend: '100', impressions: '10000', reach: '8000', clicks: '300', inline_link_clicks: '200', frequency: '1.25', actions: act, action_values: av };
    if (u.searchParams.get('time_increment')) return send(200, { data: [{ ...row, date_start: '2026-12-02' }, { ...row, date_start: '2026-12-01' }] });
    if (u.searchParams.get('breakdowns') === 'region') return send(200, { data: [{ ...row, region: 'Jalisco' }] });
    if (lv === 'campaign') return send(200, { data: [{ ...row, campaign_id: '11', campaign_name: 'C1' }] });
    return send(200, { data: [{ ...row, date_start: '2026-12-01' }] });
  }
  if (p === '/v23.0/act_1426099046336722/campaigns') return send(200, { data: [{ id: '11', name: 'C1', effective_status: 'ACTIVE', objective: 'OUTCOME_ENGAGEMENT', daily_budget: '2500' }, { id: '12', name: 'C2 nueva', effective_status: 'ACTIVE', objective: 'OUTCOME_SALES' }] });
  send(404, { error: { message: 'no simulado ' + p } });
}).listen(0, async () => {
  try {
    process.env.META_GRAPH_BASE = 'http://127.0.0.1:' + srv.address().port; delete process.env.META_ACCESS_TOKEN; delete process.env.VELTRIX_DEMO;
    const m = require('../api/_meta');
    let r = await m.handle({ a: 'meta' }); assert.ok(r.instantanea && r.totales.gasto === 282.48 && r.dias.length === 13, 'sin token sirve la copia real de la cuenta mx');
    r = await m.handle({ a: 'metaniveles', nivel: 'ad' }); assert.ok(r.filas.length >= 20 && r.filas.every((x) => x.id)); r = await m.handle({ a: 'metareg' }); assert.equal(r.filas[0].region, 'Guatemala');
    r = await m.handle({ a: 'metacuenta' }); assert.equal(r.nombre, 'ERICK LANZADOR mx');
    process.env.META_ACCESS_TOKEN = 'tok-secreto';
    // por defecto (sin META_AD_ACCOUNT_ID) solo la cuenta mx, pedida directo
    seen.length = 0; r = await m.handle({ a: 'metacuenta' }); assert.equal(r.id, '1426099046336722'); assert.ok(!seen.some((u) => u.pathname.includes('me/adaccounts')), 'sin listar las demás'); assert.equal(r.cuentas.length, 1);
    process.env.META_AD_ACCOUNT_ID = ''; // vacía = todas las del token
    // una sola cuenta (por id): sin conversión
    r = await m.handle({ a: 'metacuenta', cta: '1426099046336722' }); assert.equal(r.nombre, 'ERICK LANZADOR mx'); assert.equal(r.gastoTotal, 842.3); assert.equal(r.activa, true); assert.equal(r.moneda, 'PEN');
    r = await m.handle({ a: 'meta', p: 'last_30d', cta: '1426099046336722' }); assert.equal(r.totales.gasto, 100); assert.equal(r.totales.compras, 2); assert.equal(r.totales.roas, 6); assert.equal(r.totales.cpa, 50); assert.equal(r.totales.conversaciones, 10); assert.equal(r.totales.ctr, 2); assert.equal(r.dias[0].fecha, '2026-12-01', 'días ordenados');
    // sin elegir cuenta: nunca se mezclan, se usa solo la primera y se lista el resto para elegir
    r = await m.handle({ a: 'metacuenta' }); assert.equal(r.id, '1426099046336722'); assert.equal(r.moneda, 'PEN'); assert.equal(r.cuentas.length, 2);
    seen.length = 0; calls2 = 0; r = await m.handle({ a: 'meta', p: 'last_30d' }); assert.equal(r.totales.gasto, 100, 'una sola cuenta, sin sumar'); assert.equal(calls2, 0);
    r = await m.handle({ a: 'meta', p: 'last_30d', cta: '2002' }); assert.equal(r.totales.gasto, 100); assert.ok(calls2 > 0, 'la otra cuenta se pide aparte');
    r = await m.handle({ a: 'metaniveles', nivel: 'campaign', cta: '1426099046336722' }); assert.equal(r.filas.length, 2, 'incluye campañas sin gasto');
    const c1 = r.filas.find((x) => x.id === '11'), c2 = r.filas.find((x) => x.id === '12');
    assert.equal(c1.resultados, 10); assert.equal(c1.tipoResultado, 'conversaciones'); assert.equal(c1.costoResultado, 10); assert.equal(c1.presupuestoDia, 25);
    assert.equal(c2.gasto, 0); assert.equal(c2.resultados, 0);
    r = await m.handle({ a: 'metareg', cta: '1426099046336722' }); assert.equal(r.filas[0].region, 'Jalisco');
    // actualización: recargar no consulta a Meta; Actualizar sí, pero no antes de 2 minutos
    seen.length = 0; r = await m.handle({ a: 'meta', p: 'last_30d' }); assert.equal(seen.length, 0, 'recargar la página no consulta a Meta'); assert.ok(r.actualizado && r.proxima > Date.now());
    seen.length = 0; r = await m.handle({ a: 'meta', p: 'last_30d', fresh: '1' }); assert.equal(seen.length, 0, 'Actualizar antes de 2 min sirve lo guardado'); assert.ok(r.esperar > 0 && r.esperar <= 120);
    const st = require('../api/_store'); const key = require('crypto').createHash('sha256').update('tok-secreto|').digest('hex').slice(0, 8) + '|meta|' + JSON.stringify({ p: 'last_30d', d: '', h: '', n: '', c: '' }); const h = await st.get('metacache', key, null); h.ts -= 130000; await st.set('metacache', key, h);
    seen.length = 0; r = await m.handle({ a: 'meta', p: 'last_30d', fresh: '1' }); assert.ok(seen.length > 0, 'pasados 2 min, Actualizar vuelve a leer Meta'); assert.equal(r.esperar, 0);
    // elegir una cuenta no consulta la otra
    calls2 = 0; await m.handle({ a: 'metaniveles', nivel: 'ad', cta: '1426099046336722' }); assert.equal(calls2, 0, 'solo la cuenta pedida');
    r = await m.handle({ a: 'meta', p: 'rm -rf', desde: 'x' }); assert.equal(r.rango, 'last_7d', 'periodo inválido -> valor seguro');
    // por ID en la variable: no usa la lista del token
    process.env.META_AD_ACCOUNT_ID = '2002'; seen.length = 0; r = await m.handle({ a: 'metacuenta', fresh: '1' }); assert.ok(!seen.some((u) => u.pathname.includes('me/adaccounts'))); assert.equal(r.nombre, 'Segunda mx'); process.env.META_AD_ACCOUNT_ID = '';
    process.env.META_ACCESS_TOKEN = 'malo'; r = await m.handle({ a: 'metacuenta' }); assert.equal(r.code, 401); assert.ok(!/malo/.test(r.error), 'el token no se filtra en el error');
    console.log('OK meta: todas las cuentas, conversión a MXN, actualización cada 2 min y errores');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { srv.close(); }
});
