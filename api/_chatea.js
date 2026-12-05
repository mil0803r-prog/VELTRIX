// Adaptador de Chatea Pro (WhatsApp). Necesita CHATEA_TOKEN (cuenta 1) o CHATEA_TOKEN_<n> y la dirección de la API
// en CHATEA_API_BASE. Sin token todo funciona en SIMULACIÓN: nada se envía y la respuesta lo dice.
// ATENCIÓN: la forma exacta de la API de Chatea (rutas y campos) hay que confirmarla con su documentación; las rutas
// se pueden ajustar sin tocar código con CHATEA_PATH_TEMPLATES y CHATEA_PATH_SEND.
const tokenVar = (n) => (Number(n) === 1 ? 'CHATEA_TOKEN' : 'CHATEA_TOKEN_' + n);
// Con un solo Chatea basta CHATEA_TOKEN: lo usan todas las cuentas de Dropi (salvo que una tenga el suyo).
const token = (n) => process.env[tokenVar(n)] || process.env.CHATEA_TOKEN || '';
const configurado = (n) => !!(token(n) && process.env.CHATEA_API_BASE);
const base = () => String(process.env.CHATEA_API_BASE || '').replace(/\/+$/, '');

const DEMO_PLANTILLAS = [
  { nombre: 'confirmacion_pedido', categoria: 'utility', estado: 'APPROVED', cuerpo: 'Hola {{1}}, recibimos tu pedido de {{2}} por un valor de {{3}}. ¿Nos confirmas que tus datos de envío son correctos para despacharlo?', variables: ['Nombre del cliente (va después de «Hola»)', 'Producto (va después de «recibimos tu pedido de»)', 'Valor (va después de «por un valor de»)'], botones: ['Sí, confirmo', 'Quiero cambiar algo'] },
  { nombre: 'guia_generada', categoria: 'utility', estado: 'APPROVED', cuerpo: 'Hola {{1}}, tu pedido salió con la transportadora {{2}}. Tu número de guía es {{3}}. Puedes ver tu guía con el botón de abajo.', variables: ['Nombre', 'Transportadora', 'Número de guía'], botones: ['Ver mi guía'] },
  { nombre: 'aviso_novedad', categoria: 'utility', estado: 'APPROVED', cuerpo: 'Hola {{1}}, la transportadora {{2}} reportó una novedad con tu pedido {{3}}. Responde este mensaje para ayudarnos a resolverla y que tu pedido llegue pronto.', variables: ['Nombre', 'Transportadora', 'Pedido'], botones: ['Necesito ayuda'] },
  { nombre: 'pedido_en_oficina', categoria: 'utility', estado: 'APPROVED', cuerpo: 'Hola {{1}}, tu pedido está listo para reclamar en la oficina de la ciudad de {{2}}. Recuerda llevar tu documento {{3}}.', variables: ['Nombre', 'Ciudad', 'Dato extra'], botones: [] },
  { nombre: 'oferta_recompra', categoria: 'marketing', estado: 'APPROVED', cuerpo: 'Hola {{1}}, gracias por tu compra. Tenemos un {{2}} de descuento para tu siguiente pedido, válido hasta {{3}}.', variables: ['Nombre', 'Descuento', 'Fecha'], botones: ['Quiero mi descuento'] },
  { nombre: 'recordatorio_pago', categoria: 'utility', estado: 'PENDING', cuerpo: 'Hola {{1}}, tu pedido {{2}} espera el pago de {{3}}.', variables: ['Nombre', 'Pedido', 'Valor'], botones: [] },
];

