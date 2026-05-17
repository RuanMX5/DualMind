// Panel de configuración. Maneja: API key DeepSeek, API key Anthropic
// (opcional), modo de Claude (auto/cli/api) y modelo concreto en modo API.
import { useState } from 'react';

// Modelos comunes de Anthropic. La opción "" usa el default del backend.
// "custom" abre un input para escribir un ID arbitrario (modelos nuevos).
const CLAUDE_MODEL_OPTIONS = [
  { value: '', label: 'Default (Sonnet 4.6)' },
  { value: 'claude-opus-4-7', label: 'Opus 4.7 — más capaz' },
  { value: 'claude-opus-4-7[1m]', label: 'Opus 4.7 [1M ctx]' },
  { value: 'claude-sonnet-4-6', label: 'Sonnet 4.6 — balance' },
  { value: 'claude-sonnet-4-6[1m]', label: 'Sonnet 4.6 [1M ctx]' },
  { value: 'claude-haiku-4-5', label: 'Haiku 4.5 — rápido y barato' },
];

// Modelos comunes de DeepSeek. La opción "" usa el default ('deepseek-chat').
const DEEPSEEK_MODEL_OPTIONS = [
  { value: '', label: 'Default (deepseek-v4-flash)' },
  { value: 'deepseek-v4-flash', label: 'deepseek-v4-flash — rápido y barato (1M)' },
  { value: 'deepseek-v4-pro', label: 'deepseek-v4-pro — más capaz (1M, 75% off)' },
  { value: 'deepseek-chat', label: 'deepseek-chat — alias deprecado → v4-flash' },
  { value: 'deepseek-reasoner', label: 'deepseek-reasoner — alias deprecado → v4-flash' },
];

function SecretField({ label, value, onChange, placeholder, hint }) {
  const [show, setShow] = useState(false);
  return (
    <label className="block">
      <span className="text-sm text-stone-300">{label}</span>
      <div className="mt-1 flex gap-2">
        <input
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="flex-1 bg-stone-800 text-stone-100 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500/60 border border-stone-700/60"
        />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          className="text-xs text-stone-400 hover:text-stone-200 px-2"
        >
          {show ? 'Ocultar' : 'Ver'}
        </button>
      </div>
      {hint && <p className="text-xs text-stone-500 mt-1">{hint}</p>}
    </label>
  );
}

