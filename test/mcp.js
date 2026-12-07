// MCP de direcciones: acceso con clave, herramientas y orden por días de entrega.
const assert = require('assert');
const mcp = require('../api/mcp');
const mkres = () => { const r = { code: 0, headers: {}, body: undefined, setHeader(k, v) { r.headers[k] = v; }, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; }, end() { return r; } }; return r; };
const call = async (method, body, headers = {}) => { const res = mkres(); await mcp({ method, headers, body }, res); return res; };
(async () => {
  delete process.env.VELTRIX_MCP_KEY;
  assert.equal((await call('POST', {}, {})).code, 503, 'sin clave configurada no responde');
  process.env.VELTRIX_MCP_KEY = 'clave-de-prueba-1234';
  assert.equal((await call('POST', {}, {})).code, 401);
  assert.equal((await call('POST', {}, { authorization: 'Bearer mala' })).code, 401);
  const H = { authorization: 'Bearer clave-de-prueba-1234' };
  assert.equal((await call('GET', null, H)).code, 405);
  const rpc = async (method, params, id = 1) => (await call('POST', { jsonrpc: '2.0', id, method, params }, H)).body;
  let r = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(r.result.serverInfo.name, 'veltrix-direcciones');
  assert.equal((await call('POST', { jsonrpc: '2.0', method: 'notifications/initialized' }, H)).code, 202);
  r = await rpc('tools/list'); assert.deepEqual(r.result.tools.map((t) => t.name), ['validar_direccion', 'transportadora_mas_rapida', 'validar_mensaje_cliente']);
  const tool = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;
  // dirección correcta
  let t = await tool('validar_direccion', { estado: 'Estado de México', municipio: 'Naucalpan de Juárez', colonia: 'Campo Militar 1', codigo_postal: '53533' });
  assert.equal(t.isError, false); let d = t.structuredContent;
  assert.equal(d.valida, true); assert.equal(d.veredicto, 'cubierta'); assert.equal(d.direccion_corregida.colonia, 'CAMPO MILITAR 1');
  const dias = d.entrega.orden.map((x) => x.dias); assert.deepEqual(dias, [...dias].sort((a, b) => a - b), 'ordenadas por días');
  assert.ok(d.entrega.mas_rapida && d.entrega.mas_rapida.dias === dias[0]);
  assert.equal(d.entrega.bodega_origen, 'Valle');
  // colonia que no es del CP
  d = (await tool('validar_direccion', { estado: 'Jalisco', municipio: 'Naucalpan', colonia: 'Inventada', codigo_postal: '53533' })).structuredContent;
  assert.equal(d.valida, false); assert.equal(d.colonia.ok, false); assert.ok(d.colonia.colonias_del_codigo_postal.includes('CAMPO MILITAR 1')); assert.equal(d.entrega.aproximado_por_codigo_postal, true);
  assert.equal(d.direccion_corregida.estado, 'MÉXICO');
  // solo CP
  d = (await tool('transportadora_mas_rapida', { codigo_postal: '53533', bodega: 'Valle' })).structuredContent;
  assert.ok(d.existe && d.mas_rapida.transportadora);
  d = (await tool('transportadora_mas_rapida', { codigo_postal: '00000' })).structuredContent; assert.equal(d.existe, false);
  t = await tool('transportadora_mas_rapida', { codigo_postal: '12' }); assert.equal(t.isError, true);
  // mensaje del cliente con emojis
  d = (await tool('validar_mensaje_cliente', { mensaje: '👤 Nombre: A\n📍 Estado: Estado de México\n🏙️ Municipio: Naucalpan de Juárez\n🏘️ Colonia: Campo Militar 1\n📮 Código postal: 53533' })).structuredContent;
  assert.equal(d.valida, true); assert.equal(d.datos_leidos.cp, '53533');
  assert.equal((await rpc('nada')).error.code, -32601);
  assert.equal((await rpc('tools/call', { name: 'x' })).error.code, -32602);
  console.log('OK mcp: clave, herramientas, validación de dirección y transportadora más rápida');
})().catch((e) => { console.error('FALLÓ:', e.message); process.exit(1); });
