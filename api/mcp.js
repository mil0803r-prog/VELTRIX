// Servidor MCP (Model Context Protocol) de VELTRIX: valida direcciones por código postal y dice qué transportadora llega más rápido.
// Transporte "Streamable HTTP" sin sesión: un POST JSON-RPC por llamada. URL: https://<tu-dominio>/mcp
// Acceso: variable VELTRIX_MCP_KEY en Vercel; el cliente la manda como «Authorization: Bearer <clave>» (o cabecera x-veltrix-key).
const crypto = require('crypto');
const cob = require('./_cobertura');

const VERSION = '2025-03-26';
const BODEGAS = ['Valle', 'MTY', 'GDL'];
const KEY = () => process.env.VELTRIX_MCP_KEY || '';

function keyOk(req) {
  const k = KEY(), h = req.headers || {};
  const got = String(((h.authorization || '').match(/^Bearer\s+(.+)$/i) || [])[1] || h['x-veltrix-key'] || '');
  return !!k && got.length === k.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(k));
}

const bodegaNorm = (b) => { const x = String(b || '').trim().toUpperCase(); if (!x) return 'Valle'; if (/^(TODAS|CUALQUIERA|ANY|ALL)$/.test(x)) return 'cualquiera'; if (/^(VALLE|CDMX|VALLE MEXICO|VALLE DE MEXICO|TULTEPEC)/.test(x)) return 'Valle'; if (/^(MTY|MONTERREY)/.test(x)) return 'MTY'; if (/^(GDL|GUADALAJARA)/.test(x)) return 'GDL'; return 'Valle'; };

// Ordena las transportadoras por días desde la bodega elegida (o por su mejor bodega).
function ranking(carriers, bodega) {
  const lista = carriers.map((c) => {
    const d = bodega === 'cualquiera' ? [...c.dias].sort((a, b) => a.dias - b.dias)[0] : c.dias.find((z) => z.bodega === bodega || (bodega === 'Valle' && z.bodega === 'CDMX'));
    return { transportadora: c.nombre, dias: d ? d.dias : null, bodega: d ? d.bodega : null, pausa_temporal: !!c.pausa, ruta: c.ruta || '', todas_las_bodegas: c.dias.map((z) => ({ bodega: z.bodega, dias: z.dias })) };
  });
  const con = lista.filter((x) => x.dias !== null).sort((a, b) => a.dias - b.dias || Number(a.pausa_temporal) - Number(b.pausa_temporal) || a.transportadora.localeCompare(b.transportadora));
  const sin = lista.filter((x) => x.dias === null);
  const libres = con.filter((x) => !x.pausa_temporal);
  return { orden: con, sin_ruta_desde_esa_bodega: sin.map((x) => x.transportadora), mas_rapida: (libres[0] || con[0]) ? { transportadora: (libres[0] || con[0]).transportadora, dias: (libres[0] || con[0]).dias, bodega: (libres[0] || con[0]).bodega, pausa_temporal: !!(libres[0] || con[0]).pausa_temporal } : null };
}

