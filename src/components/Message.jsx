// Mensajes del chat: usuario (burbuja) y asistente (bloques + acciones).
import { memo, useEffect, useRef, useState } from 'react';
import { Markdown, useCopy } from './Markdown.jsx';
import { ThinkingBlock, ToolCard } from './Blocks.jsx';
import { Dropdown, ProviderDot } from './ui.jsx';
import { formatCost, formatTokens, prettyModel } from '../lib/models.js';
import { messageText } from '../lib/chat.js';
import {
  IconAlert,
  IconCheck,
  IconCopy,
  IconInfo,
  IconPencil,
  IconRefresh,
  IconSettings,
  IconChevronDown,
} from '../lib/icons.jsx';

function ActionButton({ title, onClick, children, disabled }) {
  return (
    <button title={title} aria-label={title} onClick={onClick} disabled={disabled} className="icon-btn h-7 w-7">
      {children}
    </button>
  );
}

// ===== Usuario =====
export const UserMessage = memo(function UserMessage({ message, index, canEdit, onEdit }) {
  const [copied, copy] = useCopy();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content || '');
  const ref = useRef(null);

  useEffect(() => {
    if (!editing || !ref.current) return;
    const el = ref.current;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);

  useEffect(() => {
    if (!editing || !ref.current) return;
    ref.current.style.height = 'auto';
    ref.current.style.height = Math.min(ref.current.scrollHeight, 400) + 'px';
  }, [draft, editing]);

  const submit = () => {
    if (!draft.trim() && !message.attachments?.length) return;
    setEditing(false);
    onEdit(index, draft);
  };

  return (
    <div className="group flex flex-col items-end">
      {message.attachments?.length > 0 && (
        <div className="mb-2 flex max-w-[85%] flex-wrap justify-end gap-2">
          {message.attachments.map((a, i) => (
            <img
              key={a.id || i}
              src={a.dataUrl}
              alt={a.name || 'imagen'}
              title={a.name}
              className="max-h-48 max-w-[260px] rounded-xl border border-white/[0.08] object-cover"
            />
          ))}
        </div>
      )}
      {editing ? (
        <div className="w-full max-w-[85%] rounded-2xl border border-white/[0.1] bg-ink-850 p-3">
          <textarea
            ref={ref}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                setEditing(false);
                setDraft(message.content || '');
              }
            }}
            rows={1}
            className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-ink-100 outline-none"
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-[11.5px] text-ink-500">Se descartarán los mensajes posteriores.</span>
            <div className="flex gap-2">
              <button
                className="btn-ghost px-3 py-1.5"
                onClick={() => {
                  setEditing(false);
                  setDraft(message.content || '');
                }}
              >
                Cancelar
              </button>
              <button className="btn-primary px-3 py-1.5" onClick={submit}>
                Enviar
              </button>
            </div>
          </div>
        </div>
      ) : (
        message.content && (
          <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-white/[0.07] px-4 py-2.5 text-[15px] leading-relaxed text-ink-100">
            {message.content}
          </div>
        )
      )}
      {!editing && (
        <div className="mt-1 flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
          {message.content && (
            <ActionButton title="Copiar" onClick={() => copy(message.content)}>
              {copied ? <IconCheck size={14} className="text-emerald-400" /> : <IconCopy size={14} />}
            </ActionButton>
          )}
          {canEdit && (
            <ActionButton
              title="Editar"
              onClick={() => {
                setDraft(message.content || '');
                setEditing(true);
              }}
            >
              <IconPencil size={14} />
            </ActionButton>
          )}
        </div>
      )}
    </div>
  );
});

// ===== Asistente =====
const ERROR_HINTS = {
  UNAUTHORIZED: 'settings',
  NO_API_KEY: 'settings',
  NO_BALANCE: 'settings',
  FORBIDDEN: 'settings',
  MODEL_NOT_FOUND: 'settings',
  CLAUDE_NOT_FOUND: 'settings',
  CLI_AUTH: 'settings',
};

