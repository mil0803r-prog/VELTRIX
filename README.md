# VELTRIX

Plataforma de control Dropi multi-cuenta (país) en tema verde. Todo en un repo, desplegable en Vercel.

| Pieza | Archivo |
|---|---|
| Tablero (Dashboard, Admin Dropi, Dinero, Registro diario) | `private/veltrix.html` |
| Panel Dropi (6 pestañas: resumen, pedidos, proveedores, favoritos, gestión, rendimiento) | `private/panel-dropi.html` → `/pedidos-dropi?c=N` |
| Tema verde compartido | `private/theme.css` |
| Servidor del panel | `api/_dropipanel.js` (ruta `api/dropi.js`) |
| Sesión / login | `api/_auth.js`, `api/login.js`, `api/page.js` |
| Datos guardados | `api/_store.js` (Upstash Redis, hashes `vx:*`) |
| Datos simulados | `api/_mock.js` |

Guía para agregar otro país: [`docs/PLANTILLA-PANEL-PAIS.md`](docs/PLANTILLA-PANEL-PAIS.md) (adaptada: el prefijo de datos es `vx:` y los nombres de archivo son los de esta tabla).

## Variables de entorno (Vercel)

| Variable | Para qué |
|---|---|
| `VELTRIX_PASSWORD` | **Obligatoria.** Contraseña de acceso. Sin ella nadie entra. |
| `VELTRIX_SECRET` | Firma de la cookie de sesión (cadena larga aleatoria). |
| `DROPI_TOKEN` | Cuenta 1 · México (token de **integración** de Dropi) |
| `DROPI_TOKEN_2` | Cuenta 2 · México 2 |
| `DROPI_TOKEN_3` | Cuenta 3 · México 3 |
| `DROPI_TOKEN_4` | Cuenta 4 · México 4 (otro usuario de Dropi México) |
| `VELTRIX_MXN_PEN` | Opcional: tasa inicial de soles por 1 peso mexicano (por defecto 0.20). Se edita desde el tablero. |
| `DROPI_API_BASE_<n>` | Opcional: otra base de API para la cuenta n |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Guardar retiros, favoritos, gestión y registro diario (sin esto usa memoria y se pierde) |
| `DROPI_CARRIERS` | Opcional: transportadoras de México separadas por coma (por defecto `Veloces,Tiui,Ampm,Afimex,Coordi,Quality-post`). Cualquier otra se ignora. |
| `DROPI_QUOTE_PATH` | Opcional: ruta del cotizador de flete (por defecto `/integrations/orders/cotizaEnvioTransportadoraV2`). |
| `DROPI_SENDER_DANE` | Opcional: código DANE/ciudad de origen por defecto para cotizar. El cotizador de Dropi la exige; si no se define, se detecta del detalle del producto o se elige en pantalla. |
| `DROPI_ORDER_PATH` | Opcional: ruta de Dropi para crear pedidos (por defecto `/integrations/orders/myorders`). |
| `VELTRIX_DEMO` | `1` = datos simulados para cuentas sin token (solo pruebas) |

El navegador nunca ve los tokens. No se guardan datos de clientes: se piden a Dropi en cada consulta (caché de 2 min).

## Desarrollo local

```bash
npm run dev     # http://localhost:3000, contraseña: demo, datos simulados
npm test
```

## Notas
- Moneda: las cuentas son de México (MXN, base `https://api.dropi.mx`, WhatsApp 52). Todos los paneles se pueden ver **convertidos a soles (S/)** con el interruptor de la esquina superior; la tasa (soles por 1 MXN) se edita ahí y se guarda en el servidor. No es una tasa en vivo: actualícela cuando cambie.
- Los países/monedas por cuenta están en `META` dentro de `api/_dropipanel.js`; el panel los lee de `a=cuentas`.
- Los endpoints de Dropi usados son solo `/integrations/orders/myorders` y `/integrations/products/index`. Los campos de pedido se leyeron de la guía; **confirme con un token real** que coinciden (ver `slim()` y `costOf()`).

## Subir pedidos a Dropi (pantalla «Crear Orden»)

Es una **sección independiente** (`/subir-pedido`, menú lateral «Subir pedido»): no depende de Admin Dropi ni de la lectura de pedidos, tiene su propio selector de cuenta y no usa periodos. El botón «Enviar al cliente» de la pestaña Favoritos de Admin Dropi abre esta sección con ese producto.

