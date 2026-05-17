// Componente raíz: layout estilo Claude web. Sidebar (logo + Nuevo chat +
// Recientes + Configuración) y panel principal con header del chat (título +
// carpeta del proyecto), área de mensajes centrada y barra de entrada.
import { useEffect, useState } from 'react';
import { useSettings } from './hooks/useSettings.js';
import { useChat } from './hooks/useChat.js';
import { useConversations } from './hooks/useConversations.js';
import ChatView from './components/ChatView.jsx';
import InputBar from './components/InputBar.jsx';
import FolderPicker from './components/FolderPicker.jsx';
import SettingsPanel from './components/SettingsPanel.jsx';
import ConfirmModal from './components/ConfirmModal.jsx';
import ConversationList from './components/ConversationList.jsx';
import ContextBar from './components/ContextBar.jsx';

export default function App() {
  const { settings, updateSetting, loaded } = useSettings();
  const {
    list: conversations,
    currentId,
    currentConv,
    loaded: convLoaded,
    newConversation,
    selectConversation,
    removeConversation,
    updateLocalTitle,
    updateCurrentConv,
    createCompactedConversation,
  } = useConversations();

  // Cuando Claude reporta su session_id, lo guardamos en la conversación
  // activa para poder reanudarla con `--resume` en turnos siguientes.
  const onSessionInfo = ({ model: m, sessionId }) => {
    if (m === 'claude' && sessionId) {
      updateCurrentConv({ claudeSessionId: sessionId });
    }
  };

  const {
    messages,
    isStreaming,
    error,
    sendMessage,
    truncateBefore,
    stopStreaming,
    waitingFirstToken,
  } = useChat({
    conversationId: currentId,
    onTitleChange: updateLocalTitle,
    onSessionInfo,
  });

  const [model, setModel] = useState('deepseek');
  const [showSettings, setShowSettings] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState(null);
  const [editingValue, setEditingValue] = useState(null);
  const [compacting, setCompacting] = useState(false);
  // Estado del sidebar: persiste en localStorage entre sesiones.
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    const saved = localStorage.getItem('sidebarOpen');
    return saved === null ? true : saved === 'true';
  });

  useEffect(() => {
    localStorage.setItem('sidebarOpen', String(sidebarOpen));
  }, [sidebarOpen]);

  useEffect(() => {
    if (!loaded) return;
    if (settings.defaultModel) setModel(settings.defaultModel);
    if (!settings.deepseekApiKey) setShowSettings(true);
  }, [loaded, settings.defaultModel, settings.deepseekApiKey]);

  useEffect(() => {
    const cleanup = window.api.onConfirmRequest((req) => setConfirmRequest(req));
    return cleanup;
  }, []);

  // Cambiar la carpeta afecta SOLO a la conversación activa. También guardamos
  // como sugerencia para futuras conversaciones nuevas. Invalidamos la sesión
  // de Claude porque el cwd del proceso cambia y la sesión vieja referenciaba
  // el directorio anterior.
  const onSelectFolder = async () => {
    const folder = await window.api.pickFolder();
    if (folder) {
      updateCurrentConv({ projectFolder: folder, claudeSessionId: null });
      await updateSetting('lastProjectFolder', folder);
    }
  };

  // Decide si reusar la sesión de Claude para --resume. Solo es seguro hacerlo
  // si: (a) el modelo elegido es Claude, y (b) el último turno asistente
  // también fue Claude (sino la sesión interna ignoró un turno de DeepSeek).
  const pickClaudeSession = () => {
    if (model !== 'claude') return null;
    if (!currentConv?.claudeSessionId) return null;
    const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
    if (lastAssistant && lastAssistant.model && lastAssistant.model !== 'claude') {
      return null;
    }
    return currentConv.claudeSessionId;
  };

  const onSend = (content, attachments) => {
    setEditingValue(null);
    sendMessage({
      content,
      model,
      projectFolder: currentConv?.projectFolder || null,
      attachments,
      claudeSessionId: pickClaudeSession(),
    });
  };

  const onEditMessage = (index) => {
    if (isStreaming) return;
    const target = messages[index];
    if (!target || target.role !== 'user') return;
    truncateBefore(index);
    setEditingValue(target.content);
    // Editar un mensaje rompe la linealidad de la sesión interna de Claude
    // (la sesión todavía tiene los turnos posteriores que el front borró).
    // La invalidamos para arrancar fresco la próxima vez.
    if (currentConv?.claudeSessionId) {
      updateCurrentConv({ claudeSessionId: null });
    }
  };

  const onCancelEdit = () => setEditingValue(null);

  const onChangeModel = (newModel) => {
    setModel(newModel);
    updateSetting('defaultModel', newModel);
  };

  const onSelectConversation = (id) => {
    if (isStreaming) return;
    setEditingValue(null);
    selectConversation(id);
  };

  const onNewConversation = () => {
    if (isStreaming) return;
    setEditingValue(null);
    newConversation(settings.lastProjectFolder || null);
  };

  // Compactar el chat: pide al modelo un resumen de la conversación actual y
  // crea una nueva conversación pre-poblada con ese resumen como contexto
  // inicial. La conversación original queda intacta en el historial.
  const onCompact = async () => {
    if (isStreaming || compacting) return;
    if (!messages || messages.length < 2) return;
    setCompacting(true);
    try {
      const summaryRequest = {
        role: 'user',
        content: `Resume esta conversación de forma compacta para que pueda continuarla en un nuevo chat sin perder lo importante. Incluí en formato markdown:

1. **Proyecto y contexto**: carpeta, tecnologías, objetivo general.
2. **Decisiones técnicas** importantes tomadas hasta ahora.
3. **Cambios o tareas** completadas.
4. **Estado actual** y próximos pasos pendientes.
5. **Archivos clave** mencionados o modificados (con paths).

Sé conciso pero completo. NO repitas el chat literal — solo lo esencial para continuar.`,
      };
      // Pasamos los messages del UI sin attachments ni placeholders vacíos.
      const cleanMessages = messages
        .filter((m) => m.content || m.blocks?.length || m.attachments?.length)
        .map(({ attachments: _a, blocks: _b, usage: _u, modelId: _mi, route: _r, ...rest }) => rest);
      const result = await window.api.summarize({
        model,
        messages: [...cleanMessages, summaryRequest],
      });
      if (result?.error) {
        alert(`No se pudo compactar: ${result.error}`);
        return;
      }
      const summary = (result?.text || '').trim();
      if (!summary) {
        alert('La compactación devolvió un resumen vacío. Probá de nuevo.');
        return;
      }
      createCompactedConversation(currentConv, summary);
    } finally {
      setCompacting(false);
    }
  };

  const resolveConfirm = (approved) => {
    if (confirmRequest) {
      window.api.resolveConfirm(confirmRequest.id, approved);
      setConfirmRequest(null);
    }
  };

  return (
    <div className="h-full flex bg-stone-900 text-stone-100">
      {/* Sidebar estilo Claude web (colapsable con animación). El wrapper
          anima el ancho mientras el contenido interno mantiene w-64 para no
          aplastarse durante la transición. */}
      <div
        className={`flex-shrink-0 overflow-hidden transition-[width] duration-300 ease-in-out ${
          sidebarOpen ? 'w-64' : 'w-0'
        }`}
      >
      <aside className="w-64 h-full bg-stone-950 border-r border-stone-800/80 flex flex-col">
        {/* Cabecera con logo y botón colapsar */}
        <div className="px-4 py-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-6 h-6 rounded-md bg-orange-500 flex items-center justify-center text-stone-950 font-bold text-sm flex-shrink-0">
              D
            </span>
            <h1 className="text-base font-semibold text-stone-100 truncate">DualMind</h1>
          </div>
          <button
            onClick={() => setSidebarOpen(false)}
            className="text-stone-400 hover:text-stone-200 hover:bg-stone-800 rounded-md p-1 transition-colors"
            title="Ocultar sidebar"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
              <line x1="9" y1="3" x2="9" y2="21" />
            </svg>
          </button>
        </div>

        <div className="px-3">
          <button
            onClick={onNewConversation}
            disabled={isStreaming}
            className="w-full flex items-center gap-2 text-sm text-stone-200 hover:bg-stone-800 disabled:opacity-50 rounded-md px-3 py-2 transition-colors"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            Nuevo chat
          </button>
        </div>

        {/* Lista de conversaciones */}
        <div className="flex-1 px-3 min-h-0 flex flex-col">
          {convLoaded && (
            <ConversationList
              list={conversations}
              currentId={currentId}
              onSelect={onSelectConversation}
              onDelete={removeConversation}
              disabled={isStreaming}
            />
          )}
        </div>

        {/* Footer: configuración */}
        <div className="border-t border-stone-800/80 p-3">
          <button
            onClick={() => setShowSettings(true)}
            className="w-full flex items-center gap-2 text-sm text-stone-400 hover:text-stone-200 hover:bg-stone-800 rounded-md px-3 py-2 transition-colors"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            Configuración
          </button>
        </div>
      </aside>
      </div>

      {/* Panel del chat */}
      <main className="flex-1 flex flex-col min-w-0 bg-stone-900">
        {/* Header del chat: (toggle si está oculto) + título + carpeta.
            El botón de mostrar sidebar también anima su aparición. */}
        <header className="border-b border-stone-800/80 px-4 py-3 flex items-center gap-3">
          <button
            onClick={() => setSidebarOpen(true)}
            disabled={sidebarOpen}
            aria-hidden={sidebarOpen}
            tabIndex={sidebarOpen ? -1 : 0}
            className={`text-stone-400 hover:text-stone-200 hover:bg-stone-800 rounded-md transition-all duration-300 ease-in-out overflow-hidden ${
              sidebarOpen
                ? 'opacity-0 w-0 p-0 pointer-events-none'
                : 'opacity-100 w-7 p-1'
            }`}
            title="Mostrar sidebar"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
              <line x1="9" y1="3" x2="9" y2="21" />
            </svg>
          </button>
          <div className="flex-1 min-w-0">
            <span className="text-sm font-medium text-stone-200 truncate block">
              {currentConv?.title || 'Nueva conversación'}
            </span>
          </div>
          <FolderPicker
            compact
            folder={currentConv?.projectFolder}
            onPick={onSelectFolder}
          />
        </header>

        {error && (
          <div className="bg-red-900/40 border-b border-red-800/60 px-4 py-2 text-sm text-red-200 whitespace-pre-wrap">
            {error.message}
            {error.code === 'NO_API_KEY' || error.code === 'UNAUTHORIZED' ? (
              <button onClick={() => setShowSettings(true)} className="ml-2 underline">
                Abrir configuración
              </button>
            ) : null}
          </div>
        )}

        <ChatView
          messages={messages}
          waitingFirstToken={waitingFirstToken}
          onEditMessage={onEditMessage}
          canEdit={!isStreaming}
        />

        <ContextBar
          messages={messages}
          currentModel={model}
          onCompact={onCompact}
          compacting={compacting}
        />

        <InputBar
          onSend={onSend}
          disabled={isStreaming}
          isStreaming={isStreaming}
          onStop={stopStreaming}
          editingValue={editingValue}
          onCancelEdit={onCancelEdit}
          model={model}
          onChangeModel={onChangeModel}
          settings={settings}
          updateSetting={updateSetting}
          lastClaudeModelId={(() => {
            // Último modelId de un mensaje Claude para que el dropdown lo
            // muestre como label cuando el modo es CLI (read-only).
            for (let i = messages.length - 1; i >= 0; i--) {
              const m = messages[i];
              if (m.role === 'assistant' && m.model === 'claude' && m.modelId) {
                return m.modelId;
              }
            }
            return null;
          })()}
        />
      </main>

      {showSettings && (
        <SettingsPanel
          settings={settings}
          updateSetting={updateSetting}
          onClose={() => setShowSettings(false)}
        />
      )}

      {confirmRequest && <ConfirmModal request={confirmRequest} onResolve={resolveConfirm} />}
    </div>
  );
}
