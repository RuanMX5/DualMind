// Panel de configuración con pestañas.
import { useEffect, useState } from 'react';
import { Modal, ProviderDot, Segmented, Toggle } from './ui.jsx';
import {
  CLAUDE_API_MODELS,
  CLAUDE_CLI_MODELS,
  CLAUDE_EFFORTS,
  APPROVAL_MODES,
  DEEPSEEK_MODELS,
  DEEPSEEK_THINKING,
  claudeRoute,
} from '../lib/models.js';
import { IconAlert, IconCheck, IconFolder, IconFolderOpen, IconKey, IconRefresh, IconX } from '../lib/icons.jsx';

const TABS = [
  { id: 'general', label: 'General' },
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'claude', label: 'Claude' },
  { id: 'tools', label: 'Herramientas' },
  { id: 'about', label: 'Acerca de' },
];

function Section({ title, description, children }) {
  return (
    <section className="mb-7">
      <h3 className="font-display text-[14px] font-semibold text-ink-100">{title}</h3>
      {description && <p className="mt-1 text-[12.5px] leading-relaxed text-ink-500">{description}</p>}
      <div className="mt-3 space-y-4">{children}</div>
    </section>
  );
}

function TestResult({ result }) {
  if (!result) return null;
  if (result.pending) {
    return (
      <div className="mt-2 flex items-center gap-2 text-[12.5px] text-ink-400">
        <span className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-ink-500 border-t-transparent" /> Comprobando…
      </div>
    );
  }
  return (
    <div className={`mt-2 flex items-start gap-2 text-[12.5px] ${result.ok ? 'text-emerald-300' : 'text-red-300'}`}>
      {result.ok ? <IconCheck size={14} className="mt-0.5 flex-shrink-0" /> : <IconAlert size={14} className="mt-0.5 flex-shrink-0" />}
      <span className="break-words">{result.message}</span>
    </div>
  );
}

function SecretField({ label, value, placeholder, onSave, onTest, hint, link }) {
  const [draft, setDraft] = useState(value || '');
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState(null);
  useEffect(() => setDraft(value || ''), [value]);
  const dirty = draft.trim() !== (value || '');

  const test = async () => {
    setResult({ pending: true });
    const r = await onTest(draft.trim());
    setResult(r);
  };

  return (
    <div>
      <label className="label">{label}</label>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <IconKey size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
          <input
            type={visible ? 'text' : 'password'}
            value={draft}
            placeholder={placeholder}
            onChange={(e) => {
              setDraft(e.target.value);
              setResult(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && dirty) onSave(draft.trim());
            }}
            spellCheck={false}
            autoComplete="off"
            className="input pl-9 pr-16 font-mono"
          />
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-1.5 py-0.5 text-[11px] text-ink-500 hover:text-ink-200"
          >
            {visible ? 'Ocultar' : 'Mostrar'}
          </button>
        </div>
        {dirty ? (
          <button className="btn-primary" onClick={() => onSave(draft.trim())}>
            Guardar
          </button>
        ) : (
          <button className="btn-secondary" onClick={test} disabled={!draft.trim()}>
            Probar
          </button>
        )}
      </div>
      {(hint || link) && (
        <p className="hint">
          {hint}{' '}
          {link && (
            <button className="text-deepseek-soft hover:underline" onClick={() => window.api.openExternal(link.url)}>
              {link.label}
            </button>
          )}
        </p>
      )}
      <TestResult result={result} />
    </div>
  );
}

