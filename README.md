# DualMind

App de escritorio para Windows 11 (Electron + React) para chatear con **DeepSeek** y **Claude** en una misma conversación. Puedes cambiar de modelo en cualquier momento: ambos reciben el historial completo. Opcionalmente, eliges una carpeta de proyecto y los modelos pueden leer y modificar archivos en ella, siempre con tu aprobación.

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
| Claude Code | Predeterminado, Opus, Sonnet, Haiku, Fable | Permisos (ver abajo) |

### Archivos y permisos

- **DeepSeek y Claude (API)** usan las herramientas de DualMind: `list_files`, `read_file` (sin confirmación) y `create_file`, `edit_file`, `modify_file`, `delete_file` (**siempre piden aprobación**, mostrando el diff o el contenido). Las rutas están encerradas en la carpeta del proyecto (incluidos enlaces simbólicos) y no se pueden borrar carpetas con contenido.
- **Claude Code** usa sus propias herramientas. Con el permiso *Preguntar siempre* (por defecto), DualMind muestra la aprobación para escribir/editar archivos y ejecutar comandos, aunque tu configuración global de Claude Code los permita. *Aceptar ediciones* solo pregunta por comandos y *Sin confirmaciones* no pregunta nada.
- En el modal de aprobación: `Ctrl+Enter` aprueba, `Esc` rechaza, y **Aprobar todo en esta respuesta** evita más preguntas hasta que termine esa respuesta.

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
| `F12` | Herramientas de desarrollo |

## Estructura

```
electron/
  main.js            ventana y seguridad (sandbox, navegación y enlaces externos)
  preload.js         API expuesta al renderer (window.api)
  ipcHandlers.js     canales IPC, enrutado de proveedores y aprobaciones
  store.js           ajustes validados (electron-store)
  conversations.js   almacenamiento por archivo + migración
  tools.js           herramientas de archivos para DeepSeek / Claude API
  fileTools.js       operaciones de archivos encerradas en la carpeta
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
