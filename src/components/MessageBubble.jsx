// Mensaje individual estilo Claude web / Claude Code:
//  - Asistente: si trae `blocks` (texto, thinking, tool_use), renderiza cada uno
//    en orden con su propio estilo. Si no, renderiza `content` como markdown
//    (compatibilidad con conversaciones viejas y con DeepSeek).
//  - Usuario: burbuja sutil a la derecha + grid de imágenes adjuntas.
import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';

const markdownComponents = {
  code({ className, children, ...props }) {
    const text = String(children ?? '');
    const isBlock = text.includes('\n') || /language-/.test(className || '');
    if (!isBlock) {
      return (
        <code
          className="bg-stone-950 text-amber-200 px-1.5 py-0.5 rounded text-[0.9em] font-mono"
          {...props}
        >
          {children}
        </code>
      );
    }
    return (
      <code className={`${className || ''} font-mono text-sm`} {...props}>
        {children}
      </code>
    );
  },
  pre({ children, ...props }) {
    return (
      <pre
        className="bg-stone-950 border border-stone-800 rounded-lg p-3 overflow-x-auto my-3"
        {...props}
      >
        {children}
      </pre>
    );
  },
  a({ children, href, ...props }) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-orange-400 hover:text-orange-300 underline"
        {...props}
      >
        {children}
      </a>
    );
  },
  table({ children, ...props }) {
    return (
      <div className="overflow-x-auto my-3">
        <table className="border-collapse border border-stone-700" {...props}>
          {children}
        </table>
      </div>
    );
  },
  th({ children, ...props }) {
    return (
      <th className="border border-stone-700 bg-stone-800 px-3 py-1.5 text-left" {...props}>
        {children}
      </th>
    );
  },
  td({ children, ...props }) {
    return (
      <td className="border border-stone-700 px-3 py-1.5" {...props}>
        {children}
      </td>
    );
  },
};

function ImageLightbox({ src, alt, onClose }) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6 cursor-zoom-out"
      onClick={onClose}
    >
      <img
        src={src}
        alt={alt}
        className="max-w-full max-h-full object-contain rounded-lg"
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}

function Attachments({ items }) {
  const [zoom, setZoom] = useState(null);
  if (!items || items.length === 0) return null;
  const cols = items.length === 1 ? 1 : items.length <= 4 ? 2 : 3;
  const sizing = items.length === 1 ? 'max-h-72' : 'h-32';
  return (
    <>
      <div
        className={`grid gap-2 mb-2 ${
          cols === 1 ? 'grid-cols-1 max-w-xs' : cols === 2 ? 'grid-cols-2 max-w-sm' : 'grid-cols-3 max-w-md'
        }`}
      >
        {items.map((a) => (
          <button
            key={a.id}
            onClick={() => setZoom(a)}
            className={`block ${sizing} rounded-lg overflow-hidden border border-stone-700 bg-stone-950 cursor-zoom-in hover:opacity-90 transition-opacity`}
            title={a.name}
          >
            <img src={a.dataUrl} alt={a.name} className="w-full h-full object-cover" />
          </button>
        ))}
      </div>
      {zoom && <ImageLightbox src={zoom.dataUrl} alt={zoom.name} onClose={() => setZoom(null)} />}
    </>
  );
}

// Bloque de texto: markdown renderizado.
function TextBlock({ text }) {
  if (!text) return null;
  return (
    <div className="prose prose-invert prose-stone max-w-none prose-p:my-3 prose-headings:my-4 prose-ul:my-3 prose-ol:my-3 prose-li:my-1 prose-pre:my-0 prose-pre:bg-transparent prose-pre:p-0 prose-code:before:content-none prose-code:after:content-none">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={markdownComponents}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

// Bloque de razonamiento (extended thinking): colapsable, gris.
function ThinkingBlock({ text }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <div className="text-stone-500 text-sm">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 hover:text-stone-300 transition-colors"
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`transition-transform ${open ? 'rotate-90' : ''}`}
        >
          <polyline points="9 18 15 12 9 6" />
        </svg>
        <span>Pensando</span>
      </button>
      {open && (
        <div className="mt-2 ml-4 pl-3 border-l border-stone-700/60 italic whitespace-pre-wrap break-words">
          {text}
        </div>
      )}
    </div>
  );
}

