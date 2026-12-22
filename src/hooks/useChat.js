// Estado de la conversación activa: carga, envío, streaming y guardado.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyEvent,
  canContinue,
  deriveTitle,
  finalizeMessage,
  findResume,
  genId,
  invalidateSessions,
  slimForSend,
} from '../lib/chat.js';

const FLUSH_MS = 32;
const AUTOSAVE_MS = 30000;
const NO_SPEND = { cost: 0, input: 0, output: 0 };

// Lo gastado en respuestas que se descartan (editar o regenerar) sigue contando
// en el total de la conversación.
function addSpend(spent, removed) {
  const out = { ...NO_SPEND, ...spent };
  for (const m of removed) {
    if (!m.usage) continue;
    out.input += m.usage.inputTokens || 0;
    out.output += m.usage.outputTokens || 0;
    if (m.billing !== 'subscription') out.cost += m.usage.costUsd || 0;
  }
  return out;
}

export function useChat({ conversationId, defaultFolder, onSaved, onError }) {
  const [messages, setMessages] = useState([]);
  // allowAll: "Permitir siempre en este chat" (no pedir confirmaciones aquí).
  const [meta, setMeta] = useState({ projectFolder: null, title: '', customTitle: false, exists: false, allowAll: false, discarded: null });
  const [loading, setLoading] = useState(true);
  const [streaming, setStreaming] = useState(null); // { requestId, provider }
  const [loadedId, setLoadedId] = useState(null); // conversación cuyos mensajes están cargados

  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const convIdRef = useRef(conversationId);
  const streamRef = useRef(null);
  const queueRef = useRef([]);
  const timerRef = useRef(null);
  const persistFlag = useRef(false);
  const callbacks = useRef({ onSaved, onError, defaultFolder });
  callbacks.current = { onSaved, onError, defaultFolder };

  // ----- Guardado -----
  const persistTo = useCallback(async (id, msgs, m) => {
    if (!id) return;
    // Una respuesta en curso se guarda como interrumpida: si la app se cierra
    // de golpe se podrá continuar.
    const clean = msgs
      .filter((x) => !x.pending || x.blocks?.length)
      .map((x) => (x.pending ? finalizeMessage({ ...x, stopped: true }) : x));
    if (clean.length === 0 && !m.exists) return;
    const patch = { id, messages: clean, projectFolder: m.projectFolder || null, allowAll: !!m.allowAll, discarded: m.discarded || null };
    patch.title = m.customTitle && m.title ? m.title : deriveTitle(clean);
    if (m.customTitle) patch.customTitle = true;
    try {
      const summary = await window.api.saveConversation(patch);
      if (convIdRef.current === id) setMeta((prev) => ({ ...prev, exists: true, title: summary.title }));
      callbacks.current.onSaved?.(summary);
    } catch (err) {
      callbacks.current.onError?.(`No se pudo guardar la conversación: ${err.message}`);
    }
  }, []);

  const persist = useCallback((msgs) => persistTo(convIdRef.current, msgs, metaRef.current), [persistTo]);

  // ----- Carga -----
  useEffect(() => {
    let cancelled = false;
    // Si se cambia de conversación con una respuesta en curso, se detiene y
    // lo recibido hasta ahora se guarda en su conversación.
    const s = streamRef.current;
    if (s && s.conversationId !== conversationId) {
      window.api.stopMessage(s.requestId);
      clearTimeout(timerRef.current);
      timerRef.current = null;
      const events = queueRef.current;
      queueRef.current = [];
      streamRef.current = null;
      setStreaming(null);
      const msgs = messagesRef.current.map((m) =>
        m.id === s.assistantId ? finalizeMessage({ ...events.reduce(applyEvent, m), stopped: true }) : m
      );
      persistTo(s.conversationId, msgs, metaRef.current);
    }
    persistFlag.current = false;
    convIdRef.current = conversationId;
    if (!conversationId) return undefined;
    setLoading(true);
    window.api
      .getConversation(conversationId)
      .then((conv) => {
        if (cancelled) return;
        setLoadedId(conversationId);
        if (conv) {
          messagesRef.current = conv.messages || [];
          setMessages(conv.messages || []);
          setMeta({
            projectFolder: conv.projectFolder || null,
            title: conv.title || '',
            customTitle: !!conv.customTitle,
            exists: true,
            allowAll: !!conv.allowAll,
            discarded: conv.discarded || null,
          });
        } else {
          messagesRef.current = [];
          setMessages([]);
          setMeta({ projectFolder: callbacks.current.defaultFolder || null, title: '', customTitle: false, exists: false, allowAll: false, discarded: null });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadedId(conversationId);
        callbacks.current.onError?.(`No se pudo abrir la conversación: ${err.message}`);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  // Guarda tras los cambios marcados (fuera de los updaters de estado).
  useEffect(() => {
    if (!persistFlag.current) return;
    persistFlag.current = false;
    persist(messages);
  }, [messages, persist]);

  const commit = useCallback((updater) => {
    persistFlag.current = true;
    setMessages(updater);
  }, []);

  // ----- Streaming -----
  const flush = useCallback(() => {
    clearTimeout(timerRef.current);
    timerRef.current = null;
    const events = queueRef.current;
    const s = streamRef.current;
    if (!events.length || !s) return;
    queueRef.current = [];
    setMessages((prev) => prev.map((m) => (m.id === s.assistantId ? events.reduce(applyEvent, m) : m)));
  }, []);

  const finish = useCallback(() => {
    flush();
    const s = streamRef.current;
    streamRef.current = null;
    setStreaming(null);
    if (!s) return;
    commit((prev) => prev.map((m) => (m.id === s.assistantId ? finalizeMessage(m) : m)));
  }, [flush, commit]);

  useEffect(() => {
    return window.api.onChatEvent((ev) => {
      const s = streamRef.current;
      if (!s || ev.requestId !== s.requestId) return;
      if (ev.type === 'done') {
        finish();
        return;
      }
      queueRef.current.push(ev);
      if (!timerRef.current) timerRef.current = setTimeout(flush, FLUSH_MS);
    });
  }, [flush, finish]);

  // Autoguardado durante las respuestas largas.
  useEffect(() => {
    if (!streaming) return undefined;
    const t = setInterval(() => {
      if (streamRef.current?.conversationId === convIdRef.current) persist(messagesRef.current);
    }, AUTOSAVE_MS);
    return () => clearInterval(t);
  }, [streaming, persist]);

  // ----- Acciones -----
  // Lanza la petición. shown: mensajes en pantalla (el último es la respuesta
  // en curso); history: lo que se envía al modelo.
  const launch = useCallback(
    async ({ shown, history, provider, resume, continueTurn = false }) => {
      const assistant = shown[shown.length - 1];
      const requestId = genId('req');
      streamRef.current = { requestId, assistantId: assistant.id, conversationId: convIdRef.current };
      queueRef.current = [];
      setStreaming({ requestId, provider });
      commit(shown);
      try {
        await window.api.sendMessage({
          requestId,
          provider,
          messages: slimForSend(history),
          projectFolder: metaRef.current.projectFolder || null,
          resume,
          conversationId: convIdRef.current,
          assistantId: assistant.id,
          allowAll: !!metaRef.current.allowAll,
          continueTurn,
        });
      } catch (err) {
        if (streamRef.current?.requestId !== requestId) return;
        queueRef.current.push({ type: 'error', message: err.message || String(err), code: 'IPC' });
        finish();
      }
    },
    [commit, finish]
  );

  const send = useCallback(
    async ({ text, attachments = [], provider, editIndex = null }) => {
      if (streamRef.current) return false;
      const trimmed = (text || '').trim();
      if (!trimmed && attachments.length === 0) return false;

      const current = messagesRef.current;
      const base =
        editIndex !== null && editIndex >= 0
          ? invalidateSessions(current.slice(0, editIndex), current.slice(editIndex))
          : current;
      if (editIndex !== null && editIndex >= 0) {
        const discarded = addSpend(metaRef.current.discarded, current.slice(editIndex));
        metaRef.current = { ...metaRef.current, discarded };
        setMeta((prev) => ({ ...prev, discarded }));
      }
      const userMsg = {
        id: genId(),
        role: 'user',
        content: trimmed,
        ...(attachments.length ? { attachments } : {}),
        createdAt: Date.now(),
      };
      const assistant = {
        id: genId(),
        role: 'assistant',
        model: provider,
        blocks: [],
        content: '',
        pending: true,
        createdAt: Date.now(),
      };
      const history = [...base, userMsg];
      launch({ shown: [...history, assistant], history, provider, resume: provider === 'claude' ? findResume(history) : null });
      return true;
    },
    [launch]
  );

  // Sigue una respuesta interrumpida (error, saldo agotado, detenida o cierre
  // de la app) desde el último paso completado, sin repetir lo ya hecho.
  const continueLast = useCallback(() => {
    if (streamRef.current) return false;
    const msgs = messagesRef.current;
    const last = msgs[msgs.length - 1];
    if (!canContinue(last)) return false;
    const { error, stopped, ...rest } = last;
    const provider = last.model === 'claude' ? 'claude' : 'deepseek';
    // findResume mira hasta el penúltimo mensaje: aquí interesa incluir el último.
    const resume = provider === 'claude' ? findResume([...msgs, null]) : null;
    launch({
      shown: [...msgs.slice(0, -1), { ...rest, pending: true, usageBase: last.usage }],
      history: msgs,
      provider,
      resume,
      continueTurn: true,
    });
    return true;
  }, [launch]);

  const regenerate = useCallback(
    (provider) => {
      const msgs = messagesRef.current;
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].role === 'user') {
          return send({ text: msgs[i].content, attachments: msgs[i].attachments || [], provider, editIndex: i });
        }
      }
      return false;
    },
    [send]
  );

  const stop = useCallback(() => {
    const s = streamRef.current;
    if (s) window.api.stopMessage(s.requestId);
  }, []);

  const setProjectFolder = useCallback(async (folder) => {
    setMeta((prev) => ({ ...prev, projectFolder: folder }));
    metaRef.current = { ...metaRef.current, projectFolder: folder };
    if (metaRef.current.exists && convIdRef.current) {
      const summary = await window.api.saveConversation({ id: convIdRef.current, projectFolder: folder });
      callbacks.current.onSaved?.(summary);
    }
  }, []);

  // "Permitir siempre en este chat": se aplica al instante a la respuesta en
  // curso y se guarda con la conversación.
  const setAllowAll = useCallback(async (value) => {
    const id = convIdRef.current;
    setMeta((prev) => ({ ...prev, allowAll: !!value }));
    metaRef.current = { ...metaRef.current, allowAll: !!value };
    if (!id) return;
    window.api.setAllowAll(id, !!value);
    if (metaRef.current.exists) {
      try {
        const summary = await window.api.saveConversation({ id, allowAll: !!value });
        callbacks.current.onSaved?.(summary);
      } catch (err) {
        callbacks.current.onError?.(`No se pudo guardar el permiso: ${err.message}`);
      }
    }
  }, []);

  const markRenamed = useCallback((title) => {
    setMeta((prev) => ({ ...prev, title, customTitle: true }));
    metaRef.current = { ...metaRef.current, title, customTitle: true };
  }, []);

  return {
    messages,
    meta,
    loading: loading || loadedId !== conversationId,
    loadedId,
    streaming,
    isStreaming: !!streaming,
    send,
    regenerate,
    continueLast,
    stop,
    setProjectFolder,
    setAllowAll,
    markRenamed,
  };
}
