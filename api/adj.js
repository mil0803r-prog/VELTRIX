// Archivo adjunto público (solo cuando no hay Supabase): Chatea lo descarga por su dirección. El id es aleatorio y no se puede adivinar.
const store = require('./_store');
module.exports = async (req, res) => {
  const id = String((req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams)).id || '').replace(/[^a-f0-9]/g, '').slice(0, 40);
  if (id.length < 10) return res.status(404).end('No encontrado');
  const f = await store.get('adj', id, null);
  if (!f || Date.now() - f.ts > 7 * 864e5) return res.status(404).end('No encontrado');
  res.setHeader('Content-Type', f.mime); res.setHeader('Cache-Control', 'public, max-age=3600'); res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(200).end(Buffer.from(f.data, 'base64'));
};