function ModelSelect({ value, options, onChange, customPlaceholder }) {
  const known = options.some((o) => o.id === value);
  const [custom, setCustom] = useState(!known);
  const [draft, setDraft] = useState(known ? '' : value || '');
  useEffect(() => {
    const k = options.some((o) => o.id === value);
    setCustom(!k);
    if (!k) setDraft(value || '');
  }, [value, options]);
  return (
    <div className="space-y-2">
      <select
        value={custom ? '__custom' : value}
        onChange={(e) => {
          if (e.target.value === '__custom') {
            setCustom(true);
          } else {
            setCustom(false);
            onChange(e.target.value);
          }
        }}
        className="input cursor-pointer"
      >
        {options.map((o) => (
          <option key={o.id || 'default'} value={o.id}>
            {o.label}
            {o.desc ? ` — ${o.desc}` : ''}
          </option>
        ))}
        <option value="__custom">Otro (ID personalizado)…</option>
      </select>
      {custom && (
        <input
          value={draft}
          placeholder={customPlaceholder}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => draft.trim() && draft.trim() !== value && onChange(draft.trim())}
          onKeyDown={(e) => e.key === 'Enter' && draft.trim() && onChange(draft.trim())}
          spellCheck={false}
          className="input font-mono"
        />
      )}
    </div>
  );
}

function GeneralTab({ settings, update, info }) {
  return (
    <>
      <Section title="Modelo por defecto" description="Con cuál empieza cada conversación nueva. Puedes cambiarlo en cualquier momento desde el compositor.">
        <Segmented
          options={[
            { id: 'deepseek', label: 'DeepSeek' },
            { id: 'claude', label: 'Claude' },
          ]}
          value={settings.defaultModel}
          onChange={(v) => update('defaultModel', v)}
        />
      </Section>
      <Section
        title="Carpeta de proyecto por defecto"
        description="Las conversaciones nuevas empiezan con esta carpeta: es la carpeta de trabajo (donde se ejecutan los comandos y desde la que se resuelven las rutas relativas). Los modelos pueden trabajar con archivos de todo el equipo; los permisos se configuran en Herramientas."
      >
        <div className="flex gap-2">
          <div className="input flex min-w-0 flex-1 items-center gap-2 text-ink-300">
            <IconFolder size={14} className="flex-shrink-0 text-ink-500" />
            <span className="truncate">{settings.lastProjectFolder || 'Ninguna'}</span>
          </div>
          <button
            className="btn-secondary"
            onClick={async () => {
              const folder = await window.api.pickFolder(settings.lastProjectFolder);
              if (folder) update('lastProjectFolder', folder);
            }}
          >
            Elegir…
          </button>
          {settings.lastProjectFolder && (
            <button className="btn-ghost" onClick={() => update('lastProjectFolder', '')} title="Quitar">
              <IconX size={14} />
            </button>
          )}
        </div>
      </Section>
      <Section title="Datos" description="Las conversaciones se guardan solo en este equipo, una por archivo.">
        <button className="btn-secondary" onClick={() => info?.userData && window.api.openPath(info.userData)}>
          <IconFolderOpen size={14} /> Abrir carpeta de datos
        </button>
      </Section>
    </>
  );
}

function ToggleRow({ title, desc, checked, onChange }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border border-white/[0.05] px-3 py-2.5">
      <div>
        <div className="text-[13px] text-ink-100">{title}</div>
        <div className="mt-0.5 text-[12px] leading-relaxed text-ink-500">{desc}</div>
      </div>
      <div className="pt-0.5">
        <Toggle checked={checked} onChange={onChange} label={title} />
      </div>
    </div>
  );
}

