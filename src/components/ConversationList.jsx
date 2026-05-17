// Lista de conversaciones guardadas (estilo Claude web: "Recientes").
// Click selecciona, hover muestra el botón borrar. La activa se resalta.
export default function ConversationList({ list, currentId, onSelect, onDelete, disabled }) {
  return (
    <div className="flex-1 overflow-y-auto -mx-2 px-2 mt-2">
      <div className="text-[11px] uppercase tracking-wider text-stone-500 px-2 mb-1.5">
        Recientes
      </div>
      {!list || list.length === 0 ? (
        <div className="text-xs text-stone-600 px-2 py-2 italic">Sin conversaciones aún.</div>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {list.map((c) => {
            const active = c.id === currentId;
            return (
              <li key={c.id} className="group">
                <div
                  className={`flex items-center gap-1 rounded-md px-2 py-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'bg-stone-800 text-stone-100'
                      : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                  }`}
                  onClick={() => !disabled && onSelect(c.id)}
                  title={c.title}
                >
                  <span className="flex-1 truncate text-sm">{c.title || 'Sin título'}</span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (disabled) return;
                      if (confirm(`¿Borrar "${c.title}"? Esta acción no se puede deshacer.`)) {
                        onDelete(c.id);
                      }
                    }}
                    className="opacity-0 group-hover:opacity-100 text-stone-500 hover:text-red-400 transition-opacity text-xs px-1"
                    title="Borrar"
                    disabled={disabled}
                  >
                    ✕
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
