// Compositor: texto, imágenes, proveedor, modelo y enviar/detener.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Dropdown, ProviderDot, Segmented } from './ui.jsx';
import {
  CLAUDE_API_MODELS,
  CLAUDE_CLI_MODELS,
  CLAUDE_EFFORTS,
  APPROVAL_MODES,
  DEEPSEEK_MODELS,
  DEEPSEEK_THINKING,
  claudeRoute,
  formatTokens,
  prettyModel,
} from '../lib/models.js';
import { MAX_ATTACHMENTS, prepareImage } from '../lib/images.js';
import { IconArrowUp, IconCheck, IconChevronDown, IconHand, IconPaperclip, IconPencil, IconSettings, IconShield, IconStop, IconX, IconZap } from '../lib/icons.jsx';

function modelChipLabel(provider, settings) {
  if (provider === 'deepseek') return prettyModel(settings.deepseekModel).replace(/^DeepSeek /, '') || 'DeepSeek';
  if (claudeRoute(settings) === 'api') return prettyModel(settings.claudeApiModel);
  const m = CLAUDE_CLI_MODELS.find((x) => x.id === settings.claudeCliModel);
  return m && m.id ? `Claude Code · ${m.label}` : settings.claudeCliModel ? `Claude Code · ${settings.claudeCliModel}` : 'Claude Code';
}

function SectionTitle({ children }) {
  return <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-ink-500">{children}</div>;
}

function ModelItem({ label, desc, selected, onClick }) {
  return (
    <button className="menu-item items-start" onClick={onClick}>
      <span className="mt-0.5 w-4 flex-shrink-0">{selected && <IconCheck size={14} className="text-ink-100" />}</span>
      <span className="min-w-0">
        <span className="block text-[13px] text-ink-100">{label}</span>
        {desc && <span className="block text-[11.5px] text-ink-500">{desc}</span>}
      </span>
    </button>
  );
}

function ModelMenu({ provider, settings, onSetting, onOpenSettings, close }) {
  const pick = (key, value) => {
    onSetting(key, value);
    close();
  };
  if (provider === 'deepseek') {
    const custom = !DEEPSEEK_MODELS.some((m) => m.id === settings.deepseekModel);
    return (
      <>
        <SectionTitle>Modelo de DeepSeek</SectionTitle>
        {DEEPSEEK_MODELS.map((m) => (
          <ModelItem key={m.id} {...m} selected={settings.deepseekModel === m.id} onClick={() => pick('deepseekModel', m.id)} />
        ))}
        {custom && <ModelItem label={settings.deepseekModel} desc="Modelo personalizado" selected onClick={close} />}
        <SectionTitle>Razonamiento</SectionTitle>
        <div className="px-2 pb-2">
          <Segmented size="sm" options={DEEPSEEK_THINKING} value={settings.deepseekThinking} onChange={(v) => onSetting('deepseekThinking', v)} />
        </div>
        <Footer onOpenSettings={onOpenSettings} close={close} section="deepseek" />
      </>
    );
  }
  if (claudeRoute(settings) === 'api') {
    const custom = !CLAUDE_API_MODELS.some((m) => m.id === settings.claudeApiModel);
    return (
      <>
        <SectionTitle>Modelo de Claude (API)</SectionTitle>
        {CLAUDE_API_MODELS.map((m) => (
          <ModelItem key={m.id} {...m} selected={settings.claudeApiModel === m.id} onClick={() => pick('claudeApiModel', m.id)} />
        ))}
        {custom && <ModelItem label={settings.claudeApiModel} desc="Modelo personalizado" selected onClick={close} />}
        <SectionTitle>Esfuerzo</SectionTitle>
        <div className="px-2 pb-2">
          <Segmented size="sm" options={CLAUDE_EFFORTS} value={settings.claudeEffort} onChange={(v) => onSetting('claudeEffort', v)} />
        </div>
        <Footer onOpenSettings={onOpenSettings} close={close} section="claude" />
      </>
    );
  }
  return (
    <>
      <SectionTitle>Modelo en Claude Code</SectionTitle>
      {CLAUDE_CLI_MODELS.map((m) => (
        <ModelItem key={m.id || 'default'} {...m} selected={settings.claudeCliModel === m.id} onClick={() => pick('claudeCliModel', m.id)} />
      ))}
      <Footer onOpenSettings={onOpenSettings} close={close} section="claude" />
    </>
  );
}

function Footer({ onOpenSettings, close, section }) {
  return (
    <div className="mt-1 border-t border-white/[0.06] pt-1">
      <button
        className="menu-item text-ink-400"
        onClick={() => {
          close();
          onOpenSettings(section);
        }}
      >
        <IconSettings size={14} /> Más ajustes…
      </button>
    </div>
  );
}

