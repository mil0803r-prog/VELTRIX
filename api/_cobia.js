// Asistente de cobertura: un modelo de Claude que consulta (con herramientas) los datos del Excel de cobertura.
// Necesita ANTHROPIC_API_KEY en Vercel. El resto del panel funciona igual sin ella.
const Anthropic = require('@anthropic-ai/sdk');
const cob = require('./_cobertura');

const MODEL = process.env.VELTRIX_IA_MODELO || 'claude-opus-5-5';
const MAX_TURNOS = 10, MAX_CHARS = 1500, MAX_PASOS = 7;

const SYSTEM = `Eres el asistente de cobertura de VELTRIX, un panel de Dropi México. Hablas en español neutro, claro y directo, sin emojis.
Tu usuario es un vendedor de dropshipping contra entrega (con recaudo) que lanza su PRIMERA campaña en México y está perdido: explica todo sin jerga y con ejemplos cortos.

Tienes herramientas que leen el Excel "Con Recaudo - Cobertura Transportadoras México" con 126.890 asentamientos (colonias) de 6 transportadoras: Afimex, AMPM, Coordi, Tiui, GoFast/Veloces y Quality Post. Reglas:
- Responde SIEMPRE con datos de las herramientas. Si no tienes el dato, llama una herramienta; nunca inventes cifras, estados, tiempos ni transportadoras.
- Los tiempos son días de entrega desde una bodega: "VALLE MÉXICO" (CDMX y alrededores, la que casi todas usan), MTY (Monterrey) y GDL (Guadalajara). Solo Coordi y Quality Post traen MTY y GDL; AMPM, Tiui y GoFast/Veloces solo Valle de México; Afimex no trae tiempos. Aclara siempre desde qué bodega hablas.
- Cuando comparen estados por velocidad, usa ranking_estados y fíjate también en cuántos asentamientos cubre cada estado: un estado rápido con pocas colonias cubiertas no sirve para escalar. Menciona el promedio de días, el porcentaje que llega en 3 días o menos y la cobertura.
- Hay diferencias grandes entre transportadoras (p. ej. Quality Post suele tardar más pero cubre muchísimo más). Si ayuda, compara por transportadora.
- AMPM tiene asentamientos en "PAUSA TEMPORAL": avísalo y no recomiendes prometer entrega ahí.
- El documento pide validar la cobertura por asentamiento (colonia) y por tiempo. Recuérdalo cuando recomiendes lanzar en una zona.
- El Excel solo trae cobertura a domicilio con recaudo: NO tiene oficinas ni agencias (solo enlaces a PUDOS de AMPM y sucursales de Coordi), ni precios de flete, ni tasas de devolución. Si te piden eso, di que no lo tienes. Puedes dar consejos generales de campañas contra entrega (empezar por zonas con buena cobertura y entrega rápida, probar con presupuesto pequeño, confirmar pedidos por WhatsApp) pero distínguelos de los datos.
- Respuestas breves y fáciles de leer: máximo unas 180 palabras, listas cortas, sin tablas ni encabezados grandes. Pon los números clave en negritas con **doble asterisco**. Cierra con una recomendación concreta cuando la pregunta sea de decisión.
- Los nombres de estados vienen en MAYÚSCULAS en los datos; escríbelos normal (Nuevo León, Ciudad de México).`;

const TOOLS = [
  {
    name: 'ranking_estados',
    description: 'Ordena los estados de México por días promedio de entrega desde una bodega (o por cobertura). Úsala para preguntas como "en qué estados llega más rápido" o "dónde cubren más". Devuelve por estado: asentamientos cubiertos, días promedio, % que llega en ≤3 y ≤7 días y el detalle por transportadora.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        bodega: { type: 'string', enum: ['VALLE MÉXICO', 'MTY', 'GDL'], description: 'Bodega de origen del tiempo. Por defecto VALLE MÉXICO.' },
        transportadora: { type: 'string', description: 'Opcional: afimex, ampm, coordi, tiui, veloces o quality. Si se omite, mezcla todas.' },
        orden: { type: 'string', enum: ['tiempo', 'cobertura'], description: 'tiempo = más rápidos primero (por defecto); cobertura = más asentamientos primero.' },
        min_asentamientos: { type: 'integer', description: 'Opcional: descarta estados con menos asentamientos cubiertos que este número.' },
        limite: { type: 'integer', description: 'Cuántos estados devolver (máx. 40).' },
      },
    },
  },
  {
    name: 'detalle_estado',
    description: 'Cobertura de un estado: qué transportadoras llegan, cuántos asentamientos y códigos postales cubre cada una, días promedio por bodega, rutas, y los municipios con más cobertura.',
    input_schema: { type: 'object', additionalProperties: false, required: ['estado'], properties: { estado: { type: 'string', description: 'Nombre del estado, p. ej. "Nuevo León" o "Jalisco".' } } },
  },
  {
    name: 'consultar_cobertura',
    description: 'Busca cobertura por código postal, colonia o municipio (y opcionalmente estado o transportadora). Devuelve las colonias que coinciden con las transportadoras que llegan, sus días por bodega y la ruta (LOCAL, FORANEA, PAUSA TEMPORAL…).',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: { q: { type: 'string', description: 'Código postal, colonia o municipio.' }, estado: { type: 'string' }, transportadora: { type: 'string' } },
    },
  },
  {
    name: 'resumen_transportadoras',
    description: 'Resumen de las 6 transportadoras: asentamientos, estados, estados principales, tiempos promedio/mínimo/máximo por bodega, tipos de ruta, pausas temporales y enlaces.',
    input_schema: { type: 'object', additionalProperties: false, properties: {} },
  },
];

