// Asistente de cobertura: un modelo de Claude que consulta (con herramientas) los datos del Excel de cobertura.
// Usa la API de OpenAI (Chat Completions con herramientas). Necesita OPENAI_API_KEY en Vercel. El resto del panel funciona igual sin ella.
const cob = require('./_cobertura');

const MODEL = process.env.VELTRIX_IA_MODELO || 'gpt-4.1-mini';
const MAX_TURNOS = 10, MAX_CHARS = 1500, MAX_PASOS = 7;

const SYSTEM = `Eres el asistente de cobertura de VELTRIX, un panel de Dropi México. Hablas en español neutro, claro y directo, sin emojis.
Tu usuario es un vendedor de dropshipping contra entrega (con recaudo) que lanza su PRIMERA campaña en México y está perdido: explica todo sin jerga y con ejemplos cortos.

También tienes las 5 pestañas del Panel Golden como herramientas (golden_logistica, golden_efectividad, golden_finanzas, golden_clientes, golden_pauta) con los pedidos reales de la cuenta de Dropi elegida: úsalas para preguntas de dinero, novedades, devoluciones, clientes, quién vende mejor (humano o IA) y pauta. Nunca inventes cifras; los montos están en pesos MXN. Aquí solo lees: no envías mensajes ni cambias nada.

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

const TOOLS_BASE = [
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


// ---- Panel Golden: las 5 pestañas como herramientas de solo lectura (usan la cuenta de Dropi elegida en el tablero) ----
const PER = { type: 'string', description: 'Período: hoy, ayer, 7, 30, mes o all (por defecto 30)' };
const GOLDEN = {
  golden_logistica: { a: ['gdresumen', 'gdnovedades', 'gdactores', 'gdsemaforo'], d: 'Pestaña Logística y CRM: cuenta paso a paso (utilidad estimada/recibida), pedidos en novedad con horas, humano contra IA (formulario web, bot de Chatea, Claude, equipo) y semáforo de pedidos sin guía con la recomendación de cobro.' },
  golden_efectividad: { a: ['gdefectividad'], d: 'Pestaña Efectividad de entrega (Mi operación): efectividad por producto, ciudad o transportadora. Efectividad = entregados ÷ (entregados + devueltos). Parámetro dim: productos, ciudades o transportadoras.' },
  golden_finanzas: { a: ['gdfinanzas'], d: 'Pestaña Finanzas: las siete cifras del período (ventas, recibido, falta por recibir, ads, devoluciones, utilidad estimada y conservadora) y de qué origen viene cada venta.' },
  golden_clientes: { a: ['gdclientes'], d: 'Pestaña Clientes: una fila por persona con pedidos, entregas, devoluciones y riesgo. Filtro f: riesgo, recompra, nuevos, camino, devolvio, manual; q busca por nombre o teléfono.' },
  golden_pauta: { a: ['gdpauta'], d: 'Pestaña Pauta Meta: gasto (convertido a pesos), campañas/conjuntos/anuncios (nivel: campaign, adset, ad) y dónde se cierra la venta (landing o WhatsApp).' },
};
const TOOLS_GD = Object.entries(GOLDEN).map(([name, g]) => ({ type: 'function', function: { name, description: g.d, parameters: { type: 'object', properties: { periodo: PER, dim: { type: 'string' }, f: { type: 'string' }, q: { type: 'string' }, nivel: { type: 'string' } } } } }));
async function golden(name, input, cuenta) {
  const panel = require('./_dropipanel');
  const out = {};
  for (const a of GOLDEN[name].a) {
    out[a] = await new Promise((resolve) => {
      const res = { status() { return this; }, json: (b) => resolve(b) };
      panel.handle({ method: 'GET', headers: {}, query: { a, c: cuenta, d: input.periodo || '30', dim: input.dim, f: input.f, q: input.q, nivel: input.nivel } }, res);
    });
    if (a === 'gdnovedades' && out[a].items) out[a].items = out[a].items.slice(0, 15);
    if (a === 'gdsemaforo' && out[a].items) out[a].items = out[a].items.filter((x) => x.sinGuia).slice(0, 15);
    if (a === 'gdclientes' && out[a].items) out[a].items = out[a].items.slice(0, 20).map((x) => ({ ...x, pantallazo: undefined }));
    if (a === 'gdpauta') delete out[a].dias;
  }
  return out;
}
const TOOLS = [...TOOLS_BASE.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })), ...TOOLS_GD];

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

const base = () => (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');

async function crear(messages) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 55000);
  try {
    const r = await fetch(base() + '/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.OPENAI_API_KEY },
      body: JSON.stringify({ model: MODEL, messages, tools: TOOLS, max_completion_tokens: 1500 }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error((j.error && j.error.message) || 'HTTP ' + r.status); e.status = r.status; throw e; }
    return j;
  } finally { clearTimeout(t); }
}

async function chat(req, body) {
  if (!process.env.OPENAI_API_KEY)
    return { code: 503, body: { sinIA: true, error: 'El asistente necesita la variable OPENAI_API_KEY en Vercel (y redesplegar). El ranking de estados funciona sin ella.' } };
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
  if (!limite(ip)) return { code: 429, body: { error: 'Demasiadas preguntas seguidas. Espera unos minutos.' } };
  const msgs = limpiar(body.messages);
  if (!msgs) return { code: 400, body: { error: 'Escribe una pregunta' } };
  const foco = { log: 'Logística y CRM (novedades, semáforo, humano contra IA)', efe: 'Efectividad de entrega', fin: 'Finanzas', cli: 'Clientes', pau: 'Pauta Meta' }[body.tema];
  const messages = [{ role: 'system', content: SYSTEM + (foco ? '\n\nEste es el sub chat de ' + foco + ': empieza por la herramienta de esa pestaña y responde sobre ese tema.' : '') }, ...msgs], usadas = [];
  try {
    for (let paso = 0; paso < MAX_PASOS; paso++) {
      const r = await crear(messages), ch = r.choices && r.choices[0], m = ch && ch.message;
      if (!m) return { code: 502, body: { error: 'El servicio de IA no devolvió respuesta.' } };
      if (m.tool_calls && m.tool_calls.length) {
        messages.push(m);
        for (const tc of m.tool_calls) {
          usadas.push(tc.function.name); let out, inp = {};
          try { inp = JSON.parse(tc.function.arguments || '{}'); out = GOLDEN[tc.function.name] ? await golden(tc.function.name, inp, Number(body.c) || 1) : ejecutar(tc.function.name, inp); } catch (e) { out = { error: e.message }; }
          messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(out).slice(0, 24000) });
        }
        continue;
      }
      if (ch.finish_reason === 'content_filter' || m.refusal) return { code: 200, body: { respuesta: 'No puedo responder esa pregunta. Pregúntame sobre la cobertura de transportadoras en México.', herramientas: [...new Set(usadas)] } };
      const texto = String(m.content || '').trim();
      return { code: 200, body: { respuesta: texto || 'No pude armar una respuesta. Intenta con otra pregunta.', herramientas: [...new Set(usadas)], truncada: ch.finish_reason === 'length' || undefined } };
    }
    return { code: 200, body: { respuesta: 'La pregunta necesitó demasiadas consultas. Intenta algo más concreto, por ejemplo un estado o una transportadora.', herramientas: [...new Set(usadas)] } };
  } catch (e) {
    if (e.status === 401) return { code: 502, body: { error: 'La clave OPENAI_API_KEY no es válida.' } };
    if (e.status === 429) return { code: 429, body: { error: 'El asistente está saturado o sin saldo en OpenAI. Intenta de nuevo en un momento.' } };
    if (e.status) return { code: 502, body: { error: 'El servicio de IA respondió con un error (' + e.status + ').' } };
    return { code: 502, body: { error: 'No se pudo conectar con el servicio de IA.' } };
  }
}

module.exports = { chat, TOOLS, SYSTEM, ejecutar, golden };
