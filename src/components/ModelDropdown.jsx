// Dropdown del modelo concreto (estilo Claude.ai). Va al lado del toggle
// DeepSeek/Claude dentro del input. Cambia el setting correspondiente.
//   - provider 'deepseek' → muestra opciones de DeepSeek y persiste en `deepseekModel`.
//   - provider 'claude' en modo API → opciones de Claude y persiste en `claudeApiModel`.
//   - provider 'claude' en modo CLI → muestra el modelId detectado, read-only.
import { useEffect, useRef, useState } from 'react';

const DEEPSEEK_OPTIONS = [
  { value: 'deepseek-v4-flash', label: 'deepseek-v4-flash', desc: 'Rápido y barato · 1M ctx' },
  { value: 'deepseek-v4-pro', label: 'deepseek-v4-pro', desc: 'Más capaz · 1M ctx · 75% off' },
  { value: 'deepseek-chat', label: 'deepseek-chat', desc: 'Alias (deprecado) → v4-flash sin thinking' },
  { value: 'deepseek-reasoner', label: 'deepseek-reasoner', desc: 'Alias (deprecado) → v4-flash con thinking' },
];

const CLAUDE_OPTIONS = [
  { value: 'claude-opus-4-7', label: 'Opus 4.7', desc: 'Más capaz' },
  { value: 'claude-opus-4-7[1m]', label: 'Opus 4.7 [1M]', desc: '1M de contexto' },
  { value: 'claude-sonnet-4-6', label: 'Sonnet 4.6', desc: 'Balance (default)' },
  { value: 'claude-sonnet-4-6[1m]', label: 'Sonnet 4.6 [1M]', desc: '1M de contexto' },
  { value: 'claude-haiku-4-5', label: 'Haiku 4.5', desc: 'Rápido y barato' },
];

// Convierte un modelId completo (ej "claude-opus-4-7-20251101[1m]") a label corto.
function simplifyClaudeId(id) {
  if (!id) return '';
  const m = /claude-(opus|sonnet|haiku)-(\d+(?:-\d+)?)/i.exec(id);
  if (!m) return id;
  const fam = m[1].charAt(0).toUpperCase() + m[1].slice(1);
  const ver = m[2].replace('-', '.');
  const onem = /\[1m\]/i.test(id) ? ' [1M]' : '';
  return `${fam} ${ver}${onem}`;
}

export default function ModelDropdown({
  provider,
  settings,
  updateSetting,
  lastClaudeModelId,
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  // Determinamos contexto según provider y modo Claude.
  let options = null;
  let currentValue = '';
  let settingKey = null;
  let readOnly = false;
  let label = '';

  if (provider === 'deepseek') {
    options = DEEPSEEK_OPTIONS;
    currentValue = settings?.deepseekModel || 'deepseek-chat';
    settingKey = 'deepseekModel';
    label = options.find((o) => o.value === currentValue)?.label || currentValue;
  } else {
    const claudeMode = settings?.claudeMode || 'auto';
    const hasKey = !!(settings?.anthropicApiKey || '').trim();
    const route =
      claudeMode === 'api'
        ? 'api'
        : claudeMode === 'cli'
        ? 'cli'
        : hasKey
        ? 'api'
        : 'cli';
    if (route === 'cli') {
      readOnly = true;
      label = lastClaudeModelId
        ? simplifyClaudeId(lastClaudeModelId)
        : 'CLI (auto)';
    } else {
      options = CLAUDE_OPTIONS;
      currentValue = settings?.claudeApiModel || 'claude-sonnet-4-6';
      settingKey = 'claudeApiModel';
      label = options.find((o) => o.value === currentValue)?.label || currentValue;
    }
  }

  if (readOnly) {
    return (
      <span
        className="text-xs text-stone-500 px-2 py-1"
        title={
          lastClaudeModelId
            ? `Modelo: ${lastClaudeModelId}\nConfigurado por Claude Code (modo CLI)`
            : 'Claude Code elige el modelo según tu configuración del CLI'
        }
      >
        {label}
      </span>
    );
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1 text-xs text-stone-400 hover:text-stone-200 hover:bg-stone-800 px-2 py-1 rounded-md transition-colors"
        title="Cambiar modelo"
      >
        {label}
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`transition-transform ${open ? 'rotate-180' : ''}`}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {open && (
        <div className="absolute bottom-full mb-1 right-0 bg-stone-900 border border-stone-700/70 rounded-lg shadow-2xl py-1 min-w-[220px] z-20">
          {options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                updateSetting?.(settingKey, opt.value);
                setOpen(false);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-stone-800 transition-colors flex items-start justify-between gap-3"
            >
              <span>
                <span
                  className={`block text-xs font-medium ${
                    opt.value === currentValue ? 'text-orange-400' : 'text-stone-200'
                  }`}
                >
                  {opt.label}
                </span>
                {opt.desc && (
                  <span className="block text-[10px] text-stone-500">{opt.desc}</span>
                )}
              </span>
              {opt.value === currentValue && (
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="text-orange-400 mt-0.5 flex-shrink-0"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