// Resumen corto del input de una herramienta para mostrar en el header del bloque.
function summarizeToolInput(name, input) {
  if (!input || typeof input !== 'object') return '';
  if (input.file_path) return input.file_path;
  if (input.path) return input.path;
  if (input.command) return input.command;
  if (input.pattern) return input.pattern;
  if (input.url) return input.url;
  if (input.description) return input.description;
  try {
    const s = JSON.stringify(input);
    return s.length > 100 ? s.slice(0, 100) + '…' : s;
  } catch {
    return '';
  }
}

// Ícono SVG según el nombre de la herramienta.
function ToolIcon({ name }) {
  const common = {
    width: 14,
    height: 14,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  };
  if (name === 'Read' || name === 'read_file') {
    return (
      <svg {...common}>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
      </svg>
    );
  }
  if (name === 'Write' || name === 'create_file' || name === 'Edit' || name === 'modify_file') {
    return (
      <svg {...common}>
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4z" />
      </svg>
    );
  }
  if (name === 'Bash') {
    return (
      <svg {...common}>
        <polyline points="4 17 10 11 4 5" />
        <line x1="12" y1="19" x2="20" y2="19" />
      </svg>
    );
  }
  if (name === 'Grep') {
    return (
      <svg {...common}>
        <circle cx="11" cy="11" r="8" />
        <line x1="21" y1="21" x2="16.65" y2="16.65" />
      </svg>
    );
  }
  if (name === 'Glob' || name === 'list_files') {
    return (
      <svg {...common}>
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
      </svg>
    );
  }
  if (name === 'WebFetch' || name === 'WebSearch') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="10" />
        <line x1="2" y1="12" x2="22" y2="12" />
        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
      </svg>
    );
  }
  if (name === 'delete_file') {
    return (
      <svg {...common}>
        <polyline points="3 6 5 6 21 6" />
        <path d="M19 6l-2 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L5 6" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </svg>
  );
}

// Vista de diff estilo GitHub: bloque rojo con `−` para lo removido y verde
// con `+` para lo añadido. Si solo hay newText (caso Write), muestra solo el
// bloque verde.
function DiffView({ oldText, newText }) {
  const renderLines = (text, sign, signClass, lineClass) => {
    if (!text) return null;
    return text.split('\n').map((line, i) => (
      <div key={i} className="flex font-mono text-xs leading-5">
        <span
          className={`${signClass} px-2 select-none flex-shrink-0 w-6 text-center`}
        >
          {sign}
        </span>
        <span className={`${lineClass} whitespace-pre-wrap break-all flex-1 pr-2`}>
          {line || ' '}
        </span>
      </div>
    ));
  };
  return (
    <div className="border border-stone-700/60 rounded-md overflow-hidden">
      {oldText !== undefined && oldText !== '' && (
        <div className="bg-red-950/30">
          {renderLines(oldText, '−', 'text-red-400/70 bg-red-950/40', 'text-red-200')}
        </div>
      )}
      {newText !== undefined && newText !== '' && (
        <div className="bg-emerald-950/25">
          {renderLines(newText, '+', 'text-emerald-400/70 bg-emerald-950/40', 'text-emerald-200')}
        </div>
      )}
    </div>
  );
}