function ErrorCard({ error, onRetry, onOpenSettings, canRetry }) {
  const showSettings = ERROR_HINTS[error.code] || /api key|clave|autentic|401|no se encontr[oó] el ejecutable/i.test(error.message || '');
  return (
    <div className="my-2 rounded-xl border border-red-500/20 bg-red-500/[0.06] px-4 py-3">
      <div className="flex items-start gap-2.5">
        <IconAlert size={16} className="mt-0.5 flex-shrink-0 text-red-400" />
        <div className="min-w-0 flex-1">
          <div className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-red-200">{error.message}</div>
          <div className="mt-2.5 flex gap-2">
            {canRetry && (
              <button className="btn-secondary px-2.5 py-1 text-[12.5px]" onClick={onRetry}>
                <IconRefresh size={13} /> Reintentar
              </button>
            )}
            {showSettings && (
              <button className="btn-ghost px-2.5 py-1 text-[12.5px]" onClick={onOpenSettings}>
                <IconSettings size={13} /> Abrir configuración
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Notice({ notice }) {
  const warn = notice.level === 'warning';
  return (
    <div className={`my-1.5 flex items-start gap-2 text-[12.5px] ${warn ? 'text-amber-300/90' : 'text-ink-400'}`}>
      {warn ? <IconAlert size={13} className="mt-0.5 flex-shrink-0" /> : <IconInfo size={13} className="mt-0.5 flex-shrink-0" />}
      <span>{notice.text}</span>
    </div>
  );
}

function UsageInfo({ usage }) {
  if (!usage) return null;
  const cost = formatCost(usage.costUsd);
  const parts = [`${formatTokens(usage.inputTokens)} entrada`, `${formatTokens(usage.outputTokens)} salida`];
  if (usage.cacheRead) parts.push(`${formatTokens(usage.cacheRead)} de caché`);
  return (
    <span className="ml-1 text-[11.5px] text-ink-600" title={parts.join(' · ') + (usage.costEstimated ? ' · coste estimado' : '')}>
      {formatTokens((usage.inputTokens || 0) + (usage.outputTokens || 0))} tokens
      {cost && ` · ${usage.costEstimated ? '~' : ''}${cost}`}
    </span>
  );
}

function ProviderLabel({ message }) {
  const isClaude = message.model === 'claude';
  const name = isClaude ? 'Claude' : 'DeepSeek';
  const model = prettyModel(message.modelId);
  return (
    <div className="mb-2 flex items-center gap-2 text-[13px]">
      <ProviderDot provider={message.model} size={8} />
      <span className="font-semibold text-ink-100">{name}</span>
      {model && <span className="text-ink-500">{model.replace(/^DeepSeek /, '')}</span>}
      {isClaude && message.route === 'cli' && (
        <span className="rounded-md border border-white/[0.07] px-1.5 py-[1px] text-[10.5px] font-medium uppercase tracking-wide text-ink-500">
          Claude Code
        </span>
      )}
    </div>
  );
}

function TypingDots() {
  return (
    <div className="flex h-6 items-center gap-1">
      {[0, 1, 2].map((i) => (
        <span key={i} className="h-1.5 w-1.5 animate-blink rounded-full bg-ink-400" style={{ animationDelay: `${i * 0.18}s` }} />
      ))}
    </div>
  );
}

export const AssistantMessage = memo(function AssistantMessage({
  message,
  streaming,
  isLast,
  projectFolder,
  onRegenerate,
  onOpenSettings,
  busy,
}) {
  const [copied, copy] = useCopy();
  const blocks = message.blocks || [];
  const hasVisible = blocks.some((b) => b.type === 'tool_use' || (b.text || '').trim());
  const lastBlock = blocks[blocks.length - 1];
  const text = messageText(message);

  return (
    <div className="group">
      <ProviderLabel message={message} />
      <div className="min-w-0">
        {blocks.map((b, i) => {
          if (b.type === 'thinking') {
            return <ThinkingBlock key={i} text={b.text} active={streaming && b === lastBlock} />;
          }
          if (b.type === 'tool_use') return <ToolCard key={b.toolUseId || i} block={b} projectFolder={projectFolder} />;
          if (!(b.text || '').trim()) return null;
          return <Markdown key={i} text={b.text} />;
        })}
        {!blocks.length && !streaming && message.content && <Markdown text={message.content} />}
        {streaming && !hasVisible && <TypingDots />}
        {(message.notices || []).map((n, i) => (
          <Notice key={i} notice={n} />
        ))}
        {message.error && (
          <ErrorCard
            error={message.error}
            canRetry={isLast && !busy}
            onRetry={() => onRegenerate(message.model)}
            onOpenSettings={onOpenSettings}
          />
        )}
        {message.stopped && !message.error && (
          <div className="mt-2 text-[12px] italic text-ink-500">Respuesta detenida.</div>
        )}
      </div>
      {!streaming && (
        <div className={`mt-1.5 flex items-center gap-0.5 transition-opacity ${isLast ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
          {text && (
            <ActionButton title="Copiar respuesta" onClick={() => copy(text)}>
              {copied ? <IconCheck size={14} className="text-emerald-400" /> : <IconCopy size={14} />}
            </ActionButton>
          )}
          {isLast && (
            <Dropdown
              side="top"
              trigger={({ toggle }) => (
                <button title="Regenerar" aria-label="Regenerar" onClick={toggle} disabled={busy} className="icon-btn h-7 w-auto gap-0.5 px-1.5">
                  <IconRefresh size={14} />
                  <IconChevronDown size={11} />
                </button>
              )}
            >
              {({ close }) => (
                <>
                  <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-ink-500">Regenerar con</div>
                  {['deepseek', 'claude'].map((p) => (
                    <button
                      key={p}
                      className="menu-item"
                      onClick={() => {
                        close();
                        onRegenerate(p);
                      }}
                    >
                      <ProviderDot provider={p} size={7} />
                      {p === 'claude' ? 'Claude' : 'DeepSeek'}
                      {p === message.model && <span className="ml-auto text-[11px] text-ink-500">mismo</span>}
                    </button>
                  ))}
                </>
              )}
            </Dropdown>
          )}
          <UsageInfo usage={message.usage} />
        </div>
      )}
    </div>
  );
});