// Selector de permisos junto a la caja de texto: modo global y "permitir
// siempre en este chat".
function PermissionChip({ mode, allowAll, onMode, onAllowAll }) {
  const current = APPROVAL_MODES.find((m) => m.id === mode) || APPROVAL_MODES[0];
  const free = allowAll || mode === 'auto';
  const Icon = allowAll ? IconHand : mode === 'auto' ? IconZap : mode === 'acceptEdits' ? IconPencil : IconShield;
  return (
    <Dropdown
      side="top"
      className="w-[330px]"
      trigger={({ toggle, open }) => (
        <button
          onClick={toggle}
          className={`flex h-8 max-w-[190px] items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] transition-colors ${
            open ? 'bg-white/[0.08] text-ink-100' : free ? 'text-amber-300/90 hover:bg-amber-400/[0.08]' : 'text-ink-400 hover:bg-white/[0.05] hover:text-ink-200'
          }`}
          title="Permisos: cuándo pedir confirmación"
        >
          <Icon size={14} className="flex-shrink-0" />
          <span className="truncate">{allowAll ? 'Permitido en este chat' : current.short}</span>
          <IconChevronDown size={13} className="flex-shrink-0" />
        </button>
      )}
    >
      {({ close }) => (
        <>
          <SectionTitle>Permisos (todas las conversaciones)</SectionTitle>
          {APPROVAL_MODES.map((m) => (
            <ModelItem
              key={m.id}
              label={m.label}
              desc={m.desc}
              selected={mode === m.id}
              onClick={() => {
                onMode(m.id);
                close();
              }}
            />
          ))}
          <div className="mt-1 border-t border-white/[0.06] pt-1">
            <ModelItem
              label="Permitir siempre en este chat"
              desc={allowAll ? 'Activo: no se pide confirmación en esta conversación. Pulsa para volver a preguntar.' : 'No pedir confirmación en esta conversación, sea cual sea el modo.'}
              selected={allowAll}
              onClick={() => {
                onAllowAll(!allowAll);
                close();
              }}
            />
          </div>
        </>
      )}
    </Dropdown>
  );
}

function ContextRing({ usage }) {
  if (!usage?.contextTokens || !usage?.contextWindow) return null;
  const pct = Math.min(1, usage.contextTokens / usage.contextWindow);
  const r = 7;
  const c = 2 * Math.PI * r;
  const color = pct > 0.85 ? '#f87171' : pct > 0.6 ? '#fbbf24' : '#8c8c99';
  return (
    <div
      className="flex h-8 items-center gap-1.5 px-1.5 text-[11.5px] text-ink-500"
      title={`Contexto usado: ${formatTokens(usage.contextTokens)} de ${formatTokens(usage.contextWindow)} tokens (${Math.round(pct * 100)}%)`}
    >
      <svg width="18" height="18" viewBox="0 0 18 18" className="-rotate-90">
        <circle cx="9" cy="9" r={r} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="2" />
        <circle cx="9" cy="9" r={r} fill="none" stroke={color} strokeWidth="2" strokeDasharray={`${pct * c} ${c}`} strokeLinecap="round" />
      </svg>
      {pct >= 0.01 ? `${Math.round(pct * 100)}%` : formatTokens(usage.contextTokens)}
    </div>
  );
}

