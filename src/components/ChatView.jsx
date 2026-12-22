// Lista de mensajes con auto-scroll que respeta al usuario cuando sube.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AssistantMessage, UserMessage } from './Message.jsx';
import { IconArrowDown } from '../lib/icons.jsx';

const STICK_THRESHOLD = 80;

export function ChatView({ messages, streaming, projectFolder, onEdit, onRegenerate, onContinue, onOpenSettings, children }) {
  const scrollRef = useRef(null);
  const stick = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    stick.current = distance < STICK_THRESHOLD;
    setShowJump(distance > 400);
  }, []);

  const scrollToBottom = useCallback((smooth) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    stick.current = true;
  }, []);

  // Al enviar un mensaje nuevo siempre se baja hasta el final.
  const lastUserId = [...messages].reverse().find((m) => m.role === 'user')?.id;
  useLayoutEffect(() => {
    scrollToBottom(false);
  }, [lastUserId, scrollToBottom]);

  useLayoutEffect(() => {
    if (stick.current) scrollToBottom(false);
  }, [messages, scrollToBottom]);

  // Si cambia el tamaño (imágenes que cargan, ventana…) se mantiene abajo.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);

  const busy = !!streaming;
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scrollRef} onScroll={onScroll} className="h-full overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-6 pb-10 pt-6">
          {messages.map((m, i) => {
            const isLast = i === messages.length - 1;
            return (
              <div key={m.id || i} className={m.role === 'user' ? 'mb-6 mt-2' : 'mb-8'}>
                {m.role === 'user' ? (
                  <UserMessage message={m} index={i} canEdit={!busy} onEdit={onEdit} />
                ) : (
                  <AssistantMessage
                    message={m}
                    streaming={busy && isLast && !!m.pending}
                    isLast={isLast}
                    busy={busy}
                    projectFolder={projectFolder}
                    onRegenerate={onRegenerate}
                    onContinue={onContinue}
                    onOpenSettings={onOpenSettings}
                  />
                )}
              </div>
            );
          })}
          {children}
        </div>
      </div>
      {showJump && (
        <button
          onClick={() => scrollToBottom(true)}
          className="absolute bottom-4 left-1/2 flex h-9 w-9 -translate-x-1/2 animate-fade-in items-center justify-center rounded-full border border-white/[0.1] bg-ink-800/95 text-ink-200 shadow-pop backdrop-blur transition-colors hover:bg-ink-750"
          aria-label="Ir al final"
          title="Ir al final"
        >
          <IconArrowDown size={16} />
        </button>
      )}
    </div>
  );
}