Tres columnas como la de Dropi: **cliente** (con estado y municipio de Dropi y huella por teléfono), **transportadora** (contra entrega / pago anticipado, con el flete cotizado de cada una) y **resumen** (total a recaudar, precio proveedor, envío y ganancias). Usa la API oficial de integraciones de Dropi: cabecera `dropi-integration-key`, `POST /orders/myorders` (`payment_method_id: 1`, `type: FINAL_ORDER`, `total_order`, `shop_order_id`, `distributionCompany`), `GET /department`, `POST /trajectory/bycity` y `POST /orders/cotizaEnvioTransportadoraV2`.


Sección **Subir pedido** (menú lateral, o pestaña dentro de Admin Dropi). Pide lo que exige Dropi: nombre, apellido, teléfono, estado, ciudad, dirección, código postal (5 dígitos en México), tipo de pago (con o sin recaudo) y uno o más productos con cantidad y precio (y variación si el producto la tiene). Opcionales: correo, documento, colonia, notas, referencias de tu tienda y transportadora fija.

- Antes de enviar hay un resumen y una casilla de confirmación obligatoria: **cada envío crea un pedido real**.
- Protección contra duplicados: mismo teléfono + estado + productos en menos de 3 minutos pide confirmación extra.
- Si Dropi no responde (error de red/5xx) el pedido queda como "Verificar en Dropi" y **no** se reintenta solo.
- El historial guarda solo ID, fecha, estado de destino, productos y total; **no** guarda nombre, teléfono ni dirección del cliente.
- Sin token y con `VELTRIX_DEMO=1` los pedidos se simulan y no salen a Dropi.
- **Antes de usarlo en serio, haga un pedido de prueba con su token** y confirme que Dropi lo acepta: los nombres de los campos siguen la API documentada de Dropi, pero no se probaron contra su cuenta. El flete lo calcula Dropi al crear.

## Semáforo de pedidos (huella del cliente)

Pestaña **Semáforo** de Admin Dropi («Torre de control»): cada pedido por despachar sale como **Se despacha / Confirmar antes / Frenado** con el motivo. Son **reglas automáticas, no inteligencia artificial**: historial del cliente por teléfono (entregas, devoluciones, cancelaciones), dirección con número, el mismo pedido repetido en el día, pago anticipado y devolución de la zona. Tiene botón de WhatsApp para confirmar y «Ocultar nombres». En **Subir pedido** la misma huella aparece en vivo al escribir el teléfono (y en el botón de la huella).

## Celular y escritorio

- **Celular (≤ 820 px):** cabecera compacta, barra inferior (Inicio · Admin · Subir · Dinero · Más), botón único de moneda (S/ ⇄ MX$), pestañas en una fila deslizable, tablas como tarjetas, entradas de 16 px (sin zoom en iPhone), ventanas que suben desde abajo y barra fija de ganancias en Subir pedido.
- **PC:** contenido centrado y con ancho máximo en pantallas grandes; desde 1024 px el panel interior pasa solo al diseño angosto según el espacio disponible.

## Calculadora de precios

Sección **Calculadora**: costos del producto (proveedor, flete con devoluciones, CPA, admin, fulfillment) → precio recomendado, precio para publicar (termina en 9), ganas por venta, precio tachado (x2), punto de equilibrio, semáforo de rentabilidad, escalera x1/x2/x3 y las opciones "tengo pedidos al día, ¿cuánto gano?" / "quiero ganar tanto, ¿cuánto vendo?". "Usar mis datos reales" toma efectividad, flete y CPA de tus últimos 30 días; "Guardar cálculo" guarda hasta 50 por cuenta. Fórmulas en `public/calc.js`.

## Cobertura de transportadoras

Sección **Cobertura** (Pedidos): busca por código postal, colonia o municipio qué transportadoras con recaudo llegan y en cuántos días (Valle de México, Monterrey, Guadalajara), con ruta y avisos de pausa temporal. Pestañas: **Buscar**, **Estado** (municipios × transportadora), **Empresas** (Afimex, AMPM, Coordi, Tiui, GoFast/Veloces, Quality Post: totales, tiempos, rutas, estados y enlaces de rastreo/PUDOS/cobertura) **General** (estado × transportadora, 126,890 asentamientos), **Torre** (semáforo de días de entrega por estado y transportadora: verde ≤3, amarillo 4–5, rojo 6+, con gráfica de barras; baja de **estado → municipio → colonia** (con CP y pausas temporales) y filtra por bodega, transportadora, color, máximo de días, colonias y búsqueda) y **Ranking**.

En **Buscar** hay una tarjeta **Validar el mensaje de un cliente**: pega el mensaje (con emojis o sin ellos: Estado, Municipio, Colonia, Código postal) y comprueba que el estado, el municipio, la colonia y el CP existan, que coincidan entre sí y qué transportadoras llegan; si algo no cuadra, sugiere la opción más parecida (acción `cobvalidar`).