export const InputBar = forwardRef(function InputBar(
  { provider, onProviderChange, settings, onSetting, streaming, disabled, onSend, onStop, usage, onOpenSettings, onError, allowAll, onAllowAllChange },
  ref
) {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [dragging, setDragging] = useState(false);
  const textareaRef = useRef(null);
  const fileRef = useRef(null);
  const composing = useRef(false);

  useImperativeHandle(ref, () => ({
    focus: () => textareaRef.current?.focus(),
    setText: (t) => {
      setText(t);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(t.length, t.length);
      });
    },
    addFiles,
  }));

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4)) + 'px';
  }, [text]);

  async function addFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type?.startsWith('image/'));
    if (files.length === 0) return;
    const room = MAX_ATTACHMENTS - attachments.length;
    if (room <= 0) {
      onError?.(`Máximo ${MAX_ATTACHMENTS} imágenes por mensaje.`);
      return;
    }
    const prepared = [];
    for (const f of files.slice(0, room)) {
      try {
        prepared.push(await prepareImage(f));
      } catch (err) {
        onError?.(err.message);
      }
    }
    if (files.length > room) onError?.(`Máximo ${MAX_ATTACHMENTS} imágenes por mensaje.`);
    setAttachments((prev) => [...prev, ...prepared].slice(0, MAX_ATTACHMENTS));
  }

  const canSend = !streaming && !disabled && (text.trim() || attachments.length > 0);

  const submit = async () => {
    if (!canSend) return;
    const ok = await onSend({ text, attachments });
    if (ok !== false) {
      setText('');
      setAttachments([]);
    }
  };

  const isClaude = provider === 'claude';
  const accent = isClaude ? 'focus-within:border-claude/40' : 'focus-within:border-deepseek/40';

  return (
    <div className="mx-auto w-full max-w-3xl px-6 pb-4">
      <div
        className={`relative rounded-[22px] border border-white/[0.08] bg-ink-850 shadow-composer transition-colors ${accent} ${
          dragging ? 'border-dashed border-white/30' : ''
        }`}
        onDragOver={(e) => {
          if (Array.from(e.dataTransfer.types).includes('Files')) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          addFiles(e.dataTransfer.files);
        }}
      >
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-4 pt-3.5">
            {attachments.map((a) => (
              <div key={a.id} className="group/att relative">
                <img src={a.dataUrl} alt={a.name} title={a.name} className="h-16 w-16 rounded-lg border border-white/[0.08] object-cover" />
                <button
                  onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-white/10 bg-ink-700 text-ink-200 opacity-0 transition-opacity hover:bg-ink-600 group-hover/att:opacity-100"
                  aria-label="Quitar imagen"
                >
                  <IconX size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={textareaRef}
          value={text}
          rows={1}
          disabled={disabled}
          placeholder={isClaude ? 'Escribe a Claude…' : 'Escribe a DeepSeek…'}
          onChange={(e) => setText(e.target.value)}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={() => (composing.current = false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !composing.current) {
              e.preventDefault();
              submit();
            }
          }}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData?.files || []);
            if (files.some((f) => f.type.startsWith('image/'))) {
              e.preventDefault();
              addFiles(files);
            }
          }}
          className="block max-h-[40vh] w-full resize-none bg-transparent px-5 pb-2 pt-4 text-[15px] leading-relaxed text-ink-100 placeholder-ink-500 outline-none"
        />
        <div className="flex items-center gap-1 px-2.5 pb-2.5">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button className="icon-btn" title="Adjuntar imágenes" aria-label="Adjuntar imágenes" onClick={() => fileRef.current?.click()}>
            <IconPaperclip size={17} />
          </button>

          <div className="ml-1 flex items-center rounded-full border border-white/[0.07] bg-black/20 p-0.5">
            {['deepseek', 'claude'].map((p) => (
              <button
                key={p}
                onClick={() => onProviderChange(p)}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors ${
                  provider === p ? 'bg-white/[0.1] text-ink-100' : 'text-ink-400 hover:text-ink-200'
                }`}
                title={`Responder con ${p === 'claude' ? 'Claude' : 'DeepSeek'} (Ctrl+Shift+M para alternar)`}
              >
                <ProviderDot provider={p} size={6} />
                {p === 'claude' ? 'Claude' : 'DeepSeek'}
              </button>
            ))}
          </div>

          <Dropdown
            side="top"
            className="w-[300px]"
            trigger={({ toggle, open }) => (
              <button
                onClick={toggle}
                className={`flex h-8 max-w-[220px] items-center gap-1 rounded-lg px-2.5 text-[12.5px] transition-colors ${
                  open ? 'bg-white/[0.08] text-ink-100' : 'text-ink-400 hover:bg-white/[0.05] hover:text-ink-200'
                }`}
              >
                <span className="truncate">{modelChipLabel(provider, settings)}</span>
                <IconChevronDown size={13} className="flex-shrink-0" />
              </button>
            )}
          >
            {({ close }) => (
              <ModelMenu provider={provider} settings={settings} onSetting={onSetting} onOpenSettings={onOpenSettings} close={close} />
            )}
          </Dropdown>

          <PermissionChip
            mode={settings.approvalMode}
            allowAll={!!allowAll}
            onMode={(v) => onSetting('approvalMode', v)}
            onAllowAll={(v) => onAllowAllChange?.(v)}
          />

          <div className="ml-auto flex items-center gap-1">
            <ContextRing usage={usage} />
            {streaming ? (
              <button
                onClick={onStop}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-ink-100 text-ink-950 transition-colors hover:bg-white"
                title="Detener (Esc)"
                aria-label="Detener"
              >
                <IconStop size={14} />
              </button>
            ) : (
              <button
                onClick={submit}
                disabled={!canSend}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-ink-100 text-ink-950 transition-all hover:bg-white disabled:bg-white/[0.08] disabled:text-ink-500"
                title="Enviar (Enter)"
                aria-label="Enviar"
              >
                <IconArrowUp size={16} strokeWidth={2.25} />
              </button>
            )}
          </div>
        </div>
        {dragging && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-[22px] bg-ink-850/90 text-[13px] text-ink-300">
            Suelta las imágenes para adjuntarlas
          </div>
        )}
      </div>
      <div className="mt-2 text-center text-[11px] text-ink-600">
        {allowAll || settings.approvalMode === 'auto'
          ? 'Sin confirmaciones: los modelos actúan directamente en tu PC. Detén con Esc o Ctrl+Alt+Q.'
          : 'Los modelos pueden equivocarse. Revisa los cambios antes de aprobarlos.'}
      </div>
    </div>
  );
});
