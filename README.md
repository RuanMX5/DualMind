# DualMind

App de escritorio Windows 11 (Electron + React) para chatear con **DeepSeek** y **Claude** en una misma conversación, manteniendo el contexto al cambiar de modelo. Permite leer y crear archivos en una carpeta de proyecto seleccionada por el usuario; las modificaciones y borrados requieren confirmación explícita.

## Requisitos

- **Windows 11**
- **Node.js 18+** (probado con 22.20.0). Comprueba con: `node --version`
- **Claude Code CLI** instalado y disponible en el `PATH` (probado con `claude --version` → `2.1.123`).
  - Si no lo tienes: `npm install -g @anthropic-ai/claude-code` y luego haz login con `claude` la primera vez.
  - DualMind invoca el binario `claude` como subproceso (`spawn`). **No usa el token OAuth directamente.**
- Una **API key de DeepSeek** (https://platform.deepseek.com/).

## Instalación

```bash
git clone <repo> dualmind
cd dualmind
npm install
```

## Uso en desarrollo

```bash
npm run dev
```

Esto arranca:

- **Vite** en `http://localhost:5173` (sirve el front React).
- **Electron** que carga la URL de Vite con hot reload.

La primera vez se abrirá la pantalla de configuración pidiendo tu **API key de DeepSeek**. Pégala y guárdala — queda almacenada localmente con `electron-store` (NO se sube a ningún servidor que no sea `api.deepseek.com`).

### Flujo básico

1. Pega la API key de DeepSeek en **Configuración**.
2. Click en **Carpeta de proyecto** y elige la carpeta donde quieres que los modelos puedan operar.
3. Elige el modelo (**DeepSeek** o **Claude**) en el toggle del sidebar.
4. Escribe un mensaje. **Enter** para enviar, **Shift+Enter** para salto de línea.
5. Cambia de modelo cuando quieras: el siguiente turno usará el nuevo modelo recibiendo el historial completo.

### Tools de archivos (DeepSeek)

DeepSeek tiene acceso a estas tools dentro de la carpeta seleccionada:

| Tool | Confirmación |
|---|---|
| `list_files` | No |
| `read_file` | No |
| `create_file` | No |
| `modify_file` | **Sí** (modal con preview) |
| `delete_file` | **Sí** (modal de confirmación) |

Todas las paths se resuelven contra la carpeta de proyecto. Cualquier intento de salir del sandbox (vía `..`) es rechazado.

### Tools de archivos (Claude)

Claude Code maneja archivos con **sus propias tools internas** cuando se le indica una carpeta como CWD. DualMind invoca `claude -p <prompt> --output-format stream-json --verbose` con la carpeta de proyecto como directorio de trabajo del subproceso.

## Build de producción

```bash
npm run build
```

Genera el bundle de Vite en `dist/` y el instalador NSIS de Windows con `electron-builder`.

## Estructura

```
DualMind/
├── package.json
├── vite.config.js, tailwind.config.js, postcss.config.js
├── index.html
├── electron/
│   ├── main.js              # Entry point de Electron
│   ├── preload.js           # Bridge seguro renderer ↔ main
│   ├── ipcHandlers.js       # Handlers IPC (settings, folder, chat, confirm)
│   ├── chatService.js       # sendToDeepSeek (axios SSE) y sendToClaude (spawn)
│   ├── fileTools.js         # list/read/create/modify/delete sandboxed
│   └── store.js             # electron-store wrapper
└── src/
    ├── main.jsx, App.jsx, index.css
    ├── components/
    │   ├── ChatView.jsx, MessageBubble.jsx, InputBar.jsx
    │   ├── ModelSelector.jsx, FolderPicker.jsx
    │   ├── SettingsPanel.jsx, ConfirmModal.jsx
    └── hooks/
        ├── useChat.js, useSettings.js
```

## Seguridad

- `contextIsolation: true` y `nodeIntegration: false` en Electron.
- El `preload.js` expone solo APIs específicas (`window.api.*`) — el renderer **nunca** accede a Node directamente.
- La API key de DeepSeek vive en `electron-store` (en `%APPDATA%\dual-chat-app\config.json`).
- Sandbox de archivos validado con `path.resolve` + comparación de prefijo.

## Solución de problemas

| Problema | Causa | Solución |
|---|---|---|
| Modal "API key inválida (401)" | Key vacía o caducada | Abre Configuración y pégala de nuevo |
| Modal "Claude Code no está instalado o no está en PATH" | Falta `claude` en `PATH` | Instala con `npm i -g @anthropic-ai/claude-code` y reinicia DualMind |
| `npm run dev` se queda colgado en `wait-on` | Vite no levantó (puerto 5173 ocupado) | Cierra el proceso que tiene 5173 o cambia el puerto en `vite.config.js` (también en `dev:electron`) |
| Mensaje "Path fuera del sandbox" | El modelo intentó acceder fuera de la carpeta | Comportamiento esperado — pídele que use rutas relativas dentro de la carpeta |

## Notas legales

- DualMind invoca el CLI oficial de Claude (`claude -p`) como subproceso. Esto es uso permitido de la herramienta. **No** se lee, copia ni reusa el token OAuth almacenado por Claude Code.
- La conversación con DeepSeek viaja a `api.deepseek.com` — léete sus términos.
