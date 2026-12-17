// Bloques dentro de una respuesta: razonamiento y acciones (herramientas).
import { memo, useState } from 'react';
import {
  IconAlert,
  IconBrain,
  IconCheck,
  IconChevronRight,
  IconExternal,
  IconFile,
  IconFilePlus,
  IconFolder,
  IconFolderOpen,
  IconGlobe,
  IconPencil,
  IconSearch,
  IconSparkles,
  IconTerminal,
  IconTrash,
  IconWrench,
  IconX,
} from '../lib/icons.jsx';
import { ContentView, DiffStats, DiffView, useDiff } from './DiffView.jsx';

// ===== Razonamiento =====
export const ThinkingBlock = memo(function ThinkingBlock({ text, active }) {
  const [open, setOpen] = useState(false);
  if (!active && !(text || '').trim()) return null;
  const lastLine = (text || '').trim().split('\n').filter(Boolean).pop() || '';
  return (
    <div className="my-2">
      <button
        onClick={() => setOpen((v) => !v)}
        className="group flex max-w-full items-center gap-2 rounded-lg py-1 text-[13px] text-ink-400 transition-colors hover:text-ink-200"
      >
        <IconBrain size={15} className="flex-shrink-0" />
        <span className={active ? 'shimmer-text font-medium' : 'font-medium'}>{active ? 'Razonando…' : 'Razonamiento'}</span>
        {!open && active && lastLine && (
          <span className="truncate text-[12.5px] text-ink-600">{lastLine.slice(0, 120)}</span>
        )}
        <IconChevronRight size={14} className={`flex-shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && (
        <div className="mt-1 max-h-[360px] animate-fade-in overflow-y-auto whitespace-pre-wrap border-l-2 border-white/[0.08] py-1 pl-4 text-[13px] leading-relaxed text-ink-400">
          {text || '…'}
        </div>
      )}
    </div>
  );
});

// ===== Herramientas =====
const TOOL_INFO = {
  list_files: { icon: IconFolder, label: 'Listar archivos' },
  read_file: { icon: IconFile, label: 'Leer' },
  Read: { icon: IconFile, label: 'Leer' },
  create_file: { icon: IconFilePlus, label: 'Crear' },
  Write: { icon: IconFilePlus, label: 'Escribir' },
  edit_file: { icon: IconPencil, label: 'Editar' },
  modify_file: { icon: IconPencil, label: 'Reescribir' },
  Edit: { icon: IconPencil, label: 'Editar' },
  MultiEdit: { icon: IconPencil, label: 'Editar' },
  NotebookEdit: { icon: IconPencil, label: 'Editar notebook' },
  delete_file: { icon: IconTrash, label: 'Eliminar' },
  Bash: { icon: IconTerminal, label: 'Ejecutar' },
  PowerShell: { icon: IconTerminal, label: 'PowerShell' },
  Glob: { icon: IconSearch, label: 'Buscar archivos' },
  Grep: { icon: IconSearch, label: 'Buscar texto' },
  LS: { icon: IconFolder, label: 'Listar' },
  WebFetch: { icon: IconGlobe, label: 'Abrir web' },
  WebSearch: { icon: IconGlobe, label: 'Buscar en la web' },
  TodoWrite: { icon: IconCheck, label: 'Plan de tareas' },
  Task: { icon: IconSparkles, label: 'Subagente' },
  Agent: { icon: IconSparkles, label: 'Subagente' },
};

function shortPath(p, projectFolder) {
  if (!p || typeof p !== 'string') return '';
  const norm = p.replace(/\\/g, '/');
  if (projectFolder) {
    const base = projectFolder.replace(/\\/g, '/').replace(/\/$/, '') + '/';
    if (norm.toLowerCase().startsWith(base.toLowerCase())) return norm.slice(base.length);
  }
  return norm;
}

function toolTarget(block, projectFolder) {
  const i = block.input || {};
  if (i.relative_path) return i.relative_path;
  if (i.file_path) return shortPath(i.file_path, projectFolder);
  if (i.notebook_path) return shortPath(i.notebook_path, projectFolder);
  if (i.command) return i.description || i.command;
  if (i.pattern) return i.pattern + (i.path ? ` · ${shortPath(i.path, projectFolder)}` : '');
  if (i.url) return i.url;
  if (i.query) return i.query;
  if (i.description) return i.description;
  if (i.path) return shortPath(i.path, projectFolder);
  return '';
}

function toolFilePath(block, projectFolder) {
  if (block.meta?.path) return block.meta.path;
  const p = block.input?.file_path || block.input?.notebook_path;
  if (!p) return null;
  if (/^[a-zA-Z]:[\\/]|^\//.test(p)) return p;
  return projectFolder ? `${projectFolder.replace(/[\\/]$/, '')}\\${p.replace(/\//g, '\\')}` : null;
}

function StatusBadge({ status }) {
  if (status === 'pending') {
    return <span className="h-3.5 w-3.5 flex-shrink-0 animate-spin rounded-full border-[1.5px] border-ink-500 border-t-transparent" />;
  }
  if (status === 'error') return <IconAlert size={14} className="flex-shrink-0 text-red-400" />;
  if (status === 'rejected') {
    return <span className="flex-shrink-0 rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">Rechazado</span>;
  }
  if (status === 'cancelled') {
    return <span className="flex-shrink-0 rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[11px] font-medium text-ink-400">Cancelado</span>;
  }
  return <IconCheck size={14} className="flex-shrink-0 text-emerald-400/80" />;
}

function EditStats({ before, after }) {
  const { stats } = useDiff(before, after);
  return <DiffStats {...stats} />;
}

function Todos({ todos }) {
  if (!Array.isArray(todos)) return null;
  return (
    <ul className="space-y-1 px-4 py-3 text-[13px]">
      {todos.map((t, i) => (
        <li key={i} className="flex items-start gap-2">
          <span
            className={`mt-[3px] flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded-full border ${
              t.status === 'completed'
                ? 'border-emerald-400/70 bg-emerald-400/20'
                : t.status === 'in_progress'
                  ? 'border-deepseek-soft'
                  : 'border-ink-600'
            }`}
          >
            {t.status === 'completed' && <IconCheck size={9} className="text-emerald-300" strokeWidth={3} />}
          </span>
          <span className={t.status === 'completed' ? 'text-ink-500 line-through' : t.status === 'in_progress' ? 'text-ink-100' : 'text-ink-300'}>
            {t.content || t.activeForm}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Output({ text, isError }) {
  if (!text) return null;
  const clipped = text.length > 12000 ? text.slice(0, 12000) + '\n… (salida recortada)' : text;
  return (
    <pre
      className={`max-h-[320px] overflow-auto whitespace-pre-wrap break-all bg-[#0a0a0c] px-4 py-3 font-mono text-[12px] leading-[1.55] ${
        isError ? 'text-red-300' : 'text-ink-400'
      }`}
    >
      {clipped}
    </pre>
  );
}

function ToolBody({ block }) {
  const i = block.input || {};
  const name = block.toolName;
  if (name === 'edit_file' || name === 'Edit') {
    return (
      <>
        <DiffView before={i.old_string || ''} after={i.new_string || ''} maxHeight="max-h-[320px]" />
        {block.status === 'error' && <Output text={block.output} isError />}
      </>
    );
  }
  if (name === 'MultiEdit' && Array.isArray(i.edits)) {
    return (
      <>
        {i.edits.map((e, idx) => (
          <div key={idx} className={idx ? 'border-t border-white/[0.05]' : ''}>
            <DiffView before={e.old_string || ''} after={e.new_string || ''} maxHeight="max-h-[240px]" />
          </div>
        ))}
        {block.status === 'error' && <Output text={block.output} isError />}
      </>
    );
  }
  if (name === 'create_file' || name === 'Write' || name === 'modify_file') {
    return (
      <>
        <ContentView text={String(i.content ?? i.new_content ?? '').slice(0, 30000)} maxHeight="max-h-[320px]" />
        {block.status === 'error' && <Output text={block.output} isError />}
      </>
    );
  }
  if (name === 'TodoWrite') return <Todos todos={i.todos} />;
  if (name === 'Bash' || name === 'PowerShell') {
    return (
      <>
        <pre className="whitespace-pre-wrap break-all border-b border-white/[0.05] bg-black/30 px-4 py-2.5 font-mono text-[12px] text-ink-200">
          <span className="select-none text-ink-500">{name === 'PowerShell' ? 'PS> ' : '$ '}</span>
          {i.command}
        </pre>
        <Output text={block.output} isError={block.isError} />
      </>
    );
  }
  const hasInput = Object.keys(i).length > 0;
  return (
    <>
      {hasInput && !['read_file', 'Read', 'list_files'].includes(name) && (
        <pre className="max-h-[200px] overflow-auto whitespace-pre-wrap break-all border-b border-white/[0.05] bg-black/30 px-4 py-2.5 font-mono text-[11.5px] text-ink-400">
          {JSON.stringify(i, null, 2)}
        </pre>
      )}
      <Output text={block.output} isError={block.isError} />
    </>
  );
}

export const ToolCard = memo(function ToolCard({ block, projectFolder }) {
  const [open, setOpen] = useState(false);
  const info = TOOL_INFO[block.toolName] || { icon: IconWrench, label: block.toolName };
  const Icon = info.icon;
  const target = toolTarget(block, projectFolder);
  const isEdit = ['edit_file', 'Edit'].includes(block.toolName);
  const filePath = toolFilePath(block, projectFolder);
  const action = block.meta?.action;
  const canOpen =
    block.status === 'done' &&
    filePath &&
    (action === 'create' || action === 'edit' || ['Write', 'Edit', 'MultiEdit', 'create_file', 'edit_file', 'modify_file'].includes(block.toolName));

  return (
    <div
      className={`my-2 overflow-hidden rounded-xl border bg-white/[0.02] ${
        block.status === 'error' ? 'border-red-500/20' : 'border-white/[0.07]'
      }`}
    >
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-white/[0.03]"
      >
        <Icon size={15} className="flex-shrink-0 text-ink-400" />
        <span className="flex-shrink-0 text-[13px] font-medium text-ink-200">{info.label}</span>
        {target && <span className="min-w-0 truncate font-mono text-[12px] text-ink-400">{target}</span>}
        <span className="ml-auto flex flex-shrink-0 items-center gap-2">
          {isEdit && <EditStats before={block.input?.old_string || ''} after={block.input?.new_string || ''} />}
          <StatusBadge status={block.status} />
          <IconChevronRight size={14} className={`text-ink-500 transition-transform ${open ? 'rotate-90' : ''}`} />
        </span>
      </button>
      {open && (
        <div className="animate-fade-in border-t border-white/[0.05]">
          <ToolBody block={block} />
          {canOpen && (
            <div className="flex gap-1 border-t border-white/[0.05] px-2 py-1.5">
              <button className="btn-ghost px-2 py-1 text-[12px]" onClick={() => window.api.openPath(filePath)}>
                <IconExternal size={13} /> Abrir
              </button>
              <button className="btn-ghost px-2 py-1 text-[12px]" onClick={() => window.api.showInFolder(filePath)}>
                <IconFolderOpen size={13} /> Mostrar en carpeta
              </button>
            </div>
          )}
        </div>
      )}
      {!open && block.status === 'error' && block.output && (
        <div className="flex items-start gap-2 border-t border-red-500/10 px-3 py-1.5 text-[12px] text-red-300/90">
          <IconX size={12} className="mt-0.5 flex-shrink-0" />
          <span className="line-clamp-2">{block.output}</span>
        </div>
      )}
    </div>
  );
});
