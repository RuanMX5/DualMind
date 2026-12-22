# Dual Chat App — Especificación del Proyecto

> **Documento histórico:** es la especificación original del proyecto. El comportamiento actual (herramientas, permisos, acceso a archivos) está en [README.md](README.md).

## Resumen ejecutivo

Aplicación de escritorio para Windows 11 que permite chatear con dos modelos (DeepSeek y Claude) en una misma conversación, manteniendo el contexto entre cambios de modelo, y con capacidad de leer/crear archivos en una carpeta de proyecto seleccionada por el usuario. Modificaciones y borrados requieren confirmación explícita.

## Stack técnico

- **Electron 30+** — contenedor de escritorio Windows.
- **React 18** + **Vite** — UI.
- **TailwindCSS** — estilos.
- **Node.js** (incluido en Electron) — backend local.
- **`child_process`** (Node built-in) — invocar `claude -p` como subproceso para usar la suscripción Max del usuario.
- **`axios`** — llamadas HTTP a la API de DeepSeek.
- **`electron-store`** — persistencia de configuración (API key DeepSeek, carpeta reciente).
- **`fs/promises`** — operaciones de archivos.

**No usar:** MCP server propio, backend separado en Python, base de datos.

## Arquitectura

```
┌─────────────────────────────────────────────────┐
│  ELECTRON RENDERER (React + Tailwind)           │
│  - Selector de modelo (DeepSeek / Claude)       │
│  - Vista de historial de chat                   │
│  - Input de mensaje                             │
│  - Selector de carpeta de proyecto              │
│  - Modal de confirmación (modificar/borrar)     │
└────────────────┬────────────────────────────────┘
                 │ IPC (ipcRenderer ↔ ipcMain)
┌────────────────▼────────────────────────────────┐
│  ELECTRON MAIN (Node.js)                        │
│  ├─ chatService.js                              │
│  │   ├─ sendToDeepSeek(history, tools)          │
│  │   └─ sendToClaude(history, tools)            │
│  │       └─ spawn('claude', ['-p', '--output-format', 'stream-json', ...]) │
│  ├─ fileTools.js                                │
│  │   ├─ readFile / listFiles / createFile       │
│  │   └─ modifyFile / deleteFile (requieren OK)  │
│  ├─ ipcHandlers.js                              │
│  └─ store.js (electron-store)                   │
└─────────────────────────────────────────────────┘
```

## Estructura de carpetas

```
dual-chat-app/
├── package.json
├── vite.config.js
├── tailwind.config.js
├── postcss.config.js
├── index.html
├── electron/
│   ├── main.js                  # Entry point Electron
│   ├── preload.js               # Bridge seguro renderer ↔ main
│   ├── chatService.js           # Lógica de envío a DeepSeek y Claude
│   ├── fileTools.js             # Operaciones de archivos sandboxed
│   ├── ipcHandlers.js           # Handlers de IPC
│   └── store.js                 # Wrapper de electron-store
├── src/
│   ├── main.jsx                 # Entry point React
│   ├── App.jsx                  # Componente raíz
│   ├── index.css                # Tailwind base
│   ├── components/
│   │   ├── ChatView.jsx         # Lista de mensajes
│   │   ├── MessageBubble.jsx    # Burbuja individual (con etiqueta de modelo si elegida)
│   │   ├── InputBar.jsx         # Input + botón enviar
│   │   ├── ModelSelector.jsx    # Toggle DeepSeek / Claude
│   │   ├── FolderPicker.jsx     # Botón seleccionar carpeta
│   │   ├── ConfirmModal.jsx     # Modal para confirmar modificar/borrar
│   │   └── SettingsPanel.jsx    # API key DeepSeek
│   └── hooks/
│       ├── useChat.js           # Estado del chat + envío
│       └── useSettings.js       # Lee/escribe config vía IPC
└── README.md
```

## Especificaciones funcionales detalladas

### 1. Modelos y API

**DeepSeek:**
- Endpoint: `https://api.deepseek.com/v1/chat/completions` (compatible OpenAI).
- Modelo por defecto: `deepseek-chat`.
- Auth: `Authorization: Bearer <api_key>` desde `electron-store`.
- Soporta function calling estilo OpenAI.

**Claude (vía CLI):**
- Comando: `claude -p <prompt> --output-format stream-json --verbose`.
- El proceso se invoca con `spawn` de `child_process`.
- Stream JSON: cada línea es un evento JSON; parsear y emitir tokens al renderer.
- **NO se usa el token OAuth directamente.** Solo se invoca el binario oficial.
- Requisito: `claude` debe estar en el PATH del sistema (ya lo tiene el usuario).

### 2. Cambio de modelo en misma conversación