// Cuerpo expandido del bloque de tool: para Edit/Write/MultiEdit muestra un
// diff visual; para el resto, el output como texto plano.
function ToolBody({ block }) {
  const { toolName, input, output } = block;
  const hasOldNew = input && (input.old_string !== undefined || input.new_string !== undefined);

  if ((toolName === 'Edit' || toolName === 'modify_file') && hasOldNew) {
    return (
      <div className="px-3 py-2 border-t border-stone-700/60 bg-stone-950/60 space-y-2">
        <DiffView oldText={input.old_string} newText={input.new_string} />
        {output && (
          <pre className="text-xs text-stone-500 whitespace-pre-wrap break-words font-mono">
            {output}
          </pre>
        )}
      </div>
    );
  }

  if ((toolName === 'Write' || toolName === 'create_file') && (input?.content !== undefined || input?.new_content !== undefined)) {
    return (
      <div className="px-3 py-2 border-t border-stone-700/60 bg-stone-950/60 space-y-2">
        <DiffView newText={input.content ?? input.new_content} />
        {output && (
          <pre className="text-xs text-stone-500 whitespace-pre-wrap break-words font-mono">
            {output}
          </pre>
        )}
      </div>
    );
  }

  if (toolName === 'MultiEdit' && Array.isArray(input?.edits)) {
    return (
      <div className="px-3 py-2 border-t border-stone-700/60 bg-stone-950/60 space-y-2">
        {input.edits.map((e, i) => (
          <DiffView key={i} oldText={e.old_string} newText={e.new_string} />
        ))}
        {output && (
          <pre className="text-xs text-stone-500 whitespace-pre-wrap break-words font-mono">
            {output}
          </pre>
        )}
      </div>
    );
  }

  if (!output) return null;
  return (
    <div className="px-3 py-2 border-t border-stone-700/60 bg-stone-950/60 max-h-64 overflow-y-auto">
      <pre className="text-xs text-stone-300 whitespace-pre-wrap break-words font-mono">
        {output}
      </pre>
    </div>
  );
}

// Bloque de tool_use: card sutil con ícono, nombre, resumen del input y
// cuerpo colapsable. Para Edit/Write/MultiEdit el cuerpo muestra un diff.
function ToolUseBlock({ block }) {
  const [open, setOpen] = useState(false);
  const summary = summarizeToolInput(block.toolName, block.input);
  const isError = block.isError;
  const pending = block.status === 'pending';
  const { toolName, input } = block;

  // Hay cuerpo expandible si: hay output, o es un tool de edición con su input.
  const hasDiff =
    (toolName === 'Edit' || toolName === 'modify_file') &&
    input &&
    (input.old_string !== undefined || input.new_string !== undefined);
  const hasWriteContent =
    (toolName === 'Write' || toolName === 'create_file') &&
    (input?.content !== undefined || input?.new_content !== undefined);
  const hasMultiEdit = toolName === 'MultiEdit' && Array.isArray(input?.edits);
  const hasBody = block.output || hasDiff || hasWriteContent || hasMultiEdit;

  return (
    <div className="border border-stone-700/60 rounded-lg overflow-hidden bg-stone-900/40">
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full px-3 py-2 flex items-center gap-2 hover:bg-stone-800/40 transition-colors text-left"
        disabled={!hasBody}
      >
        <span className={isError ? 'text-red-400' : 'text-stone-300'}>
          <ToolIcon name={block.toolName} />
        </span>
        <span className="text-sm font-medium text-stone-200">{block.toolName}</span>
        {summary && (
          <span className="text-xs text-stone-400 truncate flex-1 min-w-0 font-mono">
            {summary}
          </span>
        )}
        {pending ? (
          <span className="text-xs text-stone-500 flex-shrink-0">…</span>
        ) : isError ? (
          <span className="text-xs text-red-400 flex-shrink-0">error</span>
        ) : (
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-emerald-500 flex-shrink-0"
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
        )}
        {hasBody && (
          <svg
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`text-stone-500 transition-transform flex-shrink-0 ${
              open ? 'rotate-90' : ''
            }`}
          >
            <polyline points="9 18 15 12 9 6" />
          </svg>
        )}
      </button>
      {open && <ToolBody block={block} />}
    </div>
  );
}

