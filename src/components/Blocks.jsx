// Bloques dentro de una respuesta: razonamiento y acciones (herramientas).
import { memo, useState } from 'react';
import {
  IconActivity,
  IconAlert,
  IconBook,
  IconBrain,
  IconCheck,
  IconChevronRight,
  IconCopyFile,
  IconExternal,
  IconFile,
  IconFilePlus,
  IconFolder,
  IconFolderOpen,
  IconGlobe,
  IconKeyboard,
  IconMonitor,
  IconMouse,
  IconMove,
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
  // DualMind (DeepSeek y Claude API)
  list_directory: { icon: IconFolder, label: 'Listar carpeta' },
  read_file: { icon: IconFile, label: 'Leer' },
  write_file: { icon: IconFilePlus, label: 'Escribir' },
  edit_file: { icon: IconPencil, label: 'Editar' },
  delete_path: { icon: IconTrash, label: 'Eliminar' },
  move_path: { icon: IconMove, label: 'Mover' },
  copy_path: { icon: IconCopyFile, label: 'Copiar' },
  make_directory: { icon: IconFolder, label: 'Crear carpeta' },
  glob: { icon: IconSearch, label: 'Buscar archivos' },
  grep: { icon: IconSearch, label: 'Buscar texto' },
  run_command: { icon: IconTerminal, label: 'Ejecutar' },
  process: { icon: IconActivity, label: 'Proceso' },
  web_search: { icon: IconGlobe, label: 'Buscar en la web' },
  web_fetch: { icon: IconGlobe, label: 'Leer web' },
  read_document: { icon: IconBook, label: 'Leer documento' },
  computer: { icon: IconMonitor, label: 'Pantalla' },
  // Versiones anteriores de DualMind
  list_files: { icon: IconFolder, label: 'Listar archivos' },
  create_file: { icon: IconFilePlus, label: 'Crear' },
  modify_file: { icon: IconPencil, label: 'Reescribir' },
  delete_file: { icon: IconTrash, label: 'Eliminar' },
  // Claude Code
  Read: { icon: IconFile, label: 'Leer' },
  Write: { icon: IconFilePlus, label: 'Escribir' },
  Edit: { icon: IconPencil, label: 'Editar' },
  MultiEdit: { icon: IconPencil, label: 'Editar' },
  NotebookEdit: { icon: IconPencil, label: 'Editar notebook' },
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

const COMPUTER_LABEL = {
  screenshot: 'Captura de pantalla',
  zoom: 'Ampliar zona',
  click: 'Clic',
  double_click: 'Doble clic',
  triple_click: 'Triple clic',
  right_click: 'Clic derecho',
  middle_click: 'Clic central',
  mouse_move: 'Mover ratón',
  mouse_down: 'Pulsar botón',
  mouse_up: 'Soltar botón',
  drag: 'Arrastrar',
  scroll: 'Desplazar',
  type: 'Escribir',
  key: 'Teclas',
  wait: 'Esperar',
  cursor_position: 'Posición del cursor',
  list_windows: 'Ver ventanas',
  focus_window: 'Cambiar de ventana',
};

function toolInfo(block) {
  if (block.toolName === 'computer') {
    const a = block.input?.action;
    const icon = a === 'type' || a === 'key' ? IconKeyboard : a && a !== 'screenshot' && a !== 'zoom' && a !== 'list_windows' && a !== 'wait' ? IconMouse : IconMonitor;
    return { icon, label: COMPUTER_LABEL[a] || 'Pantalla' };
  }
  return TOOL_INFO[block.toolName] || { icon: IconWrench, label: block.toolName };
}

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
  const name = block.toolName;
  if (name === 'computer') {
    if (i.action === 'type') return JSON.stringify(String(i.text ?? '').slice(0, 80));
    if (i.action === 'key') return i.keys + (i.repeat > 1 ? ` ×${i.repeat}` : '');
    if (i.action === 'focus_window') return i.window;
    if (i.action === 'scroll') return `${i.direction || 'down'} ${i.amount || 3}`;
    if (i.action === 'drag') return `(${i.x}, ${i.y}) → (${i.end_x}, ${i.end_y})`;
    if (i.action === 'wait') return `${i.seconds || 1} s`;
    if (i.x !== undefined && i.y !== undefined) return `(${i.x}, ${i.y})`;
    return '';
  }
  if (name === 'process') return [i.action, i.id].filter(Boolean).join(' ');
  if (i.source && i.destination) return `${shortPath(i.source, projectFolder)} → ${shortPath(i.destination, projectFolder)}`;
  if (i.relative_path) return i.relative_path;
  if (i.file_path) return shortPath(i.file_path, projectFolder);
  if (i.notebook_path) return shortPath(i.notebook_path, projectFolder);
  if (i.command) return i.description || i.command;
  if (i.pattern) return i.pattern + (i.path ? ` · ${shortPath(i.path, projectFolder)}` : '');
  if (i.url) return i.url;
  if (i.query) return i.query;
  if (i.description) return i.description;
  if (i.path) return shortPath(i.path, projectFolder);
  if (name === 'list_directory') return shortPath(projectFolder || '', null) || '.';
  return '';
}