En **Subir pedido**, debajo de cada transportadora aparecen los **días de entrega** según esta misma base (estado, municipio, colonia y CP del formulario; acción `cobdias`). Si la zona no la cubre, lo dice en rojo; si hay pausa temporal, en ámbar.

En **Subir pedido**, el **historial de pedidos** (los subidos desde VELTRIX más los que ya están en Dropi, así no se pierde al recargar) tiene la columna **Acciones**: **Confirmar** (solo si está en «pendiente de confirmación»), **Editar** (cliente, teléfono, dirección, colonia, CP, correo, notas; solo se cambia lo que se escriba) y **Cancelar**. Se envían a Dropi con `PUT /integrations/orders/myorders/{id}` (ruta cambiable con `DROPI_ORDER_UPDATE_PATH`); en modo demostración se simulan.

Los datos salen del Excel «Con Recaudo – Cobertura Transportadoras México» y viven en `data/cobertura.json.gz`. Para actualizarlos: `python3 scripts/extraer-cobertura.py archivo.xlsx` (requiere `openpyxl`) y volver a desplegar. Las pruebas comprueban que los totales coincidan con el Excel.


## Meta Ads

Sección **Meta Ads** (grupo Marketing): lee las cuentas publicitarias que ve el token (solo lectura, `ads_read`) y deja elegir UNA a la vez; nunca se mezclan ni se suman. Los datos solo cambian con el botón **Actualizar**, como mucho cada 2 minutos; recargar la página muestra lo último guardado sin consultar a Meta. Muestra gasto, resultados (compras o conversaciones de WhatsApp según el objetivo de cada campaña), costo por resultado, ventas y ROAS, impresiones, alcance, clics en enlace, CTR, CPC, CPM y frecuencia, una gráfica por día, el embudo (impresiones → clics → vistas → carrito → pago → compras) y tablas por **campaña, conjunto, anuncio, región y día** con filtros (período o fechas, estado, búsqueda, orden, solo con gasto). Los importes salen en la moneda de la cuenta (soles) y se pueden ver en pesos con el interruptor del tablero.

Variables en Vercel (y redesplegar):
- `META_ACCESS_TOKEN` (obligatoria): token con permiso `ads_read` (Business Settings → Usuarios del sistema → generar token). Solo se usa en el servidor.
- `META_AD_ACCOUNT_ID` (opcional): por defecto solo «ERICK LANZADOR mx» (`1426099046336722`). Varias cuentas separadas por coma; vacía = todas las que ve el token (se eligen de una en una).
- `META_API_VERSION` (opcional): por defecto `v23.0`.

Sin el token, la sección avisa qué falta (en modo demo muestra datos de ejemplo). Prueba: `node test/meta.js` usa una API de Meta falsa.

## Panel Golden
Sección «Panel Golden» (menú PEDIDOS, o directo en `/panel-golden?c=N`). Reúne: rentabilidad y la cuenta paso a paso (utilidad estimada, ya recibida y conservadora), alarma de novedades (menos de 24 h nueva, 24–48 h por vencer, más de 48 h vencida), humano contra IA (formulario web, bot de Chatea, Claude y equipo), decisiones para ti, semáforo de despacho con recomendación de cobro, redactor de WhatsApp de hasta 5 piezas, plantillas de Chatea, envío masivo con ritmo antibaneo, efectividad (Mi operación y Todo Dropi), finanzas, clientes con huella y pauta Meta.

| Variable | Para qué |
|---|---|
| `DROPI_TOKEN`, `DROPI_TOKEN_2…4` | Pedidos y estados de cada cuenta |
| `META_ACCESS_TOKEN` | Pauta en vivo (sin él, copia guardada de la cuenta mx) |
| `CHATEA_TOKEN` (un solo Chatea sirve para todas las cuentas; `CHATEA_TOKEN_2…4` si cada una tiene el suyo) | Plantillas y envíos por WhatsApp vía `https://chateapro.app/api` (Bearer). **Sin token todo es simulación: no se envía nada.** `CHATEA_API_BASE` solo si cambia la URL |
| `GOLDEN_KEY` | Clave que usan los chats de Claude para el registro de la IA (`gdia`) y para crear decisiones (`gddecisiones`, `op: nueva`) con la cabecera `x-golden-key` |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | Guarda decisiones, registro de la IA, clientes a mano y huellas |

Cómo se sabe quién vendió: lo anotado en el registro de la IA es Claude; un pedido con rastro de Chatea es el bot; con número de pedido de tienda es formulario web; el resto, equipo humano. Cada envío exige la casilla con nombre y número del destinatario. Prueba: `node test/golden.js`.

### Panel Golden: lo que se completó frente al documento

