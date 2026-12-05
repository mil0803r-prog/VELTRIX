// Adaptador de Chatea Pro (WhatsApp). Necesita CHATEA_TOKEN (cuenta 1) o CHATEA_TOKEN_<n> y la dirección de la API
// en CHATEA_API_BASE. Sin token todo funciona en SIMULACIÓN: nada se envía y la respuesta lo dice.
// Rutas usadas: POST /whatsapp-template/list, GET /subscriber/get-info-by-user-id, POST /subscriber/send-text y
// POST /subscriber/send-whatsapp-template-by-user-id (user_id = teléfono de WhatsApp).
const tokenVar = (n) => (Number(n) === 1 ? 'CHATEA_TOKEN' : 'CHATEA_TOKEN_' + n);
// Con un solo Chatea basta CHATEA_TOKEN: lo usan todas las cuentas de Dropi (salvo que una tenga el suyo).
const token = (n) => process.env[tokenVar(n)] || process.env.CHATEA_TOKEN || '';
// API de Chatea Pro: base https://chateapro.app/api, autenticación Bearer (confirmado con su API REST pública).
const configurado = (n) => !!token(n);
const base = () => String(process.env.CHATEA_API_BASE || 'https://chateapro.app/api').replace(/\/+$/, '');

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
    return { code: 200, body: { simulado: true, sinChatea: true, aviso: 'Falta el token de Chatea (' + tokenVar(n) + '). Estas plantillas son de ejemplo.', plantillas: DEMO_PLANTILLAS.filter((p) => p.estado === 'APPROVED') } };
  }
  try {
    const j = await llamar(n, (process.env.CHATEA_PATH_TEMPLATES || '/whatsapp-template/list') + '?limit=100', { method: 'POST' });
    const arr = Array.isArray(j) ? j : (j.data && j.data.data) || j.data || j.templates || j.plantillas || [];
    const lista = (Array.isArray(arr) ? arr : []).map((t) => ({
      nombre: t.name || t.nombre, categoria: String(t.category || t.categoria || 'utility').toLowerCase(), estado: String(t.status || t.estado || '').toUpperCase(),
      cuerpo: t.body || t.cuerpo || t.text || (t.components || []).map((c) => c.text).filter(Boolean).join('\n'), variables: t.variables || [], botones: t.buttons || t.botones || [],
    })).filter((t) => t.estado === 'APPROVED' && t.nombre);
    return { code: 200, body: { simulado: false, plantillas: lista } };
  } catch (e) { return { code: e.code || 502, body: { error: e.message } }; }
}

// Variantes {Hola|Buenas} y {nombre}
const variante = (t, nombre) => String(t || '').replace(/\{nombre\}/gi, nombre || '').replace(/\{([^{}|]+(?:\|[^{}|]+)+)\}/g, (_, g) => { const o = g.split('|'); return o[Math.floor(Math.random() * o.length)]; });

