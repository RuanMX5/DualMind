// Hook que lista las conversaciones guardadas y expone operaciones para
// crear/borrar/cambiar la actual. La verdad de los datos vive en electron-store
// (vía IPC); este hook solo cachea la lista en memoria para la UI.
import { useCallback, useEffect, useState } from 'react';

function genId() {
  return 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

export function useConversations() {
  const [list, setList] = useState([]); // [{id, title, updatedAt, messages}]
  const [currentId, setCurrentId] = useState(null);
  const [loaded, setLoaded] = useState(false);

  // Carga inicial: lista de conversaciones + cuál era la activa la última vez.
  useEffect(() => {
    let cancelled = false;
    Promise.all([window.api.listConversations(), window.api.getSettings()]).then(
      ([conversations, settings]) => {
        if (cancelled) return;
        setList(conversations);
        // Si la conversación que estaba activa todavía existe, la usamos;
        // si no, usamos la más reciente; si no hay ninguna, creamos una vacía.
        let activeId = settings.currentConversationId;
        if (!activeId || !conversations.find((c) => c.id === activeId)) {
          activeId = conversations[0]?.id || null;
        }
        if (!activeId) {
          activeId = genId();
          // Creamos una conversación vacía para empezar.
          const newConv = {
            id: activeId,
            title: 'Nueva conversación',
            messages: [],
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          window.api.saveConversation(newConv);
          setList([newConv]);
        }
        setCurrentId(activeId);
        window.api.setSetting('currentConversationId', activeId);
        setLoaded(true);
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // Crear nueva conversación y hacerla activa.
  // `defaultProjectFolder` es la carpeta sugerida (suele ser la última usada).
  const newConversation = useCallback((defaultProjectFolder = null) => {
    const id = genId();
    const conv = {
      id,
      title: 'Nueva conversación',
      messages: [],
      projectFolder: defaultProjectFolder,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    window.api.saveConversation(conv);
    setList((prev) => [conv, ...prev.filter((c) => c.id !== id)]);
    setCurrentId(id);
    window.api.setSetting('currentConversationId', id);
  }, []);

  const selectConversation = useCallback((id) => {
    setCurrentId(id);
    window.api.setSetting('currentConversationId', id);
  }, []);

  const removeConversation = useCallback(
    async (id) => {
      const newCurrent = await window.api.deleteConversation(id);
      const fresh = await window.api.listConversations();
      setList(fresh);
      // Si borramos la actual, el back ya devolvió el siguiente cursor.
      if (id === currentId) {
        if (newCurrent) {
          setCurrentId(newCurrent);
          window.api.setSetting('currentConversationId', newCurrent);
        } else {
          // No quedan conversaciones: creamos una vacía.
          const nid = genId();
          const conv = {
            id: nid,
            title: 'Nueva conversación',
            messages: [],
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          window.api.saveConversation(conv);
          setList([conv]);
          setCurrentId(nid);
          window.api.setSetting('currentConversationId', nid);
        }
      }
    },
    [currentId]
  );

  // Llamado por useChat cuando cambia el título de la conversación activa.
  // Actualiza solo el item correspondiente en la lista local.
  const updateLocalTitle = useCallback((id, title) => {
    setList((prev) => prev.map((c) => (c.id === id ? { ...c, title, updatedAt: Date.now() } : c)));
  }, []);

  // Crea una conversación nueva pre-poblada con un resumen del chat anterior.
  // Útil para "compactar": liberás el context window pero conservás lo
  // importante, igual que /compact de Claude Code.
  const createCompactedConversation = useCallback((origConv, summaryText) => {
    const id = genId();
    const conv = {
      id,
      title: `↻ ${origConv?.title || 'Conversación'}`,
      projectFolder: origConv?.projectFolder || null,
      messages: [
        {
          role: 'user',
          content:
            'Continúo este chat. Acá está el resumen compactado del contexto previo:',
        },
        {
          role: 'assistant',
          content: summaryText,
        },
      ],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    window.api.saveConversation(conv);
    setList((prev) => [conv, ...prev.filter((c) => c.id !== id)]);
    setCurrentId(id);
    window.api.setSetting('currentConversationId', id);
    return id;
  }, []);

  // Aplica un patch parcial a la conversación actual (ej: cambiar projectFolder)
  // y persiste vía saveConversation (que hace merge en el backend).
  const updateCurrentConv = useCallback(
    (patch) => {
      if (!currentId) return;
      const updatedAt = Date.now();
      setList((prev) =>
        prev.map((c) => (c.id === currentId ? { ...c, ...patch, updatedAt } : c))
      );
      window.api.saveConversation({ id: currentId, ...patch });
    },
    [currentId]
  );

  // Conversación activa, derivada de la lista.
  const currentConv = list.find((c) => c.id === currentId) || null;

  return {
    list,
    currentId,
    currentConv,
    loaded,
    newConversation,
    selectConversation,
    removeConversation,
    updateLocalTitle,
    updateCurrentConv,
    createCompactedConversation,
  };
}
