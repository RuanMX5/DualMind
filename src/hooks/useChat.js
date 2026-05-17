// Hook que maneja una conversación: estado en memoria + persistencia automática
// en electron-store. Las conversaciones se guardan como JSON dentro de
// %APPDATA%\dual-chat-app\config.json — sin BD.
//
// Convención: si `conversationId` es null, no se persiste nada (no debería pasar
// en la UI, ya que App siempre garantiza una conversación activa).
import { useCallback, useEffect, useRef, useState } from 'react';

function genId() {
  return 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

// Genera un título legible a partir del primer mensaje del usuario.
function deriveTitle(messages) {
  const firstUser = messages.find((m) => m.role === 'user');
  if (!firstUser) return 'Nueva conversación';
  const text = firstUser.content.trim().replace(/\s+/g, ' ');
  return text.length > 50 ? text.slice(0, 50) + '…' : text;
}

export function useChat({ conversationId, onTitleChange, onSessionInfo }) {
  const [messages, setMessages] = useState([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState(null);
  const [toolEvents, setToolEvents] = useState([]);
  const [hydrated, setHydrated] = useState(false);

  const currentRequestId = useRef(null);
  const firstTokenReceived = useRef(false);
  const saveTimer = useRef(null);
  // Recordamos el ID hidratado para detectar cambios.
  const hydratedFor = useRef(null);

  // Carga la conversación cuando cambia el ID.
  useEffect(() => {
    let cancelled = false;
    setHydrated(false);
    setError(null);
    setToolEvents([]);
    if (!conversationId) {
      setMessages([]);
      hydratedFor.current = null;
      return () => {
        cancelled = true;
      };
    }
    window.api.getConversation(conversationId).then((conv) => {
      if (cancelled) return;
      setMessages(conv?.messages || []);
      hydratedFor.current = conversationId;
      setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  // Persistencia con debounce. Solo guardamos cuando los mensajes pertenecen
  // a la conversación que ya hidratamos (evita pisar otra conversación si el
  // usuario cambia rápido).
  useEffect(() => {
    if (!hydrated || hydratedFor.current !== conversationId || !conversationId) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      const title = deriveTitle(messages);
      window.api.saveConversation({
        id: conversationId,
        title,
        messages,
      });
      onTitleChange?.(conversationId, title);
    }, 300);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [messages, hydrated, conversationId, onTitleChange]);

  // Suscripción a eventos de streaming desde el main process.
  useEffect(() => {
    const cleanup = window.api.onChatEvent((data) => {
      if (data.requestId !== currentRequestId.current) return;

      // Token simple (usado por DeepSeek y por Claude en modo legacy sin
      // stream_event): se concatena al `content` del último mensaje del
      // asistente. Si el mensaje tiene `blocks`, también extiende el último
      // block de texto para mantener consistencia.
      if (data.type === 'delta') {
        if (!firstTokenReceived.current) firstTokenReceived.current = true;
        setMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last && last.role === 'assistant') {
            next[next.length - 1] = {
              ...last,
              content: (last.content || '') + data.text,
              model: data.model || last.model,
            };
          }
          return next;
        });
      }
      // Inicio de un bloque (text / thinking / tool_use).
      else if (data.type === 'block_start') {
        setMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (!last || last.role !== 'assistant') return prev;
          const blocks = last.blocks ? [...last.blocks] : [];
          if (data.kind === 'text') {
            blocks.push({ type: 'text', text: '' });
          } else if (data.kind === 'thinking') {
            blocks.push({ type: 'thinking', text: '' });
          } else if (data.kind === 'tool_use') {
            blocks.push({
              type: 'tool_use',
              toolName: data.toolName,
              toolUseId: data.toolUseId,
              input: {},
              output: '',
              status: 'pending',
            });
          }
          next[next.length - 1] = { ...last, blocks };
          return next;
        });
      }
      // Delta dentro de un bloque (texto streamado token a token).
      else if (data.type === 'block_delta') {
        if (!firstTokenReceived.current) firstTokenReceived.current = true;
        setMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (!last || last.role !== 'assistant' || !last.blocks?.length) return prev;
          const blocks = [...last.blocks];
          const lastIdx = blocks.length - 1;
          const target = blocks[lastIdx];
          if (target && target.type === data.kind) {
            blocks[lastIdx] = { ...target, text: (target.text || '') + data.text };
          }
          // `content` queda como concat de textos visibles para que el título
          // de la conversación y la búsqueda sigan funcionando.
          const content = blocks
            .filter((b) => b.type === 'text')
            .map((b) => b.text)
            .join('');
          next[next.length - 1] = { ...last, blocks, content };
          return next;
        });
      }
      // Cierre de un bloque (no requiere acción especial — solo lo recibimos).
      else if (data.type === 'block_stop') {
        // no-op
      }
      // Llegaron los args completos de una tool_use (json parseado).
      else if (data.type === 'tool_input_complete') {
        setMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (!last || !last.blocks) return prev;
          const blocks = last.blocks.map((b) =>
            b.type === 'tool_use' && b.toolUseId === data.toolUseId
              ? { ...b, input: data.input }
              : b
          );
          next[next.length - 1] = { ...last, blocks };
          return next;
        });
      }
      // Resultado de una herramienta (puede llegar en un mensaje posterior).
      // Buscamos el bloque tool_use con ese id en TODOS los mensajes del
      // asistente y le pegamos el output.
      else if (data.type === 'tool_result') {
        setMessages((prev) => {
          const next = [...prev];
          for (let i = next.length - 1; i >= 0; i--) {
            const m = next[i];
            if (m.role !== 'assistant' || !m.blocks) continue;
            let found = false;
            const blocks = m.blocks.map((b) => {
              if (b.type === 'tool_use' && b.toolUseId === data.toolUseId) {
                found = true;
                return {
                  ...b,
                  output: data.content,
                  isError: data.isError,
                  status: 'done',
                };
              }
              return b;
            });
            if (found) {
              next[i] = { ...m, blocks };
              break;
            }
          }
          return next;
        });
      } else if (data.type === 'session_info') {
        // Claude Code reporta su session_id en el primer evento `system`.
        // Lo persistimos vía callback para usar `--resume` en el próximo turno.
        onSessionInfo?.({ model: data.model, sessionId: data.sessionId });
      } else if (data.type === 'model_info') {
        // ID exacto del modelo (ej "claude-sonnet-4-5-20250929[1m]") y la
        // ruta usada ('cli' | 'api'). Sirven para mostrar etiqueta y para
        // ajustar el límite del context window.
        setMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last && last.role === 'assistant') {
            next[next.length - 1] = {
              ...last,
              modelId: last.modelId || data.modelId,
              route: last.route || data.route,
            };
          }
          return next;
        });
      } else if (data.type === 'usage') {
        // Guardamos el usage en el último mensaje del asistente para mostrar
        // los tokens consumidos en ese turno y calcular el contexto actual.
        setMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last && last.role === 'assistant') {
            next[next.length - 1] = {
              ...last,
              usage: {
                inputTokens: data.inputTokens || 0,
                outputTokens: data.outputTokens || 0,
                cacheCreation: data.cacheCreation || 0,
                cacheRead: data.cacheRead || 0,
                totalCostUsd: data.totalCostUsd,
                model: data.model,
              },
            };
          }
          return next;
        });
      } else if (data.type === 'tool_call') {
        setToolEvents((prev) => [...prev, { kind: 'call', name: data.name, args: data.args }]);
      } else if (data.type === 'error') {
        setError(data);
        setMessages((prev) => {
          if (prev.length === 0) return prev;
          const last = prev[prev.length - 1];
          if (last.role === 'assistant' && !last.content && !last.blocks?.length) {
            return prev.slice(0, -1);
          }
          return prev;
        });
      } else if (data.type === 'done') {
        setIsStreaming(false);
        currentRequestId.current = null;
      }
    });
    return cleanup;
  }, []);

  const sendMessage = useCallback(
    async ({ content, model, projectFolder, attachments, claudeSessionId }) => {
      const hasAttachments = attachments && attachments.length > 0;
      if ((!content.trim() && !hasAttachments) || isStreaming) return;
      setError(null);
      firstTokenReceived.current = false;

      // Mensaje del usuario: incluye attachments si existen (solo para mostrar
      // localmente; los modelos actuales no procesan imágenes desde aquí).
      const userMsg = { role: 'user', content };
      if (hasAttachments) userMsg.attachments = attachments;

      const placeholderAssistant = { role: 'assistant', content: '', model };
      const newMessages = [...messages, userMsg];
      setMessages([...newMessages, placeholderAssistant]);
      setIsStreaming(true);

      // Enviamos al backend INCLUYENDO los attachments. Cada modelo decide:
      // Claude los carga como imágenes (vía archivo temporal + @ruta);
      // DeepSeek los descarta y avisa que no tiene visión.
      // claudeSessionId, si viene, activa el modo --resume en el backend.
      const { requestId } = await window.api.sendMessage({
        model,
        messages: newMessages,
        projectFolder,
        claudeSessionId: claudeSessionId || null,
      });
      currentRequestId.current = requestId;
    },
    [messages, isStreaming]
  );

  // Trunca el historial dejando solo los mensajes ANTES del índice dado
  // (al editar un mensaje del usuario).
  const truncateBefore = useCallback((index) => {
    setMessages((prev) => prev.slice(0, index));
    setError(null);
  }, []);

  const stopStreaming = useCallback(() => {
    if (currentRequestId.current) {
      window.api.stopMessage(currentRequestId.current);
    }
  }, []);

  return {
    messages,
    isStreaming,
    error,
    toolEvents,
    sendMessage,
    truncateBefore,
    stopStreaming,
    waitingFirstToken: isStreaming && !firstTokenReceived.current,
  };
}

// Helper exportado para que App pueda generar IDs sin duplicar lógica.
useChat.genId = genId;