function toolFilePath(block, projectFolder) {
  if (block.meta?.path) return block.meta.path;
  const p = block.input?.file_path || block.input?.notebook_path || block.input?.path;
  if (!p) return null;
  if (/^[a-zA-Z]:[\\/]|^\//.test(p)) return p;
  return projectFolder ? `${projectFolder.replace(/[\\/]$/, '')}\\${p.replace(/\//g, '\\')}` : null;
}

function StatusBadge({ status, block }) {
  if (status === 'pending') {
    return <span className="h-3.5 w-3.5 flex-shrink-0 animate-spin rounded-full border-[1.5px] border-ink-500 border-t-transparent" />;
  }
  if (status === 'error') return <IconAlert size={14} className="flex-shrink-0 text-red-400" />;
  if (status === 'rejected') {
    return <span className="flex-shrink-0 rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">Denegado</span>;
  }
  if (status === 'cancelled') {
    return <span className="flex-shrink-0 rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[11px] font-medium text-ink-400">Cancelado</span>;
  }
  const m = block?.meta || {};
  if (m.timedOut) return <span className="flex-shrink-0 rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">Tiempo agotado</span>;
  if (m.background) return <span className="flex-shrink-0 rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[11px] font-medium text-sky-300">{m.processId} · en segundo plano</span>;
  if (typeof m.exitCode === 'number' && m.exitCode !== 0) {
    return <span className="flex-shrink-0 rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">código {m.exitCode}</span>;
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

function Output({ text, isError, tail = false }) {
  if (!text) return null;
  const clipped = text.length > 12000 ? (tail ? '… ' + text.slice(-12000) : text.slice(0, 12000) + '\n… (salida recortada)') : text;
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

function Screenshot({ src, marker, className = '' }) {
  if (!src) return null;
  return (
    <div className={`relative overflow-hidden rounded-lg border border-white/[0.08] ${className}`}>
      <img src={src} alt="Captura" className="block w-full" draggable={false} />
      {marker && (
        <span
          className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-red-300 bg-red-500/35 shadow-[0_0_0_3px_rgba(0,0,0,0.35)]"
          style={{ left: `${marker.x * 100}%`, top: `${marker.y * 100}%` }}
        />
      )}
    </div>
  );
}

function CommandBody({ block }) {
  const i = block.input || {};
  const live = block.status === 'pending' ? block.liveOutput : null;
  const shell = block.toolName === 'Bash' ? '$ ' : 'PS> ';
  return (
    <>
      <pre className="whitespace-pre-wrap break-all border-b border-white/[0.05] bg-black/30 px-4 py-2.5 font-mono text-[12px] text-ink-200">
        <span className="select-none text-ink-500">{shell}</span>
        {i.command}
      </pre>
      {(block.meta?.cwd || i.cwd) && (
        <div className="border-b border-white/[0.05] px-4 py-1 text-[11px] text-ink-500">
          en <span className="font-mono">{block.meta?.cwd || i.cwd}</span>
        </div>
      )}
      <Output text={live || block.output} isError={block.isError} tail={!!live} />
      {block.meta?.logFile && (
        <div className="border-t border-white/[0.05] px-2 py-1.5">
          <button className="btn-ghost px-2 py-1 text-[12px]" onClick={() => window.api.openPath(block.meta.logFile)}>
            <IconExternal size={13} /> Abrir salida completa
          </button>
        </div>
      )}
    </>
  );
}

function WebResults({ results }) {
  if (!Array.isArray(results) || !results.length) return null;
  return (
    <ul className="space-y-1.5 px-4 py-3">
      {results.map((r, idx) => (
        <li key={idx} className="min-w-0">
          <button
            className="block max-w-full truncate text-left text-[13px] text-sky-300 hover:underline"
            onClick={() => window.api.openExternal(r.url)}
            title={r.url}
          >
            {r.title || r.url}
          </button>
          <div className="truncate font-mono text-[11px] text-ink-500">{r.url}</div>
        </li>
      ))}
    </ul>
  );
}

function ToolBody({ block }) {
  const i = block.input || {};
  const name = block.toolName;
  const errorOut = block.status === 'error' && <Output text={block.output} isError />;
  if (name === 'edit_file' || name === 'Edit') {
    return (
      <>
        <DiffView before={i.old_string || ''} after={i.new_string || ''} maxHeight="max-h-[320px]" />
        {errorOut}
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
        {errorOut}
      </>
    );
  }
  if (name === 'write_file' || name === 'create_file' || name === 'Write' || name === 'modify_file') {
    return (
      <>
        <ContentView text={String(i.content ?? i.new_content ?? '').slice(0, 30000)} maxHeight="max-h-[320px]" />
        {errorOut}
      </>
    );
  }
  if (name === 'TodoWrite') return <Todos todos={i.todos} />;
  if (name === 'run_command' || name === 'Bash' || name === 'PowerShell') return <CommandBody block={block} />;
  if (name === 'computer') {
    return (
      <>
        {block.meta?.image && (
          <div className="px-3 pt-3">
            <Screenshot src={block.meta.image} marker={block.meta.marker} />
          </div>
        )}
        {i.action === 'type' && i.text && (
          <pre className="mx-3 mt-3 max-h-[160px] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-black/30 px-3 py-2 font-mono text-[12px] text-ink-200">{i.text}</pre>
        )}
        <Output text={block.output} isError={block.isError} />
      </>
    );
  }
  if (name === 'read_file' && block.meta?.image) {
    return (
      <div className="p-3">
        <Screenshot src={block.meta.image} />
      </div>
    );
  }
  if (name === 'web_search' && block.meta?.results?.length) return <WebResults results={block.meta.results} />;
  const hasInput = Object.keys(i).length > 0;
  const quiet = ['read_file', 'Read', 'list_files', 'list_directory', 'glob', 'grep', 'web_fetch', 'process', 'make_directory', 'move_path', 'copy_path', 'delete_path'];
  return (
    <>
      {hasInput && !quiet.includes(name) && (
        <pre className="max-h-[200px] overflow-auto whitespace-pre-wrap break-all border-b border-white/[0.05] bg-black/30 px-4 py-2.5 font-mono text-[11.5px] text-ink-400">
          {JSON.stringify(i, null, 2)}
        </pre>
      )}
      <Output text={block.output} isError={block.isError} />
    </>
  );
}

// Últimas líneas de la salida en directo (con la tarjeta cerrada).
function LiveTail({ text }) {
  const lines = text.replace(/\s+$/, '').split('\n').slice(-4);
  if (!lines.join('').trim()) return null;
  return (
    <pre className="overflow-hidden whitespace-pre-wrap break-all border-t border-white/[0.05] bg-[#0a0a0c] px-3 py-1.5 font-mono text-[11.5px] leading-[1.5] text-ink-500">
      {lines.map((l) => l.slice(0, 220)).join('\n')}
    </pre>
  );
}

export const ToolCard = memo(function ToolCard({ block, projectFolder }) {
  const [open, setOpen] = useState(false);
  const info = toolInfo(block);
  const Icon = info.icon;
  const target = toolTarget(block, projectFolder);
  const isEdit = ['edit_file', 'Edit'].includes(block.toolName);
  const filePath = toolFilePath(block, projectFolder);
  const action = block.meta?.action;
  const canOpen =
    block.status === 'done' &&
    filePath &&
    (['create', 'edit', 'move', 'copy', 'read'].includes(action) || ['Write', 'Edit', 'MultiEdit', 'create_file', 'edit_file', 'modify_file'].includes(block.toolName));
  const thumb = block.toolName === 'computer' && !open ? block.meta?.image : null;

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
          {thumb && <img src={thumb} alt="" className="h-6 rounded border border-white/[0.08]" draggable={false} />}
          {isEdit && <EditStats before={block.input?.old_string || ''} after={block.input?.new_string || ''} />}
          <StatusBadge status={block.status} block={block} />
          <IconChevronRight size={14} className={`text-ink-500 transition-transform ${open ? 'rotate-90' : ''}`} />
        </span>
      </button>
      {!open && block.status === 'pending' && block.liveOutput && <LiveTail text={block.liveOutput} />}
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
