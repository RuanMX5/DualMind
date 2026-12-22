# DualMind

App de escritorio para Windows 11 (Electron + React) para chatear con **DeepSeek** y **Claude** en una misma conversación y dejarles trabajar en proyectos grandes: archivos de todo el equipo, comandos (Python, npm, git…), procesos en segundo plano, internet, documentos y control del PC (pantalla, ratón y teclado). Puedes cambiar de modelo en cualquier momento: ambos reciben el historial completo.

## Requisitos

- Windows 11 y **Node.js 18+** (probado con 22.20).
- Para DeepSeek: una **API key** de https://platform.deepseek.com/api_keys.
- Para Claude, una de estas dos opciones:
  - **Claude Code** (usa tu suscripción Pro/Max): `npm install -g @anthropic-ai/claude-code` y ejecuta `claude` una vez para iniciar sesión. DualMind lo detecta solo.
  - **API de Anthropic**: una API key de https://platform.claude.com/settings/keys (se factura por uso).

## Uso

```bash
npm install
npm run dev      # desarrollo: Vite + Electron con recarga en caliente
npm start        # compila el front y abre la app (sin servidor de desarrollo)
npm run build    # genera el instalador de Windows en release/
```

1. Abre **Configuración** (`Ctrl+,`) y pega tu API key de DeepSeek (botón **Probar** para comprobarla).
2. En la pestaña **Claude** elige cómo conectar: *Automático* (API si hay key, si no Claude Code), *Claude Code* o *API*.
3. Opcional: elige una **carpeta de proyecto** desde la cabecera.
4. Elige **DeepSeek** o **Claude** en el compositor y escribe. `Enter` envía, `Shift+Enter` hace salto de línea, `Esc` detiene la respuesta.

### Modelos

| Proveedor | Modelos | Ajustes |
|---|---|---|
| DeepSeek | `deepseek-flash` (V4.1 Flash), `deepseek-v4-pro` o ID personalizado | Razonamiento: desactivado / bajo / alto / máximo |
| Claude (API) | `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-fable-5-2` o ID personalizado | Esfuerzo: bajo … máximo. Razonamiento adaptativo visible. Fallback automático del servidor si el modelo declina una petición. |
| Claude Code | Predeterminado, Opus, Sonnet, Haiku, Fable | Usa sus propias herramientas; permisos según el modo de DualMind |

### Herramientas (DeepSeek y Claude API)

Sin límite de pasos por respuesta: el modelo trabaja hasta terminar o hasta que lo detengas.

| Herramienta | Qué hace |
|---|---|
| `list_directory`, `read_file`, `glob`, `grep` | Explorar y leer cualquier carpeta del equipo (paginado para proyectos grandes; `read_file` también abre imágenes) |
| `write_file`, `edit_file`, `move_path`, `copy_path`, `make_directory`, `delete_path` | Cambiar archivos (borrar envía a la Papelera salvo `permanent`) |
| `run_command`, `process` | PowerShell: Python, npm, git, tests, lanzar programas; procesos en segundo plano con salida en directo |
| `web_search`, `web_fetch` | Buscar en internet y leer páginas (API de DeepSeek; requiere su key) |
| `read_document` | PDF, Word, Excel, PowerPoint… (DeepSeek Flash; Claude solo PDF) |
| `computer` | Ver la pantalla y usar ratón y teclado (modelos con visión: DeepSeek Flash y Claude) |

