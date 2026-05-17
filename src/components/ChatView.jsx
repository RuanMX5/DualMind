// Lista scrolleable de mensajes, centrada al estilo Claude web (max-w-3xl).
// Auto-scroll al final cuando llegan tokens.
import { useEffect, useRef } from 'react';
import MessageBubble from './MessageBubble.jsx';

export default function ChatView({ messages, waitingFirstToken, onEditMessage, canEdit }) {
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, waitingFirstToken]);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-3xl mx-auto px-6 py-8">
        {messages.length === 0 ? (
          <div className="h-[60vh] flex items-center justify-center text-stone-500">
            <div className="text-center">
              <h2 className="text-3xl font-semibold mb-3 text-stone-200">DualMind</h2>
              <p className="text-sm">
                Chatea con DeepSeek y Claude en una misma conversación.
              </p>
            </div>
          </div>
        ) : (
          messages.map((m, i) => {
            // El último mensaje vacío del asistente mientras streamea muestra
            // los puntitos animados in-place (no abajo, para no duplicar).
            const isLastAssistantWaiting =
              i === messages.length - 1 &&
              m.role === 'assistant' &&
              !m.content &&
              waitingFirstToken;
            return (
              <MessageBubble
                key={i}
                message={m}
                canEdit={canEdit && m.role === 'user'}
                onEdit={() => onEditMessage?.(i)}
                waiting={isLastAssistantWaiting}
              />
            );
          })
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
}