| Pieza | Dónde |
|---|---|
| Clientes: 4 contadores, filtros departamento/ciudad/producto, orden, borde rojo de riesgo, cliente a mano con pantallazos «por leer», huella de todo Dropi | pestaña Clientes (`gdclientes`, `gdclientesmano`, `gdhuelladropi`) |
| Plantilla masiva con variables automáticas del último pedido (no adivina; sin dato no se envía) y secuencia masiva de hasta 5 piezas | botones de Clientes |
| Ritmo antibaneo (grupos 1–10, pausa 10 s–1 min, 3–7 s dentro del grupo, 8:00–20:00 hora de México, freno a 5 rechazos, no repetir hoy, tiempo estimado, resultado por cliente, Detener) | `tandaAbrir` en `private/golden.html` |
| Efectividad: 4 filtros combinables, agrupar por par, mínimo de cerrados, orden por efectividad/volumen/flete/flete por entrega lograda; Torre de todo Dropi con tu efectividad al lado | `gdefectividad`, `gdtorre` |
| Finanzas: embudo de 7 cifras, pauta repartida por canal, Chatea → anuncio, vista conservadora | `gdfinanzas`, `gdatrib`, `gdpagos` |
| Pauta: 5 cifras, cuentas, tabla ordenable, landing contra WhatsApp | `gdpauta` |
| Trazabilidad (página ancha) | `/trazabilidad` (`gdtraza`, `gdpedido`) |
| Cartera (`history_wallet`), pedidos editados (id que cambia), 429 / `retry-after` de Dropi | `api/_golden.js`, `api/_dropipanel.js` |
| `?demo=1`, última pestaña recordada, ancho hasta 1640 px | `private/golden.html` |
| Consumo de WhatsApp y tasa de cambio | `gdconsumo`, `gdtrm` |
| `scripts/registrar_accion_ia.py` | anota y verifica una acción de la IA |

Variables nuevas (todas opcionales): `SUPABASE_URL` + `SUPABASE_SERVICE_KEY` (bucket público `panel-adjuntos`, archivos de hasta 4 MB), `VELTRIX_PUBLIC_URL` (sin Supabase: archivos de hasta 700 KB servidos por `/api/adj`), `CHATEA_PATH_FILE` (ruta de Chatea para enviar archivos; por defecto `/subscriber/send-content`).

Los chats de Claude (sin sesión) entran **solo** con la cabecera `x-golden-key` y solo a `gdia`, `gddecisiones`, `gdpagos`, `gdhuelladropi`, `gdtorre`, `gdclientesmano` y `gdatrib`.

**Lo que depende de datos que Dropi no entrega por la API** (Claude los lee del panel de Dropi y los guarda): la huella de todo Dropi (`gdhuelladropi`), la Torre con entregados y devueltos (`gdtorre`, formato `[depto, ciudad, transportadora, entregados, devueltos, generados, días, flete]`) y los pagos de Shopify (`gdpagos`). Sin la Torre guardada, «Todo Dropi» muestra solo la cobertura (días de entrega), y lo dice en pantalla.


## MCP de direcciones (para chats de Claude, bots y otras apps)

VELTRIX expone un servidor **MCP** en `https://<tu-dominio>/mcp` (Streamable HTTP sin sesión, un `POST` JSON-RPC por llamada) que valida direcciones de México con la base de cobertura y dice qué transportadora con recaudo llega más rápido.

**Acceso:** crea en Vercel la variable `VELTRIX_MCP_KEY` (una clave larga y secreta; no la pegues en chats) y manda `Authorization: Bearer <clave>` en cada llamada. Sin la variable el servidor responde 503; con clave incorrecta, 401.

| Herramienta | Qué hace |
|---|---|
| `validar_direccion` | Recibe `codigo_postal` (y `estado`, `municipio`, `colonia`, `bodega` opcionales). Comprueba que existan y coincidan con el CP, devuelve la dirección corregida, sugerencias y las transportadoras ordenadas por días. |
| `transportadora_mas_rapida` | Con `codigo_postal` (y `colonia` opcional) devuelve la más rápida y el orden completo. |
| `validar_mensaje_cliente` | Recibe el mensaje del cliente tal cual (con o sin emojis), saca estado, municipio, colonia y CP y los valida. |

`bodega` es desde dónde sale el producto: `Valle` (por defecto), `MTY`, `GDL` o `cualquiera`. Las que están en pausa temporal pasan después de las libres. Para usarlo en Claude: **Ajustes → Conectores → Añadir conector personalizado**, con la URL `/mcp` y la clave como cabecera de autorización (o en Claude Code: `claude mcp add --transport http veltrix https://<tu-dominio>/mcp --header "Authorization: Bearer <clave>"`).
