// Lista de conversaciones (solo metadatos) y cuál está activa. Una
// conversación nueva es un "borrador" que no se guarda hasta el primer mensaje.
import { useCallback, useEffect, useRef, useState } from 'react';
import { genId } from '../lib/chat.js';

function sortList(list) {
  return [...list].sort(
    (a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.updatedAt || 0) - (a.updatedAt || 0)
  );
}

export function useConversations() {
  const [list, setList] = useState([]);
  const [currentId, setCurrentId] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const listRef = useRef(list);
  listRef.current = list;

  useEffect(() => {
    let cancelled = false;
    Promise.all([window.api.listConversations(), window.api.getSettings()]).then(([items, settings]) => {
      if (cancelled) return;
      setList(sortList(items));
      const saved = settings.currentConversationId;
      const id = items.some((c) => c.id === saved) ? saved : items[0]?.id || genId('c');
      setCurrentId(id);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (currentId && listRef.current.some((c) => c.id === currentId)) {
      window.api.setSetting('currentConversationId', currentId);
    }
  }, [currentId, list]);

  const upsert = useCallback((summary) => {
    if (!summary?.id) return;
    setList((prev) => sortList([summary, ...prev.filter((c) => c.id !== summary.id)]));
  }, []);

  const createDraft = useCallback(() => {
    const id = genId('c');
    setCurrentId(id);
    return id;
  }, []);

  const remove = useCallback(async (id) => {
    await window.api.deleteConversation(id);
    const remaining = listRef.current.filter((c) => c.id !== id);
    setList(remaining);
    setCurrentId((cur) => (cur === id ? remaining[0]?.id || genId('c') : cur));
  }, []);

  const rename = useCallback(
    async (id, title) => {
      const clean = title.trim().slice(0, 120);
      if (!clean) return;
      upsert(await window.api.saveConversation({ id, title: clean, customTitle: true }));
    },
    [upsert]
  );

  const togglePin = useCallback(
    async (id) => {
      const conv = listRef.current.find((c) => c.id === id);
      if (!conv) return;
      upsert(await window.api.saveConversation({ id, pinned: !conv.pinned }));
    },
    [upsert]
  );

  // Crea una conversación ya poblada (p. ej. al compactar) y la activa.
  const createWith = useCallback(
    async (conv) => {
      const id = genId('c');
      const summary = await window.api.saveConversation({ id, createdAt: Date.now(), ...conv });
      upsert(summary);
      setCurrentId(id);
      return id;
    },
    [upsert]
  );

  return {
    list,
    currentId,
    loaded,
    select: setCurrentId,
    createDraft,
    remove,
    rename,
    togglePin,
    createWith,
    upsert,
    isSaved: (id) => list.some((c) => c.id === id),
  };
}
