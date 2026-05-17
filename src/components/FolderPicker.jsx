// Selector de carpeta de proyecto. Variante compacta (`compact`) pensada para
// el header del chat: un botón sutil con ícono de carpeta y el nombre truncado.
export default function FolderPicker({ folder, onPick, compact = false }) {
  const display = folder
    ? folder.split(/[\\/]/).slice(-2).join('/') || folder
    : 'Sin carpeta';

  if (compact) {
    return (
      <button
        onClick={onPick}
        className="flex items-center gap-2 text-xs text-stone-400 hover:text-stone-200 hover:bg-stone-800 rounded-md px-2.5 py-1.5 transition-colors max-w-[280px]"
        title={folder || 'Seleccionar carpeta de proyecto'}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="flex-shrink-0"
        >
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
        <span className={`truncate ${folder ? '' : 'italic'}`}>{display}</span>
      </button>
    );
  }

  return (
    <button
      onClick={onPick}
      className="w-full text-left bg-stone-800 hover:bg-stone-700 rounded-lg p-3 transition-colors"
      title={folder || 'Seleccionar carpeta'}
    >
      <div className="text-xs text-stone-500 mb-0.5">Carpeta de proyecto</div>
      <div className="text-sm text-stone-200 truncate">{display}</div>
    </button>
  );
}