- El historial vive en el estado React (`messages: [{role, content, model?}]`).
- Al cambiar el `ModelSelector` y enviar el siguiente mensaje:
  - **Solo el modelo elegido procesa el siguiente turno** (decisión del usuario).
  - Se envía el historial completo al modelo elegido.
- Para Claude: el historial se serializa como un solo prompt con formato:
  ```
  Conversación previa:
  [user]: ...
  [assistant]: ...
  [user]: ...

  Responde al último mensaje del usuario.
  ```
- Para DeepSeek: se envía como array `messages` estándar OpenAI.

### 3. Tools de archivos

Implementadas como function calling para DeepSeek y como herramientas pasadas en el prompt para Claude (Claude Code ya sabe operar archivos por sí solo cuando se le indica una carpeta).

**Tools sin confirmación:**
- `list_files(relative_path)` → array de paths
- `read_file(relative_path)` → contenido string
- `create_file(relative_path, content)` → boolean

**Tools con confirmación obligatoria (modal):**
- `modify_file(relative_path, new_content)`
- `delete_file(relative_path)`

**Sandbox:** todas las paths se resuelven contra la carpeta seleccionada. Si la path resuelta sale de esa carpeta (`..` traversal), se rechaza. Validar con `path.resolve` y comparar prefijo.

### 4. Configuración persistente (`electron-store`)

```json
{
  "deepseekApiKey": "sk-...",
  "lastProjectFolder": "C:\\Users\\Pedro\\proyectos\\algo",
  "defaultModel": "deepseek"
}
```

### 5. UI / UX

- **Layout:** sidebar izquierdo (selector modelo + carpeta + settings) + panel derecho (chat).
- **Tema:** oscuro por defecto, tipografía sans (Inter o system).
- **Burbujas:** usuario alineado derecha (azul), asistente izquierda (gris). Mostrar pequeña etiqueta `DeepSeek` o `Claude` debajo de cada respuesta del asistente.
- **Streaming:** el texto del asistente aparece carácter a carácter mientras llega.
- **Indicador de carga:** spinner mientras espera primer token.
- **Modal de confirmación:** al recibir tool call de `modify_file` o `delete_file`, mostrar diff/preview y botones "Aplicar" / "Cancelar". Si cancela, devolver al modelo `{error: "user rejected"}` para que el modelo siga la conversación.

### 6. Manejo de errores

- DeepSeek API: si responde 401, mostrar modal pidiendo API key.
- Claude CLI: si `spawn` falla con `ENOENT`, mostrar mensaje "Claude Code no está instalado o no está en PATH".
- Si `claude -p` retorna no-cero, mostrar stderr al usuario.
- Timeouts: 120s para Claude, 60s para DeepSeek.

## Flujo de ejecución del usuario

1. Usuario abre la app.
2. Si no hay API key DeepSeek configurada, abre `SettingsPanel`.
3. Usuario clickea "Seleccionar carpeta" → diálogo nativo → guarda en store.
4. Usuario elige modelo en `ModelSelector`.
5. Usuario escribe mensaje → enter o botón.
6. Backend envía al modelo elegido con historial completo + tools disponibles.
7. Si el modelo invoca una tool destructiva, UI abre modal de confirmación.
8. Respuesta streamea a la UI.
9. Usuario puede cambiar modelo y seguir; el siguiente turno usa el nuevo modelo con el historial completo.

## Scripts npm requeridos

```json
{
  "dev": "concurrently -k \"npm:dev:vite\" \"npm:dev:electron\"",
  "dev:vite": "vite",
  "dev:electron": "wait-on http://localhost:5173 && electron .",
  "build": "vite build && electron-builder",
  "start": "electron ."
}
```

## Criterios de aceptación

- [ ] La app abre como ventana de escritorio en Windows 11.
- [ ] Permite ingresar API key de DeepSeek y la persiste.
- [ ] Permite seleccionar una carpeta de proyecto.
- [ ] Permite chatear con DeepSeek con respuestas streaming.
- [ ] Permite chatear con Claude vía `claude -p` con respuestas streaming.
- [ ] Al cambiar de modelo a mitad de chat, el nuevo modelo recibe el historial completo.
- [ ] DeepSeek puede leer y crear archivos sin confirmación.
- [ ] DeepSeek pide confirmación antes de modificar o borrar archivos.
- [ ] No se permite acceso a archivos fuera de la carpeta seleccionada.
- [ ] La app no extrae ni usa el token OAuth de Claude directamente: solo invoca el binario `claude`.

## Notas de seguridad y ToS

- Usar `claude -p` como subproceso es uso permitido del CLI oficial. NO leer ni reusar el token OAuth en código propio.
- `contextIsolation: true` y `nodeIntegration: false` en Electron por seguridad.
- El preload script expone solo las APIs específicas necesarias.