// body: { tel, nombre, confirmacion:{nombre,tel}, piezas:[{tipo:'texto'|'archivo', texto, archivo:{mime,nombre,data}}], plantilla:{nombre, variables:[]}, id }
// X = { demo, subir }: en demostración nunca se envía; los archivos se suben a un almacén público y Chatea recibe su dirección.
const MIME_OK = /^(image\/(png|jpe?g|webp)|application\/pdf|audio\/(mpeg|ogg|mp4|aac|amr|x-m4a)|video\/mp4)$/;
const TIPO = (m) => (/^image/.test(m) ? 'image' : /^audio/.test(m) ? 'audio' : /^video/.test(m) ? 'video' : 'file');
async function enviar(n, b, H, X = {}) {
  const tel = String(b.tel || '').replace(/\D/g, '');
  if (tel.length < 8 || tel.length > 15) return { code: 400, body: { error: 'Teléfono inválido' } };
  const c = b.confirmacion || {};
  if (String(c.tel || '').replace(/\D/g, '') !== tel || !String(c.nombre || '').trim()) return { code: 400, body: { error: 'Falta confirmar el nombre y el número del destinatario' } };
  const piezas = (Array.isArray(b.piezas) ? b.piezas : []).slice(0, 5);
  if (!b.plantilla && !piezas.length) return { code: 400, body: { error: 'No hay nada que enviar' } };
  for (const p of piezas) {
    if (p.tipo === 'archivo') {
      const a = p.archivo || {};
      if (!MIME_OK.test(String(a.mime || '').toLowerCase())) return { code: 400, body: { error: 'Tipo de archivo no permitido (JPG, PNG, WEBP, PDF, MP3, OGG, M4A, AAC, AMR o MP4)' } };
      if (String(a.data || '').length > 4 * 1024 * 1024 * 1.37) return { code: 400, body: { error: 'El archivo pesa más de 4 MB' } };
    } else if (!String(p.texto || '').trim()) return { code: 400, body: { error: 'Hay una pieza de texto vacía' } };
  }
  const nombre = String(b.nombre || '').split(' ')[0];
  const mensajes = piezas.map((p) => (p.tipo === 'archivo' ? { tipo: 'archivo', mime: p.archivo.mime, nombre: String(p.archivo.nombre || '').slice(0, 80), data: p.archivo.data } : { tipo: 'texto', texto: variante(p.texto, nombre).slice(0, 4000) }));
  if (X.demo || !configurado(n)) return { code: 200, body: { simulado: true, sinChatea: !configurado(n), enviados: mensajes.length + (b.plantilla ? 1 : 0), aviso: X.demo ? 'Modo demostración: no se envió nada.' : 'Simulación: no se envió nada porque falta el token de Chatea (' + tokenVar(n) + ').', vista: mensajes.map((m) => (m.tipo === 'texto' ? m.texto : '[archivo ' + m.nombre + ']')) } };
  try {
    const r = [], fallos = [];
    if (b.plantilla) r.push(await llamar(n, process.env.CHATEA_PATH_SEND || '/subscriber/send-whatsapp-template-by-user-id', { method: 'POST', body: { user_id: tel, create_if_not_found: 'yes', content: { name: b.plantilla.nombre, language: { code: 'es' }, params: (b.plantilla.variables || []).map(String) }, contact: { first_name: nombre, phone: tel } } }));
    if (mensajes.length) {
      const info = await llamar(n, '/subscriber/get-info-by-user-id?user_id=' + encodeURIComponent(tel));
      const ns = info && ((info.data && (info.data.user_ns || info.data.ns)) || info.user_ns);
      if (!ns) throw Object.assign(new Error('Ese número no es contacto de Chatea todavía: usa primero una plantilla para abrir la conversación.'), { code: 409 });
      for (const [i, m] of mensajes.entries()) {
        try {
          if (m.tipo === 'texto') r.push(await llamar(n, '/subscriber/send-text', { method: 'POST', body: { user_ns: ns, content: m.texto } }));
          else {
            if (!X.subir) throw new Error('No hay almacén de archivos');
            const up = await X.subir({ mime: m.mime, data: m.data }, H); if (up.code !== 200) throw new Error(up.body.error || 'No se pudo subir el archivo');
            r.push(await llamar(n, process.env.CHATEA_PATH_FILE || '/subscriber/send-content', { method: 'POST', body: { user_ns: ns, data: { version: 'v1', content: { messages: [{ type: TIPO(m.mime), url: up.body.url }], actions: [], quick_replies: [] } } } }));
          }
        } catch (e) { fallos.push({ pieza: i + 1, error: e.message }); }
      }
    }
    const total = mensajes.length + (b.plantilla ? 1 : 0);
    if (fallos.length && fallos.length >= mensajes.length && !b.plantilla) return { code: 502, body: { error: 'No salió ninguna pieza: ' + fallos[0].error + ' (un mensaje suelto solo llega si el cliente escribió en las últimas 24 horas)', fallos } };
    return { code: 200, body: { simulado: false, enviados: total - fallos.length, fallos, respuesta: r } };
  } catch (e) { return { code: e.code || 502, body: { error: e.message } }; }
}

module.exports = { tokenVar, configurado, plantillas, enviar, variante, DEMO_PLANTILLAS };