function ToolsTab({ settings, update }) {
  return (
    <>
      <Section
        title="Permisos"
        description="Cuándo deben pedir confirmación DeepSeek y Claude antes de actuar. También se cambia desde el selector junto a la caja de texto, donde además puedes permitirlo todo solo en una conversación."
      >
        <div className="space-y-1.5">
          {APPROVAL_MODES.map((p) => (
            <label
              key={p.id}
              className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors ${
                settings.approvalMode === p.id ? 'border-white/[0.14] bg-white/[0.04]' : 'border-white/[0.05] hover:bg-white/[0.02]'
              }`}
            >
              <input
                type="radio"
                name="approvalMode"
                checked={settings.approvalMode === p.id}
                onChange={() => update('approvalMode', p.id)}
                className="mt-0.5 accent-[#4D6BFE]"
              />
              <span>
                <span className={`block text-[13px] ${p.id === 'auto' ? 'text-amber-200' : 'text-ink-100'}`}>{p.label}</span>
                <span className="block text-[12px] text-ink-500">{p.desc}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="hint">Leer archivos, buscar y navegar por la web nunca pide confirmación. Los archivos borrados van a la Papelera salvo que el modelo pida un borrado definitivo.</p>
      </Section>

      <Section title="Herramientas disponibles" description="Archivos (leer, crear, editar, mover, copiar, borrar, buscar) están siempre disponibles en todo el equipo. Estas se pueden desactivar:">
        <ToggleRow
          title="Ejecutar comandos"
          desc="PowerShell: Python, npm, git, compilar, tests, lanzar programas y procesos en segundo plano (servidores, juegos)."
          checked={settings.toolCommands !== false}
          onChange={(v) => update('toolCommands', v)}
        />
        <ToggleRow
          title="Internet"
          desc="Buscar en la web y leer páginas con la API de DeepSeek (requiere su API key; 0,00075 $ por búsqueda o lectura)."
          checked={settings.toolWeb !== false}
          onChange={(v) => update('toolWeb', v)}
        />
        <ToggleRow
          title="Controlar el PC (Computer Use)"
          desc="Ver la pantalla y usar ratón y teclado. Disponible con DeepSeek Flash y Claude (modelos con visión). Ctrl+Alt+Q lo detiene en cualquier momento."
          checked={settings.toolComputer !== false}
          onChange={(v) => update('toolComputer', v)}
        />
        <ToggleRow
          title="Minimizar DualMind al controlar el PC"
          desc="Quita la ventana de DualMind de en medio mientras el modelo usa la pantalla y la vuelve a mostrar al terminar o al pedir confirmación."
          checked={settings.computerMinimize !== false}
          onChange={(v) => update('computerMinimize', v)}
        />
      </Section>

      <Section title="Sin límites" description="No hay límite de pasos por respuesta: el modelo trabaja hasta terminar o hasta que lo detengas. Cuando el contexto se llena, se libera automáticamente la parte más antigua para seguir trabajando." />
    </>
  );
}

function DeepSeekTab({ settings, update, toast }) {
  return (
    <>
      <Section title="Conexión" description="DualMind usa la API oficial de DeepSeek. La clave se guarda localmente en este equipo.">
        <SecretField
          label="API key"
          value={settings.deepseekApiKey}
          placeholder="sk-…"
          onSave={async (v) => {
            await update('deepseekApiKey', v);
            toast('API key de DeepSeek guardada.', { type: 'success' });
          }}
          onTest={async (key) => {
            const r = await window.api.testProvider('deepseek', key);
            return r.ok ? { ok: true, message: 'Conexión correcta con DeepSeek.' } : { ok: false, message: r.error || 'No se pudo conectar.' };
          }}
          hint="Consíguela en"
          link={{ label: 'platform.deepseek.com', url: 'https://platform.deepseek.com/api_keys' }}
        />
      </Section>
      <Section title="Modelo">
        <ModelSelect value={settings.deepseekModel} options={DEEPSEEK_MODELS} onChange={(v) => update('deepseekModel', v)} customPlaceholder="deepseek-…" />
        <div>
          <label className="label">Razonamiento</label>
          <Segmented options={DEEPSEEK_THINKING} value={settings.deepseekThinking} onChange={(v) => update('deepseekThinking', v)} />
          <p className="hint">Con más razonamiento responde mejor a problemas difíciles, pero tarda más y consume más tokens.</p>
        </div>
      </Section>
    </>
  );
}

function CliStatus({ status, checking, onRefresh }) {
  const cli = status?.claude?.cli;
  return (
    <div className="flex items-start gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-3">
      <span className={`mt-1 h-2 w-2 flex-shrink-0 rounded-full ${!cli ? 'bg-ink-500' : cli.ok ? 'bg-emerald-400' : 'bg-amber-400'}`} />
      <div className="min-w-0 flex-1 text-[12.5px]">
        {!cli || checking ? (
          <span className="text-ink-400">Buscando Claude Code…</span>
        ) : cli.ok ? (
          <>
            <div className="text-ink-200">Claude Code {cli.version?.replace(/\s*\(Claude Code\)/, '')}</div>
            <div className="truncate font-mono text-[11.5px] text-ink-500" title={cli.path}>
              {cli.path}
            </div>
          </>
        ) : (
          <>
            <div className="text-amber-200">{cli.found ? 'Claude Code no responde correctamente.' : 'No se encontró Claude Code en este equipo.'}</div>
            <div className="mt-0.5 break-words text-ink-500">
              {cli.found ? cli.error : 'Instálalo con: npm install -g @anthropic-ai/claude-code, y luego ejecuta "claude" una vez para iniciar sesión.'}
            </div>
          </>
        )}
      </div>
      <button className="icon-btn h-7 w-7" onClick={onRefresh} title="Volver a comprobar" disabled={checking}>
        <IconRefresh size={14} className={checking ? 'animate-spin' : ''} />
      </button>
    </div>
  );
}

function ClaudeTab({ settings, update, status, checking, refreshStatus, toast }) {
  const route = claudeRoute(settings);
  const [pathDraft, setPathDraft] = useState(settings.claudeCliPath || '');
  useEffect(() => setPathDraft(settings.claudeCliPath || ''), [settings.claudeCliPath]);

  return (
    <>
      <Section
        title="Cómo conectar con Claude"
        description="Claude Code usa tu suscripción de Claude (Pro/Max) a través del programa oficial instalado en tu equipo. La API usa una API key de la consola de Anthropic y se factura por uso."
      >
        <Segmented
          options={[
            { id: 'auto', label: 'Automático' },
            { id: 'cli', label: 'Claude Code' },
            { id: 'api', label: 'API' },
          ]}
          value={settings.claudeMode}
          onChange={(v) => update('claudeMode', v)}
        />
        <p className="hint !mt-2">
          {settings.claudeMode === 'auto' && 'Automático: usa la API si hay una API key guardada y, si no, Claude Code. '}
          Ahora mismo se usa: <span className="font-medium text-ink-300">{route === 'api' ? 'API de Anthropic' : 'Claude Code'}</span>.
        </p>
      </Section>

      {route === 'cli' || settings.claudeMode === 'auto' ? (
        <Section title="Claude Code">
          <CliStatus status={status} checking={checking} onRefresh={refreshStatus} />
          <div>
            <label className="label">Modelo</label>
            <ModelSelect value={settings.claudeCliModel} options={CLAUDE_CLI_MODELS} onChange={(v) => update('claudeCliModel', v)} customPlaceholder="claude-…" />
          </div>
          <p className="hint">Los permisos de Claude Code siguen el modo elegido en Herramientas (y el selector junto a la caja de texto).</p>
          <div>
            <label className="label">Ruta del ejecutable (opcional)</label>
            <div className="flex gap-2">
              <input
                value={pathDraft}
                onChange={(e) => setPathDraft(e.target.value)}
                placeholder="Se detecta automáticamente"
                spellCheck={false}
                className="input font-mono"
              />
              {pathDraft.trim() !== (settings.claudeCliPath || '') && (
                <button
                  className="btn-primary"
                  onClick={async () => {
                    await update('claudeCliPath', pathDraft.trim());
                    refreshStatus();
                  }}
                >
                  Guardar
                </button>
              )}
            </div>
            <p className="hint">Solo si Claude Code está instalado en un sitio poco habitual (por ejemplo, la ruta a claude.exe).</p>
          </div>
        </Section>
      ) : null}

      {route === 'api' || settings.claudeMode === 'auto' ? (
        <Section
          title="API de Anthropic"
          description="Con la API, si el modelo declina una petición, se reintenta automáticamente con otro modelo compatible (fallback del servidor)."
        >
          <SecretField
            label="API key"
            value={settings.anthropicApiKey}
            placeholder="sk-ant-…"
            onSave={async (v) => {
              await update('anthropicApiKey', v);
              toast(v ? 'API key de Anthropic guardada.' : 'API key de Anthropic eliminada.', { type: 'success' });
            }}
            onTest={async (key) => {
              const r = await window.api.testProvider('anthropic', key);
              return r.ok ? { ok: true, message: 'Conexión correcta con la API de Anthropic.' } : { ok: false, message: r.error || 'No se pudo conectar.' };
            }}
            hint="Créala en"
            link={{ label: 'platform.claude.com', url: 'https://platform.claude.com/settings/keys' }}
          />
          <div>
            <label className="label">Modelo</label>
            <ModelSelect value={settings.claudeApiModel} options={CLAUDE_API_MODELS} onChange={(v) => update('claudeApiModel', v)} customPlaceholder="claude-…" />
          </div>
          <div>
            <label className="label">Esfuerzo</label>
            <Segmented options={CLAUDE_EFFORTS} value={settings.claudeEffort} onChange={(v) => update('claudeEffort', v)} />
            <p className="hint">Más esfuerzo = respuestas más cuidadas, pero más lentas y caras. «Alto» es un buen equilibrio para programar.</p>
          </div>
        </Section>
      ) : null}
    </>
  );
}

const SHORTCUTS = [
  ['Ctrl N', 'Nueva conversación'],
  ['Ctrl B', 'Mostrar/ocultar barra lateral'],
  ['Ctrl K', 'Buscar conversaciones'],
  ['Ctrl Shift M', 'Alternar DeepSeek / Claude'],
  ['Ctrl ,', 'Configuración'],
  ['Esc', 'Detener la respuesta'],
  ['Enter / Shift Enter', 'Enviar / nueva línea'],
];

function AboutTab({ info }) {
  return (
    <>
      <Section title="DualMind">
        <div className="space-y-1 text-[13px] text-ink-300">
          <div>Versión {info?.version || '—'}</div>
          <div className="text-ink-500">Electron {info?.electron || '—'}</div>
        </div>
      </Section>
      <Section title="Atajos de teclado">
        <div className="divide-y divide-white/[0.05] rounded-xl border border-white/[0.07]">
          {SHORTCUTS.map(([k, d]) => (
            <div key={k} className="flex items-center justify-between px-3.5 py-2 text-[13px]">
              <span className="text-ink-300">{d}</span>
              <span className="kbd">{k}</span>
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}

export function SettingsPanel({ open, initialTab = 'general', onClose, settings, update, status, checking, refreshStatus, toast }) {
  const [tab, setTab] = useState(initialTab);
  const [info, setInfo] = useState(null);
  useEffect(() => {
    if (open) setTab(initialTab || 'general');
  }, [open, initialTab]);
  useEffect(() => {
    if (open && !info) window.api.appInfo().then(setInfo);
  }, [open, info]);

  if (!settings) return null;
  return (
    <Modal open={open} onClose={onClose} width="max-w-3xl" labelledBy="settings-title">
      <div className="flex h-[min(640px,calc(100vh-48px))]">
        <nav className="flex w-48 flex-shrink-0 flex-col gap-0.5 border-r border-white/[0.06] bg-black/10 p-3">
          <h2 id="settings-title" className="px-2.5 pb-3 pt-1 font-display text-[15px] font-semibold text-ink-100">
            Configuración
          </h2>
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${
                tab === t.id ? 'bg-white/[0.08] text-ink-100' : 'text-ink-400 hover:bg-white/[0.04] hover:text-ink-200'
              }`}
            >
              {t.id === 'deepseek' || t.id === 'claude' ? <ProviderDot provider={t.id} size={7} /> : <span className="w-[7px]" />}
              {t.label}
            </button>
          ))}
        </nav>
        <div className="relative min-w-0 flex-1 overflow-y-auto px-7 py-6">
          <button className="icon-btn absolute right-3 top-3" onClick={onClose} aria-label="Cerrar">
            <IconX size={16} />
          </button>
          {tab === 'general' && <GeneralTab settings={settings} update={update} info={info} />}
          {tab === 'deepseek' && <DeepSeekTab settings={settings} update={update} toast={toast} />}
          {tab === 'claude' && (
            <ClaudeTab settings={settings} update={update} status={status} checking={checking} refreshStatus={refreshStatus} toast={toast} />
          )}
          {tab === 'tools' && <ToolsTab settings={settings} update={update} />}
          {tab === 'about' && <AboutTab info={info} />}
        </div>
      </div>
    </Modal>
  );
}

