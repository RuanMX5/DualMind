// Pantalla de bienvenida de una conversación vacía.
import { LogoMark, ProviderDot } from './ui.jsx';
import { IconBook, IconBug, IconCode, IconFolder, IconLightbulb } from '../lib/icons.jsx';

const SUGGESTIONS = [
  { icon: IconCode, title: 'Revisar código', text: 'Revisa el código de este proyecto y dime qué mejorarías primero.' },
  { icon: IconBug, title: 'Depurar un error', text: 'Tengo este error y no sé por qué ocurre:\n\n' },
  { icon: IconBook, title: 'Explicar un concepto', text: 'Explícame con un ejemplo sencillo cómo funciona ' },
  { icon: IconLightbulb, title: 'Lluvia de ideas', text: 'Dame 5 ideas originales para ' },
];

function StatusChip({ provider, ok, label, onClick }) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-2 rounded-full border border-white/[0.07] bg-white/[0.02] px-3 py-1.5 text-[12.5px] text-ink-300 transition-colors hover:bg-white/[0.05]"
    >
      <ProviderDot provider={provider} size={7} />
      <span className="font-medium text-ink-200">{provider === 'claude' ? 'Claude' : 'DeepSeek'}</span>
      <span className={ok ? 'text-ink-500' : 'text-amber-300/90'}>{label}</span>
    </button>
  );
}

export function claudeStatusLabel(status) {
  const c = status?.claude;
  if (!c) return { ok: true, label: 'comprobando…' };
  if (c.route === 'api') return c.apiConfigured ? { ok: true, label: 'API lista' } : { ok: false, label: 'falta la API key' };
  if (c.cli?.ok) return { ok: true, label: 'Claude Code listo' };
  if (c.cli && !c.cli.found) return { ok: false, label: 'Claude Code no encontrado' };
  if (c.cli && !c.cli.ok) return { ok: false, label: 'Claude Code con errores' };
  return { ok: true, label: 'comprobando…' };
}

export function EmptyState({ status, projectFolder, onPickFolder, onSuggestion, onOpenSettings }) {
  const ds = status?.deepseek;
  const cl = claudeStatusLabel(status);
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-6 pb-8">
      <div className="mb-5 animate-scale-in">
        <LogoMark size={44} />
      </div>
      <h1 className="font-display text-[28px] font-semibold tracking-tight text-ink-100">¿En qué trabajamos hoy?</h1>
      <p className="mt-2 text-center text-[14px] text-ink-400">
        DeepSeek y Claude en la misma conversación. Cambia de modelo cuando quieras: ambos ven todo el historial.
      </p>

      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <StatusChip
          provider="deepseek"
          ok={!ds || ds.configured}
          label={!ds ? 'comprobando…' : ds.configured ? 'listo' : 'falta la API key'}
          onClick={() => onOpenSettings('deepseek')}
        />
        <StatusChip provider="claude" ok={cl.ok} label={cl.label} onClick={() => onOpenSettings('claude')} />
      </div>

      <div className="mt-8 grid w-full grid-cols-2 gap-2.5">
        {SUGGESTIONS.map((s) => (
          <button
            key={s.title}
            onClick={() => onSuggestion(s.text)}
            className="group flex items-start gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5 text-left transition-colors hover:border-white/[0.1] hover:bg-white/[0.04]"
          >
            <s.icon size={17} className="mt-0.5 flex-shrink-0 text-ink-500 transition-colors group-hover:text-ink-300" />
            <div className="min-w-0">
              <div className="text-[13.5px] font-medium text-ink-200">{s.title}</div>
              <div className="mt-0.5 truncate text-[12.5px] text-ink-500">{s.text.trim()}</div>
            </div>
          </button>
        ))}
      </div>

      {!projectFolder && (
        <button
          onClick={onPickFolder}
          className="mt-5 flex items-center gap-2 text-[12.5px] text-ink-500 transition-colors hover:text-ink-300"
        >
          <IconFolder size={14} />
          Elige la carpeta de tu proyecto para que trabajen en ella (también pueden usar cualquier ruta del PC)
        </button>
      )}
    </div>
  );
}
