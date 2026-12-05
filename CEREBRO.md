# 🧠 Cerebro VELTRIX y sus sub chats

Este archivo lo lee cada sub chat al empezar. El **cerebro** es el chat principal «VELTRIX» (sesión `session_0144Ti5sQfRpkq7om5rkYC84`): decide, coordina y es el único que toca el código compartido.

```
                🧠 VELTRIX (cerebro)
   ┌──────────┬────────┴───────┬───────────┬──────────┐
 🚚 Logística  📈 Efectividad   💰 Finanzas   👥 Clientes  📣 Pauta Meta
 y CRM
```

| Sub chat | Sesión | Pestaña del Panel Golden |
|---|---|---|
| 🚚 Logística y CRM | `session_0144Ti5vNJ8q14eq42262Zib` | Logística y CRM |
| 📈 Efectividad de entrega | `session_0144Ti5vX1kfaWZXWesSiSBR` | Efectividad de entrega |
| 💰 Finanzas | `session_0144Ti5sE1UGx661EMfU3V68` | Finanzas |
| 👥 Clientes | `session_0144Ti5sixX1qHVviKomRFHN` | Clientes |
| 📣 Pauta Meta | `session_0144Ti5rFBtL2xoWEXtyqCRV` | Pauta Meta |

## Flujo
1. **Sub chat → cerebro:** cuando termina un análisis, encuentra un problema o necesita una decisión, manda un mensaje corto al cerebro con `send_message` (`session_id` = la del cerebro) con este formato:
   `📌 <emoji> <área> · <hallazgo en 1-2 líneas> · Necesito: <decisión/dato/cambio de código, o "nada">`
2. **Cerebro → sub chat:** el cerebro responde con instrucciones o contexto de otras áreas.
3. **Entre sub chats:** no se hablan directo; todo pasa por el cerebro, para que Finanzas y Pauta, por ejemplo, no den cifras distintas.
4. **Cambios de código:** los propone el sub chat al cerebro (con el archivo y el cambio); el cerebro los aplica y sube a la rama `claude/eloquent-mendel-lf180f`. Sin commits, pushes ni PRs desde los sub chats.

## Reglas comunes
- Datos reales o nada: nunca inventar cifras. Dinero en MXN (mostrable en soles).
- No mandar mensajes reales a clientes; no activar/pausar anuncios sin confirmación del dueño.
- Los tokens (Dropi, Chatea, Meta, OpenAI) nunca van en el chat: son variables de entorno en Vercel.
- Chatea: un solo `CHATEA_TOKEN` para todas las cuentas de Dropi.