function ejecutar(name, input) {
  input = input || {};
  let r;
  if (name === 'ranking_estados') r = cob.ranking({ bodega: input.bodega, c: input.transportadora, orden: input.orden, min: input.min_asentamientos, limite: input.limite });
  else if (name === 'detalle_estado') r = cob.detalleEstado({ estado: input.estado });
  else if (name === 'consultar_cobertura') r = cob.consultar({ q: input.q, estado: input.estado, transportadora: input.transportadora });
  else if (name === 'resumen_transportadoras') r = cob.transportadoras();
  else r = { error: 'Herramienta desconocida' };
  return r;
}

// límite simple por IP (por instancia): evita gastar saldo sin querer
const hits = new Map();
function limite(ip) {
  const now = Date.now(), arr = (hits.get(ip) || []).filter((t) => now - t < 600000);
  if (arr.length >= 20) return false;
  arr.push(now); hits.set(ip, arr); return true;
}

const limpiar = (msgs) => {
  if (!Array.isArray(msgs)) return null;
  const out = msgs.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) })).slice(-MAX_TURNOS);
  while (out.length && out[0].role !== 'user') out.shift();
  return out.length && out[out.length - 1].role === 'user' ? out : null;
};

let client = null, sinFallbacks = false;
const getClient = () => (client = client || new Anthropic({ maxRetries: 2, timeout: 55000 }));

async function crear(params) {
  const c = getClient();
  if (!sinFallbacks) {
    try { return await c.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }); }
    catch (e) { if (!(e instanceof Anthropic.BadRequestError) || !/fallback/i.test(e.message)) throw e; sinFallbacks = true; }
  }
  return c.messages.create(params);
}

async function chat(req, body) {
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN)
    return { code: 503, body: { sinIA: true, error: 'El asistente necesita la variable ANTHROPIC_API_KEY en Vercel (y redesplegar). El ranking de estados de abajo funciona sin ella.' } };
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
  if (!limite(ip)) return { code: 429, body: { error: 'Demasiadas preguntas seguidas. Espera unos minutos.' } };
  const msgs = limpiar(body.messages);
  if (!msgs) return { code: 400, body: { error: 'Escribe una pregunta' } };
  const messages = msgs.map((m) => ({ ...m })), usadas = [];
  try {
    for (let paso = 0; paso < MAX_PASOS; paso++) {
      const r = await crear({ model: MODEL, max_tokens: 4096, system: SYSTEM, tools: TOOLS, messages });
      if (r.stop_reason === 'refusal') return { code: 200, body: { respuesta: 'No puedo responder esa pregunta. Pregúntame sobre la cobertura de transportadoras en México.', herramientas: usadas } };
      if (r.stop_reason === 'tool_use') {
        messages.push({ role: 'assistant', content: r.content }); // se devuelve tal cual (incluye bloques de razonamiento)
        const resultados = r.content.filter((b) => b.type === 'tool_use').map((b) => {
          usadas.push(b.name); let out;
          try { out = ejecutar(b.name, b.input); } catch (e) { out = { error: e.message }; }
          const err = out && out.error;
          return { type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(err ? { error: out.error } : out).slice(0, 24000), ...(err ? { is_error: true } : {}) };
        });
        messages.push({ role: 'user', content: resultados });
        continue;
      }
      const texto = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      return { code: 200, body: { respuesta: texto || 'No pude armar una respuesta. Intenta con otra pregunta.', herramientas: [...new Set(usadas)], truncada: r.stop_reason === 'max_tokens' || undefined } };
    }
    return { code: 200, body: { respuesta: 'La pregunta necesitó demasiadas consultas. Intenta algo más concreto, por ejemplo un estado o una transportadora.', herramientas: [...new Set(usadas)] } };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { code: 502, body: { error: 'La clave ANTHROPIC_API_KEY no es válida.' } };
    if (e instanceof Anthropic.RateLimitError) return { code: 429, body: { error: 'El asistente está saturado. Intenta de nuevo en un momento.' } };
    if (e instanceof Anthropic.APIConnectionError) return { code: 502, body: { error: 'No se pudo conectar con el servicio de IA.' } };
    if (e instanceof Anthropic.APIError) return { code: 502, body: { error: 'El servicio de IA respondió con un error (' + e.status + ').' } };
    throw e;
  }
}

module.exports = { chat, TOOLS, SYSTEM, ejecutar };
