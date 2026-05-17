// Barra de contexto: muestra cuánto del context window se usó en el último
// turno y el costo acumulado de la conversación. El límite se infiere del
// `modelId` real reportado por el backend (ej claude-sonnet-4-5[1m] = 1M).

// Reglas para inferir el context window a partir del ID del modelo.
// Fuentes: docs oficiales de Anthropic y DeepSeek (api-docs.deepseek.com).
function getContextLimit(modelId, fallbackModel) {
  if (modelId) {
    // Variantes Claude con sufijo [1m] o -1m: 1M tokens.
    if (/\[1m\]/i.test(modelId) || /-1m\b/i.test(modelId)) return 1_000_000;
    // Familias Claude estándar: 200k.
    if (/claude-(opus|sonnet|haiku)/i.test(modelId)) return 200_000;
    // Familia DeepSeek V4 (flash, pro): 1M de contexto, 384K de output máx.
    // Los aliases `deepseek-chat` y `deepseek-reasoner` apuntan a v4-flash
    // (modos non-thinking y thinking respectivamente), también con 1M.
    if (/deepseek/i.test(modelId)) return 1_000_000;
  }
  // Fallback por familia genérica si aún no llegó el modelId real.
  if (fallbackModel === 'deepseek') return 1_000_000;
  return 200_000;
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

export default function ContextBar({ messages, currentModel, onCompact, compacting }) {
  // Estado actual del contexto = inputTokens del último turno (lo que Claude
  // realmente tiene cargado en la sesión ahora). Sube con cada turno, baja si
  // hubo auto-compactación interna. Igual a la barra de Claude Code.
  let lastUsage = null;
  let lastModelId = null;
  let totalCost = 0;
  let hasCost = false;

  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== 'assistant') continue;
    if (m.modelId) lastModelId = m.modelId;
    if (m.usage) {
      lastUsage = m.usage;
      if (m.usage.totalCostUsd != null) {
        totalCost += m.usage.totalCostUsd;
        hasCost = true;
      }
    }
  }

  if (!lastUsage) return null;

  const limit = getContextLimit(lastModelId, lastUsage.model || currentModel);
  const used = lastUsage.inputTokens || 0;
  const pct = Math.min(100, (used / limit) * 100);

  // Umbrales según las prácticas recomendadas de Claude Code:
  //   < 60%  sano (verde)
  //   60-80% considerá compactar (ámbar)
  //   >= 80% urgente, compactá antes del context rot (rojo)
  const barColor =
    pct < 60 ? 'bg-emerald-500/80' : pct < 80 ? 'bg-amber-500/80' : 'bg-red-500/80';

  // Aviso textual cuando se entra en zona ámbar/roja.
  let warnMsg = null;
  if (pct >= 80) warnMsg = 'compactá ya';
  else if (pct >= 60) warnMsg = 'considerá compactar';

  return (
    <div className="px-4 pt-2 pb-1 bg-stone-900">
      <div className="max-w-3xl mx-auto flex items-center gap-3 text-[11px] text-stone-500">
        <span className="flex-shrink-0" title={lastModelId || ''}>
          Contexto{' '}
          <span className="text-stone-300">
            {formatTokens(used)} / {formatTokens(limit)}
          </span>{' '}
          <span className="text-stone-600">({pct.toFixed(0)}%)</span>
        </span>
        <div className="flex-1 h-1 bg-stone-800 rounded-full overflow-hidden">
          <div
            className={`h-full ${barColor} transition-all duration-300`}
            style={{ width: pct + '%' }}
          />
        </div>
        {warnMsg && (
          <span
            className={pct >= 80 ? 'text-red-400' : 'text-amber-400'}
            title="La calidad de las respuestas baja con context rot. Compactá para preservarla."
          >
            {warnMsg}
          </span>
        )}
        {onCompact && (
          <button
            onClick={onCompact}
            disabled={compacting}
            className={`flex-shrink-0 px-2 py-0.5 rounded border text-[11px] transition-colors disabled:opacity-50 ${
              pct >= 60
                ? 'border-amber-700/50 text-amber-300 hover:bg-amber-900/30'
                : 'border-stone-700/60 text-stone-400 hover:bg-stone-800 hover:text-stone-200'
            }`}
            title="Crea un nuevo chat con un resumen del actual (libera contexto sin perder lo importante)"
          >
            {compacting ? 'Compactando…' : 'Compactar'}
          </button>
        )}
        {hasCost && (
          <span
            className="flex-shrink-0 text-stone-400"
            title="Costo acumulado de la conversación"
          >
            {formatCost(totalCost)}
          </span>
        )}
      </div>
    </div>
  );
}
