// Confirmación de acciones con efectos (archivos, comandos, control del PC).
// Muestra exactamente qué va a pasar. Tres respuestas: Denegar, Permitir
// siempre en este chat y Aprobar.
import { useEffect } from 'react';
import { Modal, ProviderDot } from './ui.jsx';
import { ContentView, DiffStats, DiffView, useDiff } from './DiffView.jsx';
import {
  IconAlert,
  IconCopyFile,
  IconFilePlus,
  IconMonitor,
  IconMove,
  IconPencil,
  IconShield,
  IconTerminal,
  IconTrash,
  IconWrench,
} from '../lib/icons.jsx';

function iconFor(req) {
  const p = req.preview || {};
  if (p.type === 'delete') return IconTrash;
  if (p.type === 'command') return IconTerminal;
  if (p.type === 'content') return IconFilePlus;
  if (p.type === 'diff') return IconPencil;
  if (p.type === 'computer') return IconMonitor;
  if (p.type === 'transfer') return p.op === 'copy' ? IconCopyFile : IconMove;
  return IconWrench;
}

function lineCount(text) {
  const n = (text || '').replace(/\r?\n$/, '').split('\n').length;
  return `${n} ${n === 1 ? 'línea' : 'líneas'}`;
}

function DiffPreview({ before, after }) {
  const { stats } = useDiff(before, after);
  return (
    <>
      <div className="flex items-center justify-between border-b border-white/[0.05] px-4 py-1.5 text-[11.5px] text-ink-500">
        <span>Cambios propuestos</span>
        <DiffStats {...stats} />
      </div>
      <DiffView before={before} after={after} maxHeight="max-h-[46vh]" />
    </>
  );
}

function Marker({ point, end }) {
  if (!point) return null;
  return (
    <span
      className={`pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 ${
        end ? 'border-sky-300 bg-sky-400/30' : 'border-red-300 bg-red-500/35'
      } shadow-[0_0_0_4px_rgba(0,0,0,0.35)]`}
      style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
    />
  );
}

function ComputerPreview({ p }) {
  return (
    <div className="space-y-3 px-4 py-3">
      <div className="text-[13px] text-ink-200">{p.description}</div>
      {p.text !== undefined && p.text !== null && p.action === 'type' && (
        <pre className="max-h-[22vh] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-white/[0.06] bg-black/40 px-3 py-2 font-mono text-[12.5px] text-ink-100">
          {p.text}
        </pre>
      )}
      {p.keys && (
        <div className="flex flex-wrap gap-1">
          {p.keys.split('+').map((k, i) => (
            <span key={i} className="kbd text-[12px]">
              {k.trim()}
            </span>
          ))}
        </div>
      )}
      {p.image && (
        <div className="relative overflow-hidden rounded-lg border border-white/[0.08]">
          <img src={p.image} alt="Pantalla actual" className="block w-full" draggable={false} />
          <Marker point={p.marker} />
          <Marker point={p.markerEnd} end />
        </div>
      )}
    </div>
  );
}

function Preview({ req }) {
  const p = req.preview || {};
  switch (p.type) {
    case 'diff':
      return <DiffPreview before={p.before || ''} after={p.after || ''} />;
    case 'content':
      return (
        <>
          <div className="border-b border-white/[0.05] px-4 py-1.5 text-[11.5px] text-ink-500">
            Contenido del archivo nuevo · {lineCount(p.text)}
          </div>
          <ContentView text={p.text} maxHeight="max-h-[46vh]" />
        </>
      );
    case 'delete':
      return (
        <div className="flex items-center gap-3 px-4 py-4 text-[13px] text-ink-300">
          <IconTrash size={18} className="flex-shrink-0 text-red-400" />
          <span>
            Se eliminará {p.isDirectory ? 'la carpeta' : 'el archivo'} <span className="font-mono text-ink-100">{req.path}</span>
            {p.size ? ` (${p.size})` : ''}
            {p.isDirectory && p.entries ? ` con ${p.entries} elemento(s) dentro` : ''}.{' '}
            {p.permanent ? <b className="text-red-300">Se borrará definitivamente.</b> : 'Irá a la Papelera de reciclaje (se puede recuperar).'}
          </span>
        </div>
      );
    case 'transfer':
      return (
        <div className="space-y-1.5 px-4 py-4 font-mono text-[12.5px]">
          <div className="text-ink-400">
            <span className="mr-2 inline-block w-12 font-sans text-[11.5px] text-ink-500">Origen</span>
            <span className="break-all text-ink-200">{p.from}</span>
          </div>
          <div className="text-ink-400">
            <span className="mr-2 inline-block w-12 font-sans text-[11.5px] text-ink-500">Destino</span>
            <span className="break-all text-ink-100">{p.to}</span>
          </div>
          {p.overwrite && <div className="pt-1 font-sans text-[12.5px] text-amber-300">El destino ya existe y se reemplazará.</div>}
        </div>
      );
    case 'command':
      return (
        <div>
          {p.description && <div className="px-4 pt-3 text-[13px] text-ink-300">{p.description}</div>}
          <pre className="m-3 mb-2 max-h-[40vh] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-white/[0.06] bg-black/40 px-3.5 py-3 font-mono text-[12.5px] text-ink-100">
            <span className="select-none text-ink-500">{/powershell/i.test(p.shell || '') ? 'PS> ' : '$ '}</span>
            {p.command}
          </pre>
          <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 pb-3 text-[11.5px] text-ink-500">
            {p.cwd && (
              <span>
                Carpeta: <span className="font-mono text-ink-400">{p.cwd}</span>
              </span>
            )}
            {p.shell && <span>{p.shell}</span>}
            {p.background && <span className="text-sky-300">Se queda ejecutándose en segundo plano</span>}
          </div>
        </div>
      );
    case 'computer':
      return <ComputerPreview p={p} />;
    default:
      return (
        <pre className="max-h-[46vh] overflow-auto whitespace-pre-wrap break-all bg-[#0a0a0c] px-4 py-3 font-mono text-[12px] text-ink-300">
          {JSON.stringify(p.data ?? req.input ?? {}, null, 2)}
        </pre>
      );
  }
}

