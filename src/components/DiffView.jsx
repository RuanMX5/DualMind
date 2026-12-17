// Vista de cambios estilo GitHub con números de línea y contexto.
import { useMemo } from 'react';
import { diffLines, diffStats, toHunks } from '../lib/diff.js';

export function DiffStats({ added, removed }) {
  return (
    <span className="font-mono text-[11.5px]">
      <span className="text-emerald-400">+{added}</span> <span className="text-red-400">−{removed}</span>
    </span>
  );
}

export function useDiff(before, after) {
  return useMemo(() => {
    const ops = diffLines(before || '', after || '');
    return { hunks: toHunks(ops), stats: diffStats(ops) };
  }, [before, after]);
}

export function DiffView({ before, after, maxHeight = 'max-h-[420px]' }) {
  const { hunks } = useDiff(before, after);
  if (hunks.length === 0) {
    return <div className="px-4 py-3 text-[12.5px] text-ink-500">Sin cambios.</div>;
  }
  return (
    <div className={`overflow-auto ${maxHeight} bg-[#0a0a0c] font-mono text-[12px] leading-[1.55]`}>
      {hunks.map((h, hi) => (
        <div key={hi}>
          {hi > 0 && <div className="border-y border-white/[0.04] bg-white/[0.02] px-3 py-0.5 text-[11px] text-ink-600">⋯</div>}
          {h.lines.map((l, i) => (
            <div
              key={i}
              className={`flex ${l.type === 'add' ? 'bg-emerald-500/[0.09]' : l.type === 'del' ? 'bg-red-500/[0.09]' : ''}`}
            >
              <span className="w-10 flex-shrink-0 select-none pr-2 text-right text-ink-600">{l.oldNo ?? ''}</span>
              <span className="w-10 flex-shrink-0 select-none pr-2 text-right text-ink-600">{l.newNo ?? ''}</span>
              <span
                className={`w-5 flex-shrink-0 select-none text-center ${
                  l.type === 'add' ? 'text-emerald-400' : l.type === 'del' ? 'text-red-400' : 'text-ink-700'
                }`}
              >
                {l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}
              </span>
              <span
                className={`flex-1 whitespace-pre-wrap break-all pr-3 ${
                  l.type === 'add' ? 'text-emerald-100' : l.type === 'del' ? 'text-red-100' : 'text-ink-300'
                }`}
              >
                {l.text || ' '}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function ContentView({ text, maxHeight = 'max-h-[420px]' }) {
  return (
    <pre className={`overflow-auto ${maxHeight} whitespace-pre-wrap break-all bg-[#0a0a0c] px-4 py-3 font-mono text-[12px] leading-[1.55] text-ink-300`}>
      {text || '(vacío)'}
    </pre>
  );
}
