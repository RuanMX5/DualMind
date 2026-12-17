// Confirmación de acciones con efectos (crear/editar/borrar archivos,
// ejecutar comandos). Muestra exactamente qué va a pasar.
import { useEffect } from 'react';
import { Modal, ProviderDot } from './ui.jsx';
import { ContentView, DiffStats, DiffView, useDiff } from './DiffView.jsx';
import { IconAlert, IconFilePlus, IconPencil, IconShield, IconTerminal, IconTrash, IconWrench } from '../lib/icons.jsx';

function iconFor(req) {
  const t = req.preview?.type;
  if (t === 'delete') return IconTrash;
  if (t === 'command') return IconTerminal;
  if (t === 'content') return IconFilePlus;
  if (t === 'diff') return IconPencil;
  return IconWrench;
}

function lineCount(text) {
  const n = (text || '').split('\n').length;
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
            Se eliminará <span className="font-mono text-ink-100">{req.relPath || req.path}</span>
            {p.size ? ` (${p.size})` : ''}. Esta acción no se puede deshacer.
          </span>
        </div>
      );
    case 'command':
      return (
        <div>
          {p.description && <div className="px-4 pt-3 text-[13px] text-ink-300">{p.description}</div>}
          <pre className="m-3 max-h-[40vh] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-white/[0.06] bg-black/40 px-3.5 py-3 font-mono text-[12.5px] text-ink-100">
            <span className="select-none text-ink-500">{p.shell === 'PowerShell' ? 'PS> ' : '$ '}</span>
            {p.command}
          </pre>
        </div>
      );
    default:
      return (
        <pre className="max-h-[46vh] overflow-auto whitespace-pre-wrap break-all bg-[#0a0a0c] px-4 py-3 font-mono text-[12px] text-ink-300">
          {JSON.stringify(p.data ?? req.input ?? {}, null, 2)}
        </pre>
      );
  }
}

export function ApprovalModal({ queue, onResolve }) {
  const req = queue[0];

  useEffect(() => {
    if (!req) return undefined;
    const onKey = (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        onResolve(req.id, { approved: true });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [req, onResolve]);

  if (!req) return null;
  const Icon = iconFor(req);
  const provider = req.source === 'claude-cli' || req.provider === 'claude' ? 'claude' : req.provider || null;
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
            {req.relPath || req.path ? (
              <span className="truncate font-mono" title={req.path}>
                {req.relPath || req.path}
              </span>
            ) : (
              <span>{req.source === 'claude-cli' ? 'Claude Code quiere usar ' : 'Quiere usar '}<span className="font-mono">{req.toolName}</span></span>
            )}
          </div>
        </div>
      </div>

      {req.danger && (
        <div className="flex items-center gap-2 border-b border-red-500/10 bg-red-500/[0.06] px-5 py-2 text-[12.5px] text-red-200">
          <IconAlert size={14} className="flex-shrink-0" />
          {req.preview?.type === 'command'
            ? 'Este comando puede borrar datos o tener efectos difíciles de deshacer.'
            : req.preview?.type === 'delete'
              ? 'Borrado permanente.'
              : 'Este archivo está fuera de la carpeta del proyecto.'}
        </div>
      )}

      <div className="min-h-0 overflow-auto">
        <Preview req={req} />
      </div>

      <div className="flex items-center gap-2 border-t border-white/[0.06] bg-black/10 px-5 py-3">
        <IconShield size={14} className="text-ink-500" />
        <span className="text-[11.5px] text-ink-500">
          <span className="kbd">Ctrl Enter</span> aprobar · <span className="kbd">Esc</span> rechazar
        </span>
        <div className="ml-auto flex gap-2">
          <button className="btn-ghost" onClick={() => onResolve(req.id, { approved: false })}>
            Rechazar
          </button>
          <button className="btn-secondary" onClick={() => onResolve(req.id, { approved: true, approveAll: true })} title="No volver a preguntar hasta que termine esta respuesta">
            Aprobar todo en esta respuesta
          </button>
          <button className={req.danger ? 'btn-danger' : 'btn-primary'} onClick={() => onResolve(req.id, { approved: true })}>
            Aprobar
          </button>
        </div>
      </div>
    </Modal>
  );
}