// Card visible (no colapsable) que aparece debajo de un Write/Edit/MultiEdit
// exitoso. Permite abrir el archivo o mostrarlo en el Explorador, igual que
// los archivos generados en Claude.ai.
function FileCard({ filePath, action }) {
  const [openMsg, setOpenMsg] = useState(null);
  const parts = filePath.split(/[\\/]/);
  const fileName = parts[parts.length - 1] || filePath;
  const dir = parts.slice(0, -1).join('\\');
  const ext = (fileName.split('.').pop() || '').toLowerCase();

  // Color del badge según familia de archivo (orientativo).
  let badgeColor = 'text-stone-400 bg-stone-800';
  if (['docx', 'doc', 'pdf', 'rtf', 'odt'].includes(ext)) badgeColor = 'text-blue-300 bg-blue-950/50';
  else if (['xlsx', 'xls', 'csv', 'ods'].includes(ext)) badgeColor = 'text-emerald-300 bg-emerald-950/50';
  else if (['pptx', 'ppt', 'odp'].includes(ext)) badgeColor = 'text-orange-300 bg-orange-950/50';
  else if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) badgeColor = 'text-purple-300 bg-purple-950/50';
  else if (['js', 'jsx', 'ts', 'tsx', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'rb', 'php'].includes(ext)) badgeColor = 'text-amber-300 bg-amber-950/50';
  else if (['md', 'txt', 'json', 'yaml', 'yml', 'xml', 'html', 'css'].includes(ext)) badgeColor = 'text-stone-300 bg-stone-800';

  const handleOpen = async () => {
    const err = await window.api?.openPath?.(filePath);
    if (err) setOpenMsg(err);
    else setOpenMsg(null);
  };

  const handleShow = () => {
    window.api?.showInFolder?.(filePath);
  };

  return (
    <div className="border border-stone-700/60 rounded-lg p-3 bg-stone-900/60 flex items-center gap-3">
      <div className={`w-10 h-10 rounded flex items-center justify-center text-[10px] font-bold uppercase flex-shrink-0 ${badgeColor}`}>
        {ext || 'file'}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm text-stone-100 truncate font-medium">{fileName}</span>
          <span className="text-[10px] uppercase tracking-wide text-stone-500 flex-shrink-0">
            {action === 'edit' ? 'modificado' : 'creado'}
          </span>
        </div>
        <div className="text-[11px] text-stone-500 truncate font-mono" title={filePath}>
          {dir || filePath}
        </div>
        {openMsg && (
          <div className="text-[11px] text-red-400 mt-1">No se pudo abrir: {openMsg}</div>
        )}
      </div>
      <div className="flex gap-1 flex-shrink-0">
        <button
          onClick={handleOpen}
          className="text-xs text-stone-300 hover:text-white px-2.5 py-1 rounded border border-stone-700/60 hover:bg-stone-800 transition-colors"
          title="Abrir con la aplicación por defecto"
        >
          Abrir
        </button>
        <button
          onClick={handleShow}
          className="text-xs text-stone-300 hover:text-white px-2.5 py-1 rounded border border-stone-700/60 hover:bg-stone-800 transition-colors"
          title="Mostrar en el Explorador"
        >
          Carpeta
        </button>
      </div>
    </div>
  );
}

// Devuelve {filePath, action} si el bloque es un Write/Edit/MultiEdit exitoso
// que dejó un archivo en disco. Devuelve null en caso contrario.
function fileActionForBlock(block) {
  if (!block || block.type !== 'tool_use') return null;
  if (block.status === 'pending' || block.isError) return null;
  const { toolName, input } = block;
  const filePath = input?.file_path || input?.path;
  if (!filePath || typeof filePath !== 'string') return null;
  if (toolName === 'Write' || toolName === 'create_file') return { filePath, action: 'create' };
  if (toolName === 'Edit' || toolName === 'modify_file' || toolName === 'MultiEdit') {
    return { filePath, action: 'edit' };
  }
  return null;
}

function LoadingDots() {
  return (
    <div className="flex items-center gap-1.5 text-stone-400">
      <span className="inline-block w-1.5 h-1.5 bg-stone-400 rounded-full animate-pulse" />
      <span
        className="inline-block w-1.5 h-1.5 bg-stone-400 rounded-full animate-pulse"
        style={{ animationDelay: '0.2s' }}
      />
      <span
        className="inline-block w-1.5 h-1.5 bg-stone-400 rounded-full animate-pulse"
        style={{ animationDelay: '0.4s' }}
      />
    </div>
  );
}