- La **carpeta del proyecto** es la carpeta de trabajo (comandos y rutas relativas), pero los modelos pueden usar cualquier ruta del PC.
- Cada respuesta guarda su transcripción exacta (`conversations\transcripts\`), así el siguiente mensaje recuerda lo que se leyó y ejecutó. Si el contexto se llena, se libera la parte antigua automáticamente (en Claude, con la compactación del servidor).
- Si una respuesta se interrumpe (sin saldo, error de red, Esc o cierre de la app), **Continuar donde se quedó** sigue desde el último paso completado sin volver a pagar lo ya hecho. *Empezar de cero* la descarta.
- **Control del PC**: mientras está activo aparece un aviso arriba de la pantalla, DualMind se minimiza (configurable) y **`Ctrl+Alt+Q`** lo detiene desde cualquier ventana.

### Permisos

Selector junto a la caja de texto (y en Configuración → Herramientas):

- **Preguntar antes de actuar**: confirma cambios de archivos, comandos y control del PC.
- **Aceptar ediciones**: crea y edita archivos sin preguntar; confirma comandos, borrados y control del PC.
- **Sin preguntar nada**: hace todo directamente.
- **Permitir siempre en este chat**: no vuelve a preguntar en esa conversación (se guarda con ella y se puede desactivar en el mismo selector).

Leer, buscar y navegar nunca piden confirmación. En el diálogo: `Ctrl+Enter` aprueba, `Ctrl+Shift+Enter` permite siempre en el chat y `Esc` deniega. Claude Code sigue el mismo modo.

### Tokens y costo

Cada respuesta muestra la entrada y salida **sumando todas las llamadas al modelo** (pasos de herramientas incluidos), la caché y el **costo total (entrada + salida)**, con el desglose al pasar el ratón: real para DeepSeek (precios de hora punta/valle), estimado para Claude API y, con Claude Code, el costo del turno (con suscripción se indica como equivalente en API). La cabecera muestra el total de la conversación.

### Conversaciones

- Se guardan localmente en `%APPDATA%\dual-chat-app\conversations\` (un archivo por conversación). Las de versiones anteriores se migran solas la primera vez, dejando una copia de seguridad `config.backup-<fecha>.json`.
- Desde la barra lateral o el menú `⋯` de la cabecera: renombrar, fijar, exportar a Markdown, eliminar y **compactar** (resume la conversación en un chat nuevo para ahorrar contexto).
- Puedes editar un mensaje tuyo (se descarta lo posterior) o regenerar la última respuesta con cualquiera de los dos modelos.
- Con Claude Code, DualMind reanuda la sesión del CLI cuando es posible y le pasa lo que haya dicho DeepSeek entretanto.

### Atajos

| Atajo | Acción |
|---|---|
| `Ctrl+N` | Nueva conversación |
| `Ctrl+B` | Mostrar/ocultar barra lateral |
| `Ctrl+K` | Buscar conversaciones |
| `Ctrl+Shift+M` | Alternar DeepSeek / Claude |
| `Ctrl+,` | Configuración |
| `Esc` | Detener la respuesta |
| `Ctrl+Alt+Q` | Detener el control del PC (desde cualquier ventana) |
| `F12` | Herramientas de desarrollo |

## Estructura

```
electron/
  main.js            ventana y seguridad (sandbox, navegación y enlaces externos)
  preload.js         API expuesta al renderer (window.api)
  ipcHandlers.js     canales IPC, enrutado de proveedores y aprobaciones
  store.js           ajustes validados (electron-store)
  conversations.js   almacenamiento por archivo + migración
  tools.js           herramientas para DeepSeek / Claude API (definición, permisos, ejecución)
  fileTools.js       operaciones de archivos en todo el equipo (paginadas)
  shell.js           comandos de PowerShell y procesos en segundo plano
  web.js             búsqueda, lectura de páginas y documentos (API de DeepSeek)
  computer.js        control del PC: capturas, aviso flotante, Ctrl+Alt+Q
  computerHelper.ps1 ratón y teclado nativos (SendInput) vía PowerShell
  providers/turns.js continuar respuestas interrumpidas y autoguardado
  transcripts.js     transcripción exacta de cada respuesta (memoria de herramientas)
  history.js         historial compartido y prompt de sistema
  providers/         deepseek.js, anthropic.js (SDK oficial), claudeCli.js
src/
  App.jsx            composición de la interfaz
  hooks/             useChat (streaming), useConversations, useSettings
  components/        Sidebar, ChatView, Message, Blocks, InputBar, SettingsPanel, ApprovalModal…
  lib/               modelos, diff, imágenes, iconos, lógica de eventos
```

## Solución de problemas

- **"No se encontró Claude Code"**: comprueba `claude --version` en una terminal o indica la ruta en Configuración → Claude → Ruta del ejecutable.
- **"La API key de DeepSeek no es válida" / sin saldo**: revisa la key y el saldo en platform.deepseek.com.
- Para probar con otra carpeta de datos: `set DUALMIND_USER_DATA=C:\ruta && npm start`.
