const auth = require('./_auth');
const panel = require('./_dropipanel');
const cob = require('./_cobertura');
const ia = require('./_cobia');
const meta = require('./_meta');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  // Los chats de Claude no tienen sesión: solo para el registro de la IA, las decisiones y los datos que ellos guardan, entran con la clave Golden.
  const qa = (req.query || {}).a || '';
  const kk = process.env.GOLDEN_KEY || '', kg = String((req.headers && req.headers['x-golden-key']) || '');
  const maquina = /^(gdia|gddecisiones|gdpagos|gdhuelladropi|gdtorre|gdclientesmano|gdatrib)$/.test(qa) && kk && kg.length === kk.length && require('crypto').timingSafeEqual(Buffer.from(kg), Buffer.from(kk));
  if (!maquina && !auth.valid(req)) return res.status(401).json({ error: 'Sesión requerida' });
  if (req.method !== 'GET' && !/application\/json/.test(req.headers['content-type'] || '') && req.method !== 'DELETE')
    return res.status(415).json({ error: 'Se espera JSON' });
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  if (req.method === 'GET' && q.a === 'mcpinfo') return res.status(200).json({ configurado: !!process.env.VELTRIX_MCP_KEY }); // solo dice si hay clave, nunca la muestra
  if (req.method === 'GET' && /^cob/.test(q.a || '')) {
    try { const r = cob.handle(q); if (r && r.error) return res.status(r.code || 400).json({ error: r.error }); if (r) return res.status(200).json(r); }
    catch (e) { return res.status(500).json({ error: 'No se pudo leer la cobertura: ' + e.message }); }
  }
  if (req.method === 'GET' && /^meta/.test(q.a || '')) {
    try { const r = await meta.handle(q); if (r && r.error) return res.status(r.code || 400).json({ error: r.error, sinMeta: r.sinMeta || undefined }); if (r) return res.status(200).json(r); }
    catch (e) { return res.status(500).json({ error: 'No se pudo leer Meta Ads: ' + e.message }); }
  }
  if (req.method === 'POST' && q.a === 'cobia') {
    try { const r = await ia.chat(req, req.body && typeof req.body === 'object' ? req.body : {}); return res.status(r.code).json(r.body); }
    catch (e) { return res.status(500).json({ error: 'El asistente falló: ' + e.message }); }
  }
  return panel.handle(req, res);
};