function AssistantContent({ message, waiting }) {
  if (message.blocks && message.blocks.length > 0) {
    // Si todos los bloques son text/thinking vacíos y aún esperamos, mostramos
    // puntitos en lugar de un hueco vacío entre `block_start` y el primer delta.
    const allTextEmpty = message.blocks.every(
      (b) => (b.type === 'text' || b.type === 'thinking') && !b.text
    );
    if (allTextEmpty && waiting) return <LoadingDots />;
    return (
      <div className="space-y-3">
        {message.blocks.map((b, i) => {
          if (b.type === 'text') return <TextBlock key={i} text={b.text} />;
          if (b.type === 'thinking') return <ThinkingBlock key={i} text={b.text} />;
          if (b.type === 'tool_use') {
            const fileAction = fileActionForBlock(b);
            return (
              <div key={i} className="space-y-2">
                <ToolUseBlock block={b} />
                {fileAction && (
                  <FileCard filePath={fileAction.filePath} action={fileAction.action} />
                )}
              </div>
            );
          }
          return null;
        })}
      </div>
    );
  }
  if (message.content) return <TextBlock text={message.content} />;
  if (waiting) return <LoadingDots />;
  return <span className="text-stone-500 italic">…</span>;
}

export default function MessageBubble({ message, onEdit, canEdit, waiting }) {
  const isUser = message.role === 'user';

  if (isUser) {
    return (
      <div className="group flex w-full justify-end mb-6">
        <div className="max-w-[85%] flex items-start gap-2">
          {canEdit && (
            <button
              onClick={onEdit}
              className="opacity-0 group-hover:opacity-100 transition-opacity mt-2 text-xs text-stone-400 hover:text-stone-200 px-2 py-1 rounded bg-stone-800/80 hover:bg-stone-700"
              title="Editar este mensaje y reenviar"
            >
              Editar
            </button>
          )}
          <div className="flex flex-col items-end">
            <Attachments items={message.attachments} />
            {message.content && (
              <div className="bg-stone-800 text-stone-100 px-4 py-2.5 rounded-2xl whitespace-pre-wrap break-words">
                {message.content}
              </div>
            )}
            {!message.content && (!message.attachments || message.attachments.length === 0) && (
              <div className="bg-stone-800 text-stone-400 italic px-4 py-2.5 rounded-2xl">…</div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const hasContent = (message.content && message.content.length > 0) || (message.blocks && message.blocks.length > 0);
  const u = message.usage;
  return (
    <div className="w-full mb-8">
      <div className="text-stone-100">
        <AssistantContent message={message} waiting={waiting} />
      </div>
      {message.model && hasContent && (
        <div className="flex items-center gap-2 mt-2 text-xs text-stone-500">
          <span>
            {message.model === 'deepseek' ? 'DeepSeek' : 'Claude'}
            {message.model === 'claude' && message.route && (
              <span className="ml-1 text-stone-600">
                ({message.route === 'api' ? 'API' : 'CLI'})
              </span>
            )}
            {message.modelId && (
              <span className="ml-1 text-stone-600" title={message.modelId}>
                · {message.modelId}
              </span>
            )}
          </span>
          {u && (
            <>
              <span className="text-stone-700">·</span>
              <span title="Tokens enviados como contexto">
                {formatTokens(u.inputTokens)} in
              </span>
              <span className="text-stone-700">→</span>
              <span title="Tokens generados">{formatTokens(u.outputTokens)} out</span>
              {u.cacheRead > 0 && (
                <>
                  <span className="text-stone-700">·</span>
                  <span
                    className="text-emerald-500/70"
                    title="Tokens leídos de caché (más baratos)"
                  >
                    {formatTokens(u.cacheRead)} cache
                  </span>
                </>
              )}
              {u.totalCostUsd != null && (
                <>
                  <span className="text-stone-700">·</span>
                  <span title="Costo de este turno">{formatCost(u.totalCostUsd)}</span>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function formatTokens(n) {
  if (!n && n !== 0) return '—';
  if (n < 1000) return String(n);
  if (n < 10_000) return (n / 1000).toFixed(1) + 'k';
  return Math.round(n / 1000) + 'k';
}

function formatCost(n) {
  if (n === undefined || n === null) return null;
  if (n < 0.01) return '<$0.01';
  return '$' + n.toFixed(n < 1 ? 3 : 2);
}
