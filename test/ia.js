// Asistente de cobertura: prueba con un servidor "Anthropic" falso (sin gastar saldo).
const http = require('http'), assert = require('assert');
const seen = []; let rejectFallbacks = false;
const srv = http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c)); req.on('end', () => {
    const b = JSON.parse(raw || '{}'); seen.push({ url: req.url, b });
    const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (rejectFallbacks && b.fallbacks) return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'fallbacks: unsupported' } });
    const last = b.messages[b.messages.length - 1];
    const base = { id: 'msg_1', type: 'message', role: 'assistant', model: b.model, usage: { input_tokens: 1, output_tokens: 1 } };
    if (Array.isArray(last.content) && last.content[0].type === 'tool_result') {
      const data = JSON.parse(last.content[0].content);
      return send(200, { ...base, stop_reason: 'end_turn', content: [{ type: 'text', text: 'Más rápido: **' + data.estados[0].estado + '** (' + data.estados[0].promedioDias + ' días).' }] });
    }
    return send(200, { ...base, stop_reason: 'tool_use', content: [{ type: 'text', text: 'Consulto.' }, { type: 'tool_use', id: 'toolu_1', name: 'ranking_estados', input: { bodega: 'VALLE MÉXICO', min_asentamientos: 300 } }] });
  });
}).listen(0, async () => {
  try {
    delete process.env.ANTHROPIC_API_KEY;
    const ia = require('../api/_cobia'), req = { headers: {}, socket: { remoteAddress: '1.1.1.1' } };
    let r = await ia.chat(req, { messages: [{ role: 'user', content: 'hola' }] });
    assert.equal(r.code, 503); assert.equal(r.body.sinIA, true, 'sin clave avisa y no revienta');
    process.env.ANTHROPIC_API_KEY = 'sk-test'; process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:' + srv.address().port;
    r = await ia.chat(req, { messages: [] }); assert.equal(r.code, 400, 'sin pregunta');
    r = await ia.chat(req, { messages: [{ role: 'assistant', content: 'x' }] }); assert.equal(r.code, 400, 'debe terminar en una pregunta del usuario');
    r = await ia.chat(req, { messages: [{ role: 'user', content: '¿En qué estados llega más rápido?' }] });
    assert.equal(r.code, 200); assert.match(r.body.respuesta, /CIUDAD DE MÉXICO/); assert.deepEqual(r.body.herramientas, ['ranking_estados']);
    assert.equal(seen.length, 2, 'una vuelta de herramienta'); const first = seen[0].b;
    assert.equal(first.model, 'claude-opus-5-5'); assert.ok(first.tools.length === 4 && first.system.includes('Dropi'), 'envía herramientas e instrucciones');
    assert.ok(!('temperature' in first) && !('tool_choice' in first), 'sin parámetros removidos en Opus 5.5');
    assert.equal(first.fallbacks, 'default', 'pide el respaldo por rechazo');
    const tr = seen[1].b.messages; assert.equal(tr[tr.length - 2].role, 'assistant', 'devuelve el turno del asistente tal cual'); assert.equal(tr[tr.length - 1].content[0].tool_use_id, 'toolu_1');
    // si el servidor rechaza "fallbacks", reintenta sin él
    seen.length = 0; rejectFallbacks = true; const ia2 = r;
    r = await ia.chat(req, { messages: [{ role: 'user', content: 'otra vez' }] });
    assert.equal(r.code, 200); assert.ok(seen.some((s) => !s.b.fallbacks), 'reintenta sin fallbacks');
    // herramientas con datos reales y errores
    assert.ok(ia.ejecutar('detalle_estado', { estado: 'Jalisco' }).transportadoras.length > 2);
    assert.ok(ia.ejecutar('detalle_estado', { estado: 'Narnia' }).error);
    assert.ok(ia.ejecutar('resumen_transportadoras', {}).length === 6);
    console.log('OK ia: asistente con herramientas, respaldo y límites');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { srv.close(); }
});