function dangerText(req) {
  const t = req.preview?.type;
  if (t === 'command') return 'Este comando puede borrar datos o tener efectos difíciles de deshacer.';
  if (t === 'delete') return req.preview?.permanent ? 'Borrado definitivo: no pasará por la Papelera.' : 'Se eliminará una carpeta con contenido.';
  if (t === 'transfer') return 'Se reemplazará un archivo o carpeta existente.';
  if (t === 'computer') return 'DualMind escribirá o pulsará teclas en la ventana que esté activa.';
  return 'Revisa esta acción antes de aprobarla.';
}

export function ApprovalModal({ queue, onResolve }) {
  const req = queue[0];

  useEffect(() => {
    if (!req) return undefined;
    const onKey = (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        onResolve(req.id, { approved: true, always: e.shiftKey });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [req, onResolve]);

  if (!req) return null;
  const Icon = iconFor(req);
  const provider = req.source === 'claude-cli' || req.provider === 'claude' ? 'claude' : req.provider || null;
  const where = req.relPath || req.path;
  return (
    <Modal open onClose={() => onResolve(req.id, { approved: false })} width="max-w-3xl" labelledBy="approval-title">
      <div className="flex items-start gap-3 border-b border-white/[0.06] px-5 py-4">
        <div
          className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl ${
            req.danger ? 'bg-red-500/15 text-red-300' : 'bg-white/[0.06] text-ink-200'
          }`}
        >
          <Icon size={17} />
        </div>
        <div className="min-w-0 flex-1">
          <h2 id="approval-title" className="flex items-center gap-2 font-display text-[15px] font-semibold text-ink-100">
            {req.title || req.toolName}
            {queue.length > 1 && (
              <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-medium text-ink-400">+{queue.length - 1} en cola</span>
            )}
          </h2>
          <div className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-ink-400">
            {provider && <ProviderDot provider={provider} size={6} />}
            {where && req.preview?.type !== 'command' ? (
              <span className="truncate font-mono" title={req.path}>
                {where}
              </span>
            ) : (
              <span>
                {req.source === 'claude-cli' ? 'Claude Code quiere usar ' : 'Quiere usar '}
                <span className="font-mono">{req.toolName}</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {req.danger && (
        <div className="flex items-center gap-2 border-b border-red-500/10 bg-red-500/[0.06] px-5 py-2 text-[12.5px] text-red-200">
          <IconAlert size={14} className="flex-shrink-0" />
          {dangerText(req)}
        </div>
      )}

      <div className="min-h-0 overflow-auto">
        <Preview req={req} />
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] bg-black/10 px-5 py-3">
        <IconShield size={14} className="text-ink-500" />
        <span className="text-[11.5px] text-ink-500">
          <span className="kbd">Ctrl Enter</span> aprobar · <span className="kbd">Esc</span> denegar
        </span>
        <div className="ml-auto flex gap-2">
          <button className="btn-ghost" onClick={() => onResolve(req.id, { approved: false })}>
            Denegar
          </button>
          <button
            className="btn-secondary"
            onClick={() => onResolve(req.id, { approved: true, always: true })}
            title="No volver a preguntar en esta conversación (Ctrl+Mayús+Enter). Se puede desactivar junto a la caja de texto."
          >
            Permitir siempre en este chat
          </button>
          <button className={req.danger ? 'btn-danger' : 'btn-primary'} onClick={() => onResolve(req.id, { approved: true })}>
            Aprobar
          </button>
        </div>
      </div>
    </Modal>
  );
}