// Lee un mensaje de cliente (con o sin emojis) y saca estado, municipio, colonia y CP.
function leerMensaje(t) {
  const L = String(t || '').replace(/\r/g, '').split(/\n+/).map((x) => x.replace(/^[^\p{L}\p{N}]+/u, '').trim()).filter(Boolean), o = {};
  const lab = (re) => { for (const l of L) { const m = l.match(re); if (m && m[1] && m[1].trim()) return m[1].trim().replace(/[.,;]+$/, ''); } return ''; };
  o.estado = lab(/^(?:estado|edo\.?)\s*[:\-]\s*(.+)$/i); o.municipio = lab(/^(?:municipio|alcald[ií]a|delegaci[oó]n|ciudad)\s*[:\-]\s*(.+)$/i);
  o.colonia = lab(/^(?:colonia|col\.?|fracc(?:ionamiento)?\.?|barrio)\s*[:\-]\s*(.+)$/i);
  o.cp = lab(/^(?:c\.?\s?p\.?|c[oó]digo\s*postal|zip)\s*[:\-#]?\s*(\d{5})/i) || ((String(t).match(/(?:c\.?\s?p\.?|c[oó]digo\s*postal)\s*[:#.\-]?\s*(\d{5})/i) || [])[1]) || '';
  if (!o.cp) { const m = String(t).replace(/\d[\d\s().-]{8,}\d/g, ' ').match(/(?<!\d)(\d{5})(?!\d)/); if (m) o.cp = m[1]; }
  return o;
}

function validarDireccion(a) {
  const cp = String(a.codigo_postal || a.cp || '').replace(/\D/g, '').slice(0, 5);
  const bodega = bodegaNorm(a.bodega);
  if (cp.length !== 5) return { valida: false, error: 'El código postal debe tener 5 dígitos.', codigo_postal_recibido: String(a.codigo_postal || a.cp || '') };
  const v = cob.validar({ estado: a.estado, municipio: a.municipio, colonia: a.colonia, cp });
  const aprox = !(v.colonia.ok && v.cp.coincideColonia);
  const por = cob.porCp(cp, v.colonia.ok && v.cp.coincideColonia ? v.colonia.valor : '');
  const rk = ranking(por.carriers, bodega);
  const valida = v.veredicto === 'cubierta' && v.estado.ok && v.municipio.ok && v.colonia.ok && v.cp.ok && v.cp.coincideColonia;
  const ub = (v.cp.ubicacion || [])[0] || null;
  return {
    valida,
    veredicto: v.veredicto, // cubierta | pausa | revisar | sin
    resumen: valida ? 'La dirección es correcta y hay cobertura.' : v.veredicto === 'pausa' ? 'La dirección es correcta pero las rutas están en pausa temporal.' : v.veredicto === 'sin' ? 'No se encontró esa zona en la cobertura.' : 'Hay datos que no coinciden: revisa la sugerencia.',
    codigo_postal: { valor: cp, existe: !!v.cp.ok, ubicacion_oficial: ub },
    estado: { ok: v.estado.ok, recibido: a.estado || '', valor: v.estado.valor || '', sugerencias: v.estado.sugerencias || [] },
    municipio: { ok: v.municipio.ok, recibido: a.municipio || '', valor: v.municipio.valor || '', sugerencias: v.municipio.sugerencias || [] },
    colonia: { ok: v.colonia.ok, recibido: a.colonia || '', valor: v.colonia.valor || '', sugerencias: v.colonia.sugerencias || [], coincide_con_codigo_postal: !!v.cp.coincideColonia, colonias_del_codigo_postal: v.coloniasDelCp || [] },
    direccion_corregida: ub ? { estado: ub.estado, municipio: ub.municipio, colonia: v.colonia.ok && v.cp.coincideColonia ? v.colonia.valor : ub.colonia, codigo_postal: cp } : null,
    mensajes: v.mensajes.filter((m) => !/^Estado: /.test(m)),
    entrega: { bodega_origen: bodega, aproximado_por_codigo_postal: aprox && por.carriers.length > 0, ...rk },
  };
}

const COMUN = { estado: { type: 'string', description: 'Estado de la república, por ejemplo «Estado de México», «CDMX», «Jalisco».' }, municipio: { type: 'string', description: 'Municipio o alcaldía.' }, colonia: { type: 'string', description: 'Colonia.' }, codigo_postal: { type: 'string', description: 'Código postal de 5 dígitos.' }, bodega: { type: 'string', description: 'Bodega desde donde sale el producto: Valle (por defecto, Valle de México), MTY o GDL. «cualquiera» usa la mejor de cada transportadora.' } };

const TOOLS = [
  { name: 'validar_direccion', description: 'Valida una dirección de México contra la base de cobertura de transportadoras con recaudo (Afimex, AMPM, Coordi, Tiui, GoFast/Veloces, Quality Post): comprueba que el estado, el municipio y la colonia existan y coincidan con el código postal, devuelve la dirección corregida y las transportadoras ordenadas de la más rápida a la más lenta.', inputSchema: { type: 'object', properties: COMUN, required: ['codigo_postal'] }, annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false } },
  { name: 'transportadora_mas_rapida', description: 'Dice qué transportadora llega más rápido a un código postal (y colonia si se da), con los días de entrega desde la bodega de origen.', inputSchema: { type: 'object', properties: { codigo_postal: COMUN.codigo_postal, colonia: COMUN.colonia, bodega: COMUN.bodega }, required: ['codigo_postal'] }, annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false } },
  { name: 'validar_mensaje_cliente', description: 'Recibe el mensaje que mandó el cliente tal cual (con líneas como «Estado: …», «Municipio: …», «Colonia: …», «Código postal: …», con o sin emojis), saca esos datos y los valida igual que validar_direccion.', inputSchema: { type: 'object', properties: { mensaje: { type: 'string', description: 'Texto completo del mensaje del cliente.' }, bodega: COMUN.bodega }, required: ['mensaje'] }, annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false } },
];

