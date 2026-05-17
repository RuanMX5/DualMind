// Toggle compacto entre DeepSeek y Claude. Pensado para ir dentro del input bar
// como una "pill" sutil. Si necesitas la variante grande pasa `size="lg"`.
export default function ModelSelector({ value, onChange, size = 'sm' }) {
  const options = [
    { id: 'deepseek', label: 'DeepSeek' },
    { id: 'claude', label: 'Claude' },
  ];

  const padding = size === 'lg' ? 'py-1.5 px-3 text-sm' : 'py-1 px-2.5 text-xs';

  return (
    <div className="inline-flex bg-stone-900/70 border border-stone-700/50 rounded-full p-0.5">
      {options.map((opt) => (
        <button
          key={opt.id}
          onClick={() => onChange(opt.id)}
          className={`${padding} rounded-full transition-colors ${
            value === opt.id
              ? 'bg-stone-700 text-stone-100'
              : 'text-stone-400 hover:text-stone-200'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
