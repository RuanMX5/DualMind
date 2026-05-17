// Input estilo Claude web: card grande con textarea, previews de imágenes
// adjuntas, botón "+" para subir archivo, selector de modelo y botón enviar.
// Soporta pegar imágenes con Ctrl+V y agregarlas con el botón "+".
import { useEffect, useRef, useState } from 'react';
import ModelSelector from './ModelSelector.jsx';
import ModelDropdown from './ModelDropdown.jsx';

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

function shortName(name, max = 24) {
  if (!name || name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return name.slice(0, max - 1) + '…';
  const ext = name.slice(dot);
  return name.slice(0, max - ext.length - 1) + '…' + ext;
}

export default function InputBar({
  onSend,
  disabled,
  isStreaming,
  onStop,
  editingValue,
  onCancelEdit,
  model,
  onChangeModel,
  settings,
  updateSetting,
  lastClaudeModelId,
}) {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState([]); // [{id, dataUrl, name, type, size}]
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);

  const isEditing = editingValue !== null && editingValue !== undefined;

  // Auto-resize del textarea según contenido.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 200) + 'px';
  }, [text]);

  // Cuando entramos en modo edición, precargamos el texto y enfocamos.
  useEffect(() => {
    if (isEditing) {
      setText(editingValue);
      textareaRef.current?.focus();
      const len = editingValue.length;
      requestAnimationFrame(() => {
        textareaRef.current?.setSelectionRange(len, len);
      });
    }
  }, [isEditing, editingValue]);

  const addFiles = async (files) => {
    const incoming = [];
    for (const f of files) {
      if (!f.type?.startsWith('image/')) continue;
      try {
        const dataUrl = await fileToDataUrl(f);
        incoming.push({
          id: 'a_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          dataUrl,
          name: f.name || 'imagen.png',
          type: f.type,
          size: f.size,
        });
      } catch {
        // Ignoramos archivos que no pudimos leer.
      }
    }
    if (incoming.length) setAttachments((prev) => [...prev, ...incoming]);
  };

  const onPaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f && f.type.startsWith('image/')) files.push(f);
      }
    }
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    }
  };

  const onPickFile = () => fileInputRef.current?.click();
  const onFileChange = (e) => {
    addFiles(Array.from(e.target.files || []));
    e.target.value = ''; // permite reseleccionar el mismo archivo
  };

  const removeAttachment = (id) =>
    setAttachments((prev) => prev.filter((a) => a.id !== id));

  const submit = () => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || disabled) return;
    onSend(trimmed, attachments);
    setText('');
    setAttachments([]);
  };

  const cancel = () => {
    setText('');
    setAttachments([]);
    onCancelEdit?.();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape' && isEditing) {
      e.preventDefault();
      cancel();
    }
  };

  const canSend = !disabled && (text.trim() || attachments.length > 0);

  return (
    <div className="px-4 pb-4 pt-2 bg-stone-900">
      <div className="max-w-3xl mx-auto">
        {isEditing && (
          <div className="bg-amber-900/30 border border-amber-800/50 rounded-t-2xl px-4 py-2 flex items-center justify-between text-sm">
            <span className="text-amber-200">
              Editando mensaje. Al enviar se descartará el resto de la conversación a partir de él.
            </span>
            <button
              onClick={cancel}
              className="text-amber-300 hover:text-amber-100 underline text-xs ml-3"
            >
              Cancelar (Esc)
            </button>
          </div>
        )}
        <div
          className={`bg-stone-800 border border-stone-700/70 ${
            isEditing ? 'rounded-b-2xl rounded-t-none border-t-0' : 'rounded-3xl'
          } shadow-lg focus-within:border-stone-600 transition-colors`}
        >
          {/* Previews de imágenes adjuntas */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 p-3 pb-1">
              {attachments.map((a) => (
                <div
                  key={a.id}
                  className="relative group w-20 h-20 rounded-lg overflow-hidden border border-stone-700 bg-stone-950"
                  title={a.name}
                >
                  <img
                    src={a.dataUrl}
                    alt={a.name}
                    className="w-full h-full object-cover"
                  />
                  <button
                    onClick={() => removeAttachment(a.id)}
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-stone-900/80 hover:bg-stone-900 text-stone-200 flex items-center justify-center text-xs opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Quitar"
                  >
                    ✕
                  </button>
                  <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/80 to-transparent text-[10px] text-stone-200 px-1.5 pt-3 pb-1 truncate">
                    {shortName(a.name)}
                  </div>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            placeholder="Escribe un mensaje…"
            rows={1}
            className="w-full bg-transparent text-stone-100 placeholder-stone-500 px-5 pt-4 pb-2 resize-none focus:outline-none"
            style={{ minHeight: '52px', maxHeight: '200px' }}
            disabled={disabled}
          />

          <div className="flex items-center justify-between px-3 pb-2.5 pt-1">
            <div className="flex items-center gap-2">
              <button
                onClick={onPickFile}
                disabled={disabled}
                className="w-8 h-8 rounded-full border border-stone-700/70 text-stone-300 hover:bg-stone-700/50 disabled:opacity-50 flex items-center justify-center transition-colors"
                title="Adjuntar imagen"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={onFileChange}
                className="hidden"
              />
              <ModelSelector value={model} onChange={onChangeModel} />
              <ModelDropdown
                provider={model}
                settings={settings}
                updateSetting={updateSetting}
                lastClaudeModelId={lastClaudeModelId}
              />
            </div>
            {isStreaming ? (
              <button
                onClick={onStop}
                className="bg-red-600 hover:bg-red-500 text-white w-8 h-8 rounded-full flex items-center justify-center transition-colors animate-pulse"
                title="Detener generación"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                >
                  <rect x="6" y="6" width="12" height="12" rx="2" />
                </svg>
              </button>
            ) : (
              <button
                onClick={submit}
                disabled={!canSend}
                className={`${
                  isEditing
                    ? 'bg-amber-600 hover:bg-amber-500'
                    : 'bg-orange-600 hover:bg-orange-500'
                } disabled:bg-stone-700 disabled:text-stone-500 text-white w-8 h-8 rounded-full flex items-center justify-center transition-colors`}
                title={isEditing ? 'Reenviar' : 'Enviar (Enter)'}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="12" y1="19" x2="12" y2="5" />
                  <polyline points="5 12 12 5 19 12" />
                </svg>
              </button>
            )}
          </div>
        </div>
        <div className="text-center text-[11px] text-stone-600 mt-2">
          Enter para enviar · Shift+Enter salto de línea · Ctrl+V para pegar imágenes
        </div>
      </div>
    </div>
  );
}
