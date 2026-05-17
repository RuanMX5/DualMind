// Modal de confirmación para tools destructivas (modify_file, delete_file).
// Muestra un preview del cambio. Al cerrar, llama onResolve(approved).
export default function ConfirmModal({ request, onResolve }) {
  if (!request) return null;

  const { toolName, args } = request;
  const isModify = toolName === 'modify_file';
  const isDelete = toolName === 'delete_file';

  const title = isModify
    ? 'El asistente quiere MODIFICAR un archivo'
    : isDelete
    ? 'El asistente quiere BORRAR un archivo'
    : `Confirmar acción: ${toolName}`;

  const accentColor = isDelete ? 'bg-red-600 hover:bg-red-500' : 'bg-blue-600 hover:bg-blue-500';
  const acceptLabel = isDelete ? 'Borrar' : 'Aplicar cambio';

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl w-full max-w-3xl max-h-[85vh] flex flex-col shadow-xl">
        <div className="p-5 border-b border-zinc-800">
          <h3 className="text-lg font-semibold">{title}</h3>
          <p className="text-sm text-zinc-400 mt-1">
            Archivo: <code className="text-zinc-200">{args.relative_path}</code>
          </p>
        </div>

        <div className="flex-1 overflow-auto p-5">
          {isModify && (
            <div>
              <div className="text-xs text-zinc-500 mb-1">Nuevo contenido propuesto:</div>
              <pre className="bg-zinc-950 border border-zinc-800 rounded-lg p-3 text-xs text-zinc-200 whitespace-pre-wrap break-words max-h-96 overflow-auto">
                {args.new_content || '(vacío)'}
              </pre>
            </div>
          )}
          {isDelete && (
            <div className="text-zinc-300">
              ¿Confirmas que quieres borrar este archivo? Esta acción no se puede deshacer.
            </div>
          )}
        </div>

        <div className="p-5 border-t border-zinc-800 flex justify-end gap-2">
          <button
            onClick={() => onResolve(false)}
            className="px-4 py-2 text-zinc-300 hover:text-white"
          >
            Cancelar
          </button>
          <button
            onClick={() => onResolve(true)}
            className={`${accentColor} text-white px-4 py-2 rounded-lg font-medium`}
          >
            {acceptLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