export default function SettingsPanel({ settings, updateSetting, onClose }) {
  const [deepseekKey, setDeepseekKey] = useState(settings?.deepseekApiKey || '');
  const [anthropicKey, setAnthropicKey] = useState(settings?.anthropicApiKey || '');
  const [claudeMode, setClaudeMode] = useState(settings?.claudeMode || 'auto');
  const initialModel = settings?.claudeApiModel || '';
  const isKnown = CLAUDE_MODEL_OPTIONS.some((o) => o.value === initialModel);
  const [claudeApiModel, setClaudeApiModel] = useState(initialModel);
  const [modelChoice, setModelChoice] = useState(isKnown ? initialModel : 'custom');

  const initialDeepseekModel = settings?.deepseekModel || '';
  const isDsKnown = DEEPSEEK_MODEL_OPTIONS.some((o) => o.value === initialDeepseekModel);
  const [deepseekModel, setDeepseekModel] = useState(initialDeepseekModel);
  const [dsModelChoice, setDsModelChoice] = useState(isDsKnown ? initialDeepseekModel : 'custom');

  const submit = async (e) => {
    e.preventDefault();
    await Promise.all([
      updateSetting('deepseekApiKey', deepseekKey.trim()),
      updateSetting('deepseekModel', deepseekModel.trim()),
      updateSetting('anthropicApiKey', anthropicKey.trim()),
      updateSetting('claudeMode', claudeMode),
      updateSetting('claudeApiModel', claudeApiModel.trim()),
    ]);
    onClose?.();
  };

  // Resumen visual de qué se va a usar para Claude con la config actual.
  let routeHint;
  if (claudeMode === 'cli') {
    routeHint = 'Forzado a CLI: usa tu Claude Code instalado (suscripción Max).';
  } else if (claudeMode === 'api') {
    routeHint = anthropicKey.trim()
      ? 'Forzado a API: usa la key de Anthropic con el modelo elegido.'
      : 'Forzado a API pero falta la key — los chats con Claude fallarán.';
  } else {
    routeHint = anthropicKey.trim()
      ? 'Auto: vas a usar API (porque hay key configurada).'
      : 'Auto: vas a usar CLI (no hay key de Anthropic configurada).';
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-stone-900 border border-stone-800 rounded-xl p-6 w-full max-w-lg shadow-xl max-h-[90vh] overflow-y-auto">
        <h3 className="text-lg font-semibold mb-1">Configuración</h3>
        <p className="text-xs text-stone-500 mb-5">
          Todo se guarda localmente con electron-store. Las keys nunca viajan a ningún
          servidor que no sea el del proveedor correspondiente.
        </p>

        <form onSubmit={submit} className="space-y-5">
          {/* DeepSeek */}
          <section className="space-y-3">
            <h4 className="text-xs uppercase tracking-wider text-stone-500">
              DeepSeek
            </h4>
            <SecretField
              label="API key"
              value={deepseekKey}
              onChange={setDeepseekKey}
              placeholder="sk-..."
              hint="Necesaria para chatear con DeepSeek."
            />
            <label className="block">
              <span className="text-sm text-stone-300">Modelo</span>
              <select
                value={dsModelChoice}
                onChange={(e) => {
                  const v = e.target.value;
                  setDsModelChoice(v);
                  if (v !== 'custom') setDeepseekModel(v);
                }}
                className="mt-1 w-full bg-stone-800 text-stone-100 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500/60 border border-stone-700/60"
              >
                {DEEPSEEK_MODEL_OPTIONS.map((opt) => (
                  <option key={opt.value || 'default'} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
                <option value="custom">Otro… (escribir ID)</option>
              </select>
              {dsModelChoice === 'custom' && (
                <input
                  type="text"
                  value={deepseekModel}
                  onChange={(e) => setDeepseekModel(e.target.value)}
                  placeholder="deepseek-..."
                  className="mt-2 w-full bg-stone-800 text-stone-100 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500/60 border border-stone-700/60 font-mono text-sm"
                />
              )}
            </label>
          </section>

          {/* Claude */}
          <section className="space-y-3">
            <h4 className="text-xs uppercase tracking-wider text-stone-500">Claude</h4>

            <SecretField
              label="API key Anthropic (opcional)"
              value={anthropicKey}
              onChange={setAnthropicKey}
              placeholder="sk-ant-..."
              hint="Solo necesaria si vas a usar el modo API (para cuando se acabe tu Max o si no tienes Claude Code instalado)."
            />

            <label className="block">
              <span className="text-sm text-stone-300">Modo</span>
              <select
                value={claudeMode}
                onChange={(e) => setClaudeMode(e.target.value)}
                className="mt-1 w-full bg-stone-800 text-stone-100 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500/60 border border-stone-700/60"
              >
                <option value="auto">Auto — API si hay key, CLI si no</option>
                <option value="cli">Forzar CLI (Claude Code)</option>
                <option value="api">Forzar API (Anthropic)</option>
              </select>
              <p className="text-xs text-stone-500 mt-1">{routeHint}</p>
            </label>

            <label className="block">
              <span className="text-sm text-stone-300">Modelo (modo API)</span>
              <select
                value={modelChoice}
                onChange={(e) => {
                  const v = e.target.value;
                  setModelChoice(v);
                  // Si elige una opción conocida, sincronizamos el valor real.
                  // Si elige "custom", mantenemos el último valor (o vacío).
                  if (v !== 'custom') setClaudeApiModel(v);
                }}
                className="mt-1 w-full bg-stone-800 text-stone-100 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500/60 border border-stone-700/60"
              >
                {CLAUDE_MODEL_OPTIONS.map((opt) => (
                  <option key={opt.value || 'default'} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
                <option value="custom">Otro… (escribir ID)</option>
              </select>
              {modelChoice === 'custom' && (
                <input
                  type="text"
                  value={claudeApiModel}
                  onChange={(e) => setClaudeApiModel(e.target.value)}
                  placeholder="claude-...-YYYYMMDD"
                  className="mt-2 w-full bg-stone-800 text-stone-100 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500/60 border border-stone-700/60 font-mono text-sm"
                />
              )}
              <p className="text-xs text-stone-500 mt-1">
                Las variantes <code className="text-stone-300">[1m]</code> dan 1M de
                contexto. Si no estás seguro, dejá el default.
              </p>
            </label>
          </section>

          <div className="flex justify-end gap-2 pt-2">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-stone-300 hover:text-white"
              >
                Cancelar
              </button>
            )}
            <button
              type="submit"
              className="bg-orange-600 hover:bg-orange-500 text-white px-4 py-2 rounded-lg font-medium"
            >
              Guardar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
