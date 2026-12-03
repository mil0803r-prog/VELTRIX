// Asistente de cobertura: prueba con un servidor "OpenAI" falso (sin gastar saldo).
const http = require('http'), assert = require('assert');
const seen = [];
const srv = http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c)); req.on('end', () => {
    const b = JSON.parse(raw || '{}'); seen.push({ url: req.url, auth: req.headers.authorization, b });
    const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (b.messages.some((m) => /boom/.test(m.content || ''))) return send(401, { error: { message: 'bad key' } });
    const last = b.messages[b.messages.length - 1];
    if (last.role === 'tool') {
      const data = JSON.parse(last.content);
      return send(200, { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Más rápido: **' + data.estados[0].estado + '** (' + data.estados[0].promedioDias + ' días).' } }] });
    }
    return send(200, { choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'ranking_estados', arguments: JSON.stringify({ bodega: 'VALLE MÉXICO', min_asentamientos: 300 }) } }] } }] });
  });
}).listen(0, async () => {
  try {
    delete process.env.OPENAI_API_KEY;
    const ia = require('../api/_cobia'), req = { headers: {}, socket: { remoteAddress: '1.1.1.1' } };
    let r = await ia.chat(req, { messages: [{ role: 'user', content: 'hola' }] });
    assert.equal(r.code, 503); assert.equal(r.body.sinIA, true, 'sin clave avisa y no revienta');
    process.env.OPENAI_API_KEY = 'sk-test'; process.env.OPENAI_BASE_URL = 'http://127.0.0.1:' + srv.address().port;
    r = await ia.chat(req, { messages: [] }); assert.equal(r.code, 400, 'sin pregunta');
    r = await ia.chat(req, { messages: [{ role: 'assistant', content: 'x' }] }); assert.equal(r.code, 400, 'debe terminar en una pregunta del usuario');
    r = await ia.chat(req, { messages: [{ role: 'user', content: '¿En qué estados llega más rápido?' }] });
    assert.equal(r.code, 200); assert.match(r.body.respuesta, /CIUDAD DE MÉXICO/); assert.deepEqual(r.body.herramientas, ['ranking_estados']);
    assert.equal(seen.length, 2, 'una vuelta de herramienta'); const first = seen[0].b;
    assert.equal(seen[0].auth, 'Bearer sk-test'); assert.equal(first.model, 'gpt-4.1-mini');
    assert.ok(first.tools.length === 4 && first.messages[0].role === 'system' && first.messages[0].content.includes('Dropi'), 'envía herramientas e instrucciones');
    const tr = seen[1].b.messages; assert.equal(tr[tr.length - 2].tool_calls[0].id, 'call_1'); assert.equal(tr[tr.length - 1].tool_call_id, 'call_1');
    r = await ia.chat(req, { messages: [{ role: 'user', content: 'boom' }] }); assert.equal(r.code, 502, 'clave inválida');
    // herramientas con datos reales y errores
    assert.ok(ia.ejecutar('detalle_estado', { estado: 'Jalisco' }).transportadoras.length > 2);
    assert.ok(ia.ejecutar('detalle_estado', { estado: 'Narnia' }).error);
    assert.ok(ia.ejecutar('resumen_transportadoras', {}).length === 6);
    console.log('OK ia: asistente con herramientas, herramientas y errores');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { srv.close(); }
});
