// Mensajes del chat: usuario (burbuja) y asistente (bloques + acciones).
import { memo, useEffect, useRef, useState } from 'react';
import { Markdown, useCopy } from './Markdown.jsx';
import { ThinkingBlock, ToolCard } from './Blocks.jsx';
import { Dropdown, ProviderDot } from './ui.jsx';
import { formatCost, formatTokens, prettyModel } from '../lib/models.js';
import { canContinue, messageText } from '../lib/chat.js';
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

function ErrorCard({ error, onRetry, onContinue, onOpenSettings, canRetry }) {
  const showSettings = ERROR_HINTS[error.code] || /api key|clave|autentic|401|no se encontr[oó] el ejecutable/i.test(error.message || '');
  return (
    <div className="my-2 rounded-xl border border-red-500/20 bg-red-500/[0.06] px-4 py-3">
      <div className="flex items-start gap-2.5">
        <IconAlert size={16} className="mt-0.5 flex-shrink-0 text-red-400" />
        <div className="min-w-0 flex-1">
          <div className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-red-200">{error.message}</div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {canRetry && onContinue && (
              <button className="btn-secondary px-2.5 py-1 text-[12.5px]" onClick={onContinue} title="Sigue desde el último paso completado, sin repetir lo ya hecho">
                <IconChevronDown size={13} className="-rotate-90" /> Continuar donde se quedó
              </button>
            )}
            {canRetry && (
              <button
                className={`${onContinue ? 'btn-ghost' : 'btn-secondary'} px-2.5 py-1 text-[12.5px]`}
                onClick={onRetry}
                title={onContinue ? 'Descarta lo hecho y vuelve a enviar el mensaje' : undefined}
              >
                <IconRefresh size={13} /> {onContinue ? 'Empezar de cero' : 'Reintentar'}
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
  const time = notice.at ? new Date(notice.at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : null;
  return (
    <div className={`my-1.5 flex items-start gap-2 text-[12.5px] ${warn ? 'text-amber-300/90' : 'text-ink-400'}`}>
      {warn ? <IconAlert size={13} className="mt-0.5 flex-shrink-0" /> : <IconInfo size={13} className="mt-0.5 flex-shrink-0" />}
      <span>
        {time && <span className="mr-1.5 tabular-nums text-ink-500">{time}</span>}
        {notice.text}
      </span>
    </div>
  );
}

// Consumo real de la respuesta: suma de todas las llamadas al modelo.
function UsageInfo({ usage, billing, live }) {
  if (!usage) return null;
  const subscription = billing === 'subscription';
  const cost = formatCost(usage.costUsd);
  const lines = [
    `Entrada: ${(usage.inputTokens || 0).toLocaleString('es')} tokens` +
      (usage.cacheRead ? ` (${(usage.cacheRead || 0).toLocaleString('es')} leídos de caché)` : '') +
      (usage.cacheCreation ? ` (${usage.cacheCreation.toLocaleString('es')} guardados en caché)` : ''),
    `Salida: ${(usage.outputTokens || 0).toLocaleString('es')} tokens` +
      (usage.reasoningTokens ? ` (${usage.reasoningTokens.toLocaleString('es')} de razonamiento)` : ''),
  ];
  if (usage.rounds) lines.push(`Llamadas al modelo: ${usage.rounds}`);
  if (usage.contextTokens && usage.contextWindow) {
    lines.push(`Contexto al terminar: ${formatTokens(usage.contextTokens)} de ${formatTokens(usage.contextWindow)}`);
  }
  if (typeof usage.costInputUsd === 'number' && typeof usage.costOutputUsd === 'number') {
    lines.push(`Costo de la entrada: $${usage.costInputUsd.toFixed(4)}`, `Costo de la salida: $${usage.costOutputUsd.toFixed(4)}`);
  }
  if (cost) {
    lines.push(
      `${subscription ? 'Equivalente en precios de API (incluido en tu suscripción)' : usage.costEstimated ? 'Costo total estimado' : 'Costo total'}: $${usage.costUsd.toFixed(4)}` +
        (usage.toolCostUsd ? ` (búsquedas/lecturas web: $${usage.toolCostUsd.toFixed(4)})` : '')
    );
  }
  if (usage.usagePartial) lines.push('No incluye llamadas que se cortaron a medias: el proveedor no informa su consumo.');
  if (typeof usage.sessionCostUsd === 'number') lines.push(`Total de la sesión de Claude Code: $${usage.sessionCostUsd.toFixed(4)}`);
  return (
    <span className="ml-1 cursor-default text-[11.5px] text-ink-500" title={lines.join('\n')}>
      {cost && (
        <span className="mr-1.5 rounded-md bg-white/[0.06] px-1.5 py-0.5 font-medium tabular-nums text-ink-200">
          {live ? 'Costo hasta ahora' : 'Costo'}: {subscription ? 'equiv. ' : usage.costEstimated ? '~' : ''}
          {cost}
        </span>
      )}
      {formatTokens(usage.inputTokens)} ↑ · {formatTokens(usage.outputTokens)} ↓
      {usage.rounds > 1 && ` · ${usage.rounds} pasos`}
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
  onContinue,
  onOpenSettings,
  busy,
}) {
  const [copied, copy] = useCopy();
  const blocks = message.blocks || [];
  const hasVisible = blocks.some((b) => b.type === 'tool_use' || b.type === 'notice' || (b.text || '').trim());
  const lastBlock = blocks[blocks.length - 1];
  const text = messageText(message);
  const resumable = isLast && !busy && canContinue(message);
  // Las versiones anteriores repetían este aviso al final de cada respuesta.
  const oldNotices = (message.notices || []).filter((n) => !/^Contexto casi lleno: se liberó/.test(n.text || ''));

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
          if (b.type === 'notice') return <Notice key={i} notice={b} />;
          return <Markdown key={i} text={b.text} />;
        })}
        {!blocks.length && !streaming && message.content && <Markdown text={message.content} />}
        {streaming && (!hasVisible || lastBlock?.type === 'notice') && <TypingDots />}
        {oldNotices.map((n, i) => (
          <Notice key={i} notice={n} />
        ))}
        {message.error && (
          <ErrorCard
            error={message.error}
            canRetry={isLast && !busy}
            onRetry={() => onRegenerate(message.model)}
            onContinue={resumable ? onContinue : null}
            onOpenSettings={onOpenSettings}
          />
        )}
        {message.stopped && !message.error && (
          <div className="mt-2 flex items-center gap-2 text-[12px] text-ink-500">
            <span className="italic">Respuesta detenida.</span>
            {resumable && (
              <button className="btn-secondary px-2.5 py-1 text-[12.5px]" onClick={onContinue} title="Sigue desde el último paso completado, sin repetir lo ya hecho">
                <IconChevronDown size={13} className="-rotate-90" /> Continuar donde se quedó
              </button>
            )}
          </div>
        )}
      </div>
      {streaming && message.usage && (
        <div className="mt-1.5">
          <UsageInfo usage={message.usage} billing={message.billing} live />
        </div>
      )}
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
                  <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-ink-500">Regenerar desde cero con</div>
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
          <UsageInfo usage={message.usage} billing={message.billing} />
        </div>
      )}
    </div>
  );
});
