// Barra lateral: nueva conversación, búsqueda e historial agrupado por fecha.
import { forwardRef, memo, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Dropdown, LogoMark } from './ui.jsx';
import { groupByDate } from '../lib/chat.js';
import { IconDownload, IconMore, IconPencil, IconPin, IconPlus, IconSearch, IconSettings, IconSidebar, IconTrash, IconX } from '../lib/icons.jsx';

const ConversationItem = memo(function ConversationItem({ conv, active, onSelect, onRename, onTogglePin, onExport, onDelete }) {
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(conv.title);
  const [menuOpen, setMenuOpen] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    if (renaming) inputRef.current?.select();
  }, [renaming]);

  const commit = () => {
    setRenaming(false);
    if (draft.trim() && draft.trim() !== conv.title) onRename(conv.id, draft.trim());
  };

  if (renaming) {
    return (
      <input
        ref={inputRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            e.stopPropagation();
            setRenaming(false);
            setDraft(conv.title);
          }
        }}
        className="input my-[1px] py-1.5"
      />
    );
  }

  return (
    <div
      className={`group relative flex items-center rounded-lg transition-colors ${
        active ? 'bg-white/[0.08] text-ink-100' : 'text-ink-300 hover:bg-white/[0.04] hover:text-ink-100'
      }`}
    >
      <button
        onClick={() => onSelect(conv.id)}
        onDoubleClick={() => {
          setDraft(conv.title);
          setRenaming(true);
        }}
        className="min-w-0 flex-1 truncate px-2.5 py-[7px] text-left text-[13px]"
        title={conv.title}
      >
        {conv.title || 'Sin título'}
      </button>
      <div className={`absolute right-1 ${menuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
        <Dropdown
          align="right"
          open={menuOpen}
          onOpenChange={setMenuOpen}
          trigger={({ toggle }) => (
            <button
              onClick={toggle}
              className={`flex h-6 w-6 items-center justify-center rounded-md text-ink-400 hover:bg-white/[0.08] hover:text-ink-100 ${
                active ? 'bg-transparent' : ''
              }`}
              aria-label="Opciones"
            >
              <IconMore size={14} />
            </button>
          )}
        >
          {({ close }) => (
            <>
              <button
                className="menu-item"
                onClick={() => {
                  close();
                  setDraft(conv.title);
                  setRenaming(true);
                }}
              >
                <IconPencil size={14} /> Renombrar
              </button>
              <button
                className="menu-item"
                onClick={() => {
                  close();
                  onTogglePin(conv.id);
                }}
              >
                <IconPin size={14} /> {conv.pinned ? 'Desfijar' : 'Fijar'}
              </button>
              <button
                className="menu-item"
                onClick={() => {
                  close();
                  onExport(conv.id);
                }}
              >
                <IconDownload size={14} /> Exportar a Markdown
              </button>
              <div className="my-1 h-px bg-white/[0.06]" />
              <button
                className="menu-item text-red-300 hover:bg-red-500/10"
                onClick={() => {
                  close();
                  onDelete(conv);
                }}
              >
                <IconTrash size={14} /> Eliminar
              </button>
            </>
          )}
        </Dropdown>
      </div>
    </div>
  );
});

export const Sidebar = forwardRef(function Sidebar(
  { list, currentId, onSelect, onNew, onRename, onTogglePin, onExport, onDelete, onOpenSettings, onCollapse },
  ref
) {
  const [query, setQuery] = useState('');
  const searchRef = useRef(null);
  useImperativeHandle(ref, () => ({ focusSearch: () => searchRef.current?.focus() }));

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q ? list.filter((c) => (c.title || '').toLowerCase().includes(q)) : list;
    return groupByDate(filtered);
  }, [list, query]);

  return (
    <aside className="flex h-full w-[264px] flex-shrink-0 flex-col border-r border-white/[0.05] bg-ink-925">
      <div className="drag flex h-11 flex-shrink-0 items-center gap-2 pl-4 pr-2">
        <LogoMark size={20} />
        <span className="font-display text-[14px] font-semibold tracking-tight text-ink-100">DualMind</span>
        <button className="no-drag icon-btn ml-auto" onClick={onCollapse} title="Ocultar barra lateral (Ctrl+B)" aria-label="Ocultar barra lateral">
          <IconSidebar size={17} />
        </button>
      </div>

      <div className="space-y-2 px-2.5 pb-2 pt-1">
        <button
          onClick={onNew}
          className="flex w-full items-center gap-2.5 rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2 text-[13px] font-medium text-ink-100 transition-colors hover:bg-white/[0.07]"
        >
          <IconPlus size={16} />
          Nueva conversación
          <span className="kbd ml-auto">Ctrl N</span>
        </button>
        <div className="relative">
          <IconSearch size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-500" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              }
            }}
            placeholder="Buscar conversaciones"
            className="w-full rounded-lg border border-transparent bg-transparent py-1.5 pl-8 pr-7 text-[13px] text-ink-200 placeholder-ink-500 transition-colors hover:bg-white/[0.03] focus:border-white/[0.08] focus:bg-black/20 focus:outline-none"
          />
          {query && (
            <button className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-500 hover:text-ink-200" onClick={() => setQuery('')} aria-label="Limpiar">
              <IconX size={13} />
            </button>
          )}
        </div>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
        {groups.length === 0 && (
          <div className="px-2.5 py-6 text-center text-[12.5px] text-ink-500">
            {query ? 'Sin resultados.' : 'Aún no hay conversaciones.'}
          </div>
        )}
        {groups.map((g) => (
          <div key={g.key} className="mb-3">
            <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-ink-500">{g.label}</div>
            {g.items.map((c) => (
              <ConversationItem
                key={c.id}
                conv={c}
                active={c.id === currentId}
                onSelect={onSelect}
                onRename={onRename}
                onTogglePin={onTogglePin}
                onExport={onExport}
                onDelete={onDelete}
              />
            ))}
          </div>
        ))}
      </nav>

      <div className="border-t border-white/[0.05] p-2.5">
        <button
          onClick={() => onOpenSettings()}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-ink-300 transition-colors hover:bg-white/[0.05] hover:text-ink-100"
        >
          <IconSettings size={16} />
          Configuración
          <span className="kbd ml-auto">Ctrl ,</span>
        </button>
      </div>
    </aside>
  );
});