function llamar(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  if (name === 'validar_direccion') return validarDireccion(a);
  if (name === 'transportadora_mas_rapida') {
    const cp = String(a.codigo_postal || '').replace(/\D/g, '').slice(0, 5);
    if (cp.length !== 5) return { error: 'El código postal debe tener 5 dígitos.' };
    const por = cob.porCp(cp, a.colonia || ''); const bodega = bodegaNorm(a.bodega);
    if (!por.existe) return { codigo_postal: cp, existe: false, mensaje: a.colonia ? 'Ese código postal no tiene esa colonia en la cobertura.' : 'Ese código postal no aparece en la cobertura.' };
    return { codigo_postal: cp, existe: true, ubicaciones: por.ubicaciones.slice(0, 10), bodega_origen: bodega, ...ranking(por.carriers, bodega) };
  }
  if (name === 'validar_mensaje_cliente') {
    const r = leerMensaje(a.mensaje);
    if (!r.cp && !r.estado && !r.municipio && !r.colonia) return { valida: false, error: 'No encontré estado, municipio, colonia ni código postal en el mensaje.' };
    return { datos_leidos: r, ...validarDireccion({ ...r, codigo_postal: r.cp, bodega: a.bodega }) };
  }
  return undefined;
}

const rpcOk = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

function procesar(m) {
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return rpcErr(m && m.id, -32600, 'Solicitud no válida');
  const { id, method, params } = m;
  if (id === undefined) return null; // notificación: no se responde
  if (method === 'initialize') return rpcOk(id, { protocolVersion: VERSION, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'veltrix-direcciones', version: '1.0.0' }, instructions: 'Valida direcciones de México por código postal y dice qué transportadora con recaudo llega más rápido. Empieza con validar_direccion o validar_mensaje_cliente.' });
  if (method === 'ping') return rpcOk(id, {});
  if (method === 'tools/list') return rpcOk(id, { tools: TOOLS });
  if (method === 'tools/call') {
    const nombre = params && params.name; if (!TOOLS.some((t) => t.name === nombre)) return rpcErr(id, -32602, 'Herramienta desconocida: ' + String(nombre).slice(0, 60));
    try { const r = llamar(nombre, params.arguments), error = !!(r && r.error); return rpcOk(id, { content: [{ type: 'text', text: JSON.stringify(r, null, 2) }], structuredContent: r, isError: error }); }
    catch (e) { return rpcOk(id, { content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true }); }
  }
  return rpcErr(id, -32601, 'Método no soportado: ' + method.slice(0, 60));
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.setHeader('Allow', 'POST, OPTIONS'); return res.status(204).end(); }
  if (!KEY()) return res.status(503).json({ error: 'Falta la variable VELTRIX_MCP_KEY en Vercel (clave de acceso del MCP).' });
  if (!keyOk(req)) { res.setHeader('WWW-Authenticate', 'Bearer'); return res.status(401).json({ error: 'Clave incorrecta' }); }
  if (req.method === 'GET') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Este servidor MCP usa POST (Streamable HTTP sin sesión).' }); }
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Método no permitido' }); }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { return res.status(400).json(rpcErr(null, -32700, 'JSON inválido')); } }
  if (!body || typeof body !== 'object') return res.status(400).json(rpcErr(null, -32700, 'JSON inválido'));
  const lote = Array.isArray(body);
  if (lote && body.length > 20) return res.status(400).json(rpcErr(null, -32600, 'Lote demasiado grande'));
  const out = (lote ? body : [body]).map(procesar).filter((x) => x !== null);
  if (!out.length) return res.status(202).end();
  return res.status(200).json(lote ? out : out[0]);
};
module.exports.leerMensaje = leerMensaje;
module.exports.validarDireccion = validarDireccion;