async function llamar(n, ruta, opts = {}) {
  const r = await fetch(base() + ruta, {
    method: opts.method || 'GET',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + token(n) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let j = null; try { j = await r.json(); } catch (e) { /* sin cuerpo */ }
  if (!r.ok) throw Object.assign(new Error('Chatea respondió ' + r.status + (j && (j.message || j.error) ? ': ' + String(j.message || j.error).slice(0, 200) : '')), { code: 502 });
  return j;
}

async function plantillas(n, q) {
  if (!configurado(n)) {
    return { code: 200, body: { simulado: true, sinChatea: true, aviso: 'Falta el token de Chatea (' + tokenVar(n) + ') y/o CHATEA_API_BASE. Estas plantillas son de ejemplo.', plantillas: DEMO_PLANTILLAS.filter((p) => p.estado === 'APPROVED') } };
  }
  try {
    const j = await llamar(n, process.env.CHATEA_PATH_TEMPLATES || '/templates');
    const lista = (Array.isArray(j) ? j : j.data || j.templates || j.plantillas || []).map((t) => ({
      nombre: t.name || t.nombre, categoria: String(t.category || t.categoria || 'utility').toLowerCase(), estado: String(t.status || t.estado || '').toUpperCase(),
      cuerpo: t.body || t.cuerpo || t.text || (t.components || []).map((c) => c.text).filter(Boolean).join('\n'), variables: t.variables || [], botones: t.buttons || t.botones || [],
    })).filter((t) => t.estado === 'APPROVED' && t.nombre);
    return { code: 200, body: { simulado: false, plantillas: lista } };
  } catch (e) { return { code: e.code || 502, body: { error: e.message } }; }
}

// Variantes {Hola|Buenas} y {nombre}
const variante = (t, nombre) => String(t || '').replace(/\{nombre\}/gi, nombre || '').replace(/\{([^{}|]+(?:\|[^{}|]+)+)\}/g, (_, g) => { const o = g.split('|'); return o[Math.floor(Math.random() * o.length)]; });

// body: { tel, nombre, confirmacion:{nombre,tel}, piezas:[{tipo:'texto'|'archivo', texto, archivo:{mime,nombre,data}}], plantilla:{nombre, variables:[]}, id }
async function enviar(n, b, H) {
  const tel = String(b.tel || '').replace(/\D/g, '');
  if (tel.length < 8 || tel.length > 15) return { code: 400, body: { error: 'Teléfono inválido' } };
  const c = b.confirmacion || {};
  if (String(c.tel || '').replace(/\D/g, '') !== tel || !String(c.nombre || '').trim()) return { code: 400, body: { error: 'Falta confirmar el nombre y el número del destinatario' } };
  const piezas = (Array.isArray(b.piezas) ? b.piezas : []).slice(0, 5);
  if (!b.plantilla && !piezas.length) return { code: 400, body: { error: 'No hay nada que enviar' } };
  for (const p of piezas) {
    if (p.tipo === 'archivo') {
      const a = p.archivo || {};
      if (!/^(image\/(png|jpe?g)|application\/pdf|audio\/|video\/mp4)/.test(a.mime || '')) return { code: 400, body: { error: 'Tipo de archivo no permitido (JPG, PNG, PDF, audio o MP4)' } };
      if (String(a.data || '').length > 4 * 1024 * 1024 * 1.37) return { code: 400, body: { error: 'El archivo pesa más de 4 MB' } };
    } else if (!String(p.texto || '').trim()) return { code: 400, body: { error: 'Hay una pieza de texto vacía' } };
  }
  const nombre = String(b.nombre || '').split(' ')[0];
  const mensajes = piezas.map((p) => (p.tipo === 'archivo' ? { tipo: 'archivo', mime: p.archivo.mime, nombre: String(p.archivo.nombre || '').slice(0, 80), data: p.archivo.data } : { tipo: 'texto', texto: variante(p.texto, nombre).slice(0, 4000) }));
  if (!configurado(n)) return { code: 200, body: { simulado: true, sinChatea: true, enviados: mensajes.length + (b.plantilla ? 1 : 0), aviso: 'Simulación: no se envió nada porque falta el token de Chatea (' + tokenVar(n) + ') y CHATEA_API_BASE.', vista: mensajes.map((m) => (m.tipo === 'texto' ? m.texto : '[archivo ' + m.nombre + ']')) } };
  try {
    const r = await llamar(n, process.env.CHATEA_PATH_SEND || '/messages/send', { method: 'POST', body: { phone: tel, name: nombre, template: b.plantilla ? { name: b.plantilla.nombre, variables: (b.plantilla.variables || []).map(String) } : undefined, messages: mensajes } });
    return { code: 200, body: { simulado: false, enviados: mensajes.length + (b.plantilla ? 1 : 0), respuesta: r } };
  } catch (e) { return { code: e.code || 502, body: { error: e.message } }; }
}

module.exports = { tokenVar, configurado, plantillas, enviar, variante, DEMO_PLANTILLAS };
