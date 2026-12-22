// Lógica pura del chat: ids, títulos y cómo cada evento del streaming
// modifica el mensaje del asistente.

export function genId(prefix = 'm') {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function deriveTitle(messages) {
  const firstUser = messages.find((m) => m.role === 'user' && (m.content || '').trim());
  if (!firstUser) {
    return messages.some((m) => m.attachments?.length) ? 'Imagen adjunta' : 'Nueva conversación';
  }
  const text = firstUser.content.trim().replace(/\s+/g, ' ');
  return text.length > 60 ? text.slice(0, 60).trimEnd() + '…' : text;
}

export function messageText(msg) {
  if (Array.isArray(msg.blocks) && msg.blocks.length) {
    return msg.blocks
      .filter((b) => b.type === 'text')
      .map((b) => b.text || '')
      .join('\n\n');
  }
  return msg.content || '';
}

function withContent(msg) {
  return { ...msg, content: messageText(msg) };
}

function updateTool(blocks, toolUseId, patch) {
  let found = false;
  const next = blocks.map((b) => {
    if (b.type === 'tool_use' && b.toolUseId === toolUseId) {
      found = true;
      return { ...b, ...patch };
    }
    return b;
  });
  return { blocks: next, found };
}

// Quita lo que quedó a medias al final (texto, razonamiento o herramientas sin
// resultado): esa parte se vuelve a pedir al modelo.
export function dropUnfinished(blocks) {
  let end = blocks.length;
  while (end > 0) {
    const b = blocks[end - 1];
    if (b.type === 'notice') break;
    if (b.type === 'tool_use' && b.status !== 'pending' && b.status !== 'cancelled') break;
    end--;
  }
  return blocks.slice(0, end);
}

// Hay trabajo hecho que merece la pena conservar al reintentar.
export function canContinue(msg) {
  if (!msg || msg.role !== 'assistant' || !(msg.error || msg.stopped)) return false;
  return (msg.blocks || []).some((b) => b.type === 'tool_use' && ['done', 'error', 'rejected'].includes(b.status));
}

function addUsage(base, u) {
  if (!base) return u;
  const out = { ...u };
  for (const k of ['inputTokens', 'outputTokens', 'cacheRead', 'cacheCreation', 'reasoningTokens', 'rounds', 'costUsd', 'costInputUsd', 'costOutputUsd', 'toolCostUsd']) {
    if (typeof base[k] === 'number' || typeof u[k] === 'number') out[k] = (base[k] || 0) + (u[k] || 0);
  }
  // Sin desglose en alguna de las partes no se puede mostrar el desglose total.
  if (typeof base.costUsd === 'number' && typeof base.costInputUsd !== 'number') {
    out.costInputUsd = undefined;
    out.costOutputUsd = undefined;
  }
  out.costEstimated = !!(base.costEstimated || u.costEstimated);
  out.usagePartial = !!(base.usagePartial || u.usagePartial) || undefined;
  return out;
}

// Aplica un evento del backend al mensaje del asistente.
export function applyEvent(msg, ev) {
  const blocks = msg.blocks || [];
  switch (ev.type) {
    case 'meta':
      return {
        ...msg,
        model: ev.provider || msg.model,
        route: ev.route || msg.route,
        modelId: ev.modelId || msg.modelId,
        ...(ev.billing ? { billing: ev.billing } : {}),
      };
    case 'session':
      return { ...msg, cliSessionId: ev.sessionId, cliCwd: ev.cwd };
    case 'block_start': {
      const last = blocks[blocks.length - 1];
      if (last && last.type === ev.kind && !last.text) return msg;
      return { ...msg, blocks: [...blocks, { type: ev.kind, text: '' }] };
    }
    case 'block_delta': {
      if (!ev.text) return msg;
      const last = blocks[blocks.length - 1];
      const next =
        last && last.type === ev.kind
          ? [...blocks.slice(0, -1), { ...last, text: (last.text || '') + ev.text }]
          : [...blocks, { type: ev.kind, text: ev.text }];
      return withContent({ ...msg, blocks: next });
    }
    case 'tool_start': {
      if (blocks.some((b) => b.type === 'tool_use' && b.toolUseId === ev.toolUseId)) return msg;
      // Un bloque de texto/razonamiento vacío previo no aporta nada.
      const trimmed = blocks.filter((b, i) => !(i === blocks.length - 1 && b.type !== 'tool_use' && !b.text));
      return {
        ...msg,
        blocks: [...trimmed, { type: 'tool_use', toolUseId: ev.toolUseId, toolName: ev.toolName, input: {}, status: 'pending' }],
      };
    }
    case 'tool_input': {
      const { blocks: next, found } = updateTool(blocks, ev.toolUseId, { input: ev.input || {} });
      return found ? { ...msg, blocks: next } : msg;
    }
    case 'tool_progress': {
      // Salida en directo de un comando (se conservan los últimos 30K caracteres).
      const block = blocks.find((b) => b.type === 'tool_use' && b.toolUseId === ev.toolUseId);
      if (!block || !ev.text) return msg;
      const live = ((block.liveOutput || '') + ev.text).slice(-30000);
      return { ...msg, blocks: updateTool(blocks, ev.toolUseId, { liveOutput: live }).blocks };
    }
    case 'tool_result': {
      const status = ev.meta?.rejected ? 'rejected' : ev.isError ? 'error' : 'done';
      const { blocks: next, found } = updateTool(blocks, ev.toolUseId, {
        output: typeof ev.content === 'string' ? ev.content.slice(0, 20000) : '',
        isError: !!ev.isError,
        meta: ev.meta,
        status,
        liveOutput: undefined,
      });
      return found ? { ...msg, blocks: next } : msg;
    }
    case 'usage':
      return {
        ...msg,
        // Totales de toda la respuesta (todas las llamadas al modelo).
        // Si se continuó una respuesta interrumpida, se suma lo ya gastado.
        usage: addUsage(msg.usageBase, {
          inputTokens: ev.inputTokens || 0,
          outputTokens: ev.outputTokens || 0,
          cacheRead: ev.cacheRead || 0,
          cacheCreation: ev.cacheCreation || 0,
          reasoningTokens: ev.reasoningTokens || undefined,
          contextTokens: ev.contextTokens,
          contextWindow: ev.contextWindow,
          costUsd: ev.costUsd,
          toolCostUsd: ev.toolCostUsd,
          sessionCostUsd: ev.sessionCostUsd,
          rounds: ev.rounds,
          costEstimated: !!ev.costEstimated,
          costInputUsd: ev.costInputUsd,
          costOutputUsd: ev.costOutputUsd,
          usagePartial: ev.usagePartial,
        }),
        modelId: ev.modelId || msg.modelId,
        ...(ev.billing ? { billing: ev.billing } : {}),
      };
    case 'notice':
      // Queda en el punto exacto de la respuesta en el que ocurrió, con su hora.
      return { ...msg, blocks: [...blocks, { type: 'notice', level: ev.level || 'info', kind: ev.kind, text: ev.text, at: Date.now() }] };
    case 'round_reset':
      return withContent({ ...msg, blocks: dropUnfinished(blocks) });
    case 'error':
      return { ...msg, error: { message: ev.message, code: ev.code } };
    case 'stopped':
      return { ...msg, stopped: true };
    default:
      return msg;
  }
}

// Cierra el mensaje cuando termina el streaming.
export function finalizeMessage(msg) {
  const blocks = (msg.blocks || [])
    .filter((b) => b.type === 'tool_use' || (b.text || '').trim())
    .map((b) => (b.type === 'tool_use' && b.status === 'pending' ? { ...b, status: 'cancelled', liveOutput: undefined, output: b.liveOutput || b.output } : b));
  const { pending, usageBase, ...rest } = msg;
  return withContent({ ...rest, blocks });
}

// Al editar o regenerar se descartan mensajes: las sesiones de Claude Code
// que contenían esos turnos ya no reflejan la conversación.
export function invalidateSessions(kept, removed) {
  const dead = new Set(removed.map((m) => m.cliSessionId).filter(Boolean));
  if (dead.size === 0) return kept;
  return kept.map((m) => {
    if (!dead.has(m.cliSessionId)) return m;
    const { cliSessionId, cliCwd, ...rest } = m;
    return rest;
  });
}

// Sesión de Claude Code que se puede reanudar (la del último turno con sesión).
export function findResume(history) {
  for (let i = history.length - 2; i >= 0; i--) {
    const m = history[i];
    if (m.role === 'assistant' && m.cliSessionId) {
      // sessionCost: coste acumulado de la sesión hasta ese turno (las versiones
      // anteriores guardaban el acumulado en costUsd).
      const sessionCost = m.usage?.sessionCostUsd ?? m.usage?.costUsd;
      return { sessionId: m.cliSessionId, afterIndex: i, cwd: m.cliCwd || null, sessionCost: typeof sessionCost === 'number' ? sessionCost : undefined };
    }
  }
  return null;
}

// Copia ligera para enviar al backend (sin salidas de herramientas pesadas).
export function slimForSend(messages) {
  return messages.map((m) => {
    if (m.role !== 'assistant') return { role: m.role, content: m.content || '', attachments: m.attachments };
    return {
      role: 'assistant',
      id: m.id,
      model: m.model,
      content: m.content || '',
      stopped: !!m.stopped,
      cliSessionId: m.cliSessionId,
      blocks: (m.blocks || [])
        .filter((b) => b.type !== 'thinking' && b.type !== 'notice')
        .map((b) =>
          b.type === 'tool_use'
            ? {
                type: 'tool_use',
                toolName: b.toolName,
                isError: !!b.isError,
                meta: b.meta?.rejected ? { rejected: true } : undefined,
                input: {
                  file_path: b.input?.file_path,
                  relative_path: b.input?.relative_path,
                  path: b.input?.path,
                  source: b.input?.source,
                  command: typeof b.input?.command === 'string' ? b.input.command.slice(0, 300) : undefined,
                  pattern: b.input?.pattern,
                  query: b.input?.query,
                  url: b.input?.url,
                  action: b.input?.action,
                },
              }
            : { type: b.type, text: b.text }
        ),
    };
  });
}

export function groupByDate(list) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86400000;
  const groups = [
    { key: 'pinned', label: 'Fijadas', items: [] },
    { key: 'today', label: 'Hoy', items: [] },
    { key: 'yesterday', label: 'Ayer', items: [] },
    { key: 'week', label: 'Últimos 7 días', items: [] },
    { key: 'month', label: 'Últimos 30 días', items: [] },
    { key: 'older', label: 'Anteriores', items: [] },
  ];
  const byKey = Object.fromEntries(groups.map((g) => [g.key, g]));
  for (const c of list) {
    const t = c.updatedAt || c.createdAt || 0;
    if (c.pinned) byKey.pinned.items.push(c);
    else if (t >= startOfToday) byKey.today.items.push(c);
    else if (t >= startOfToday - day) byKey.yesterday.items.push(c);
    else if (t >= startOfToday - 7 * day) byKey.week.items.push(c);
    else if (t >= startOfToday - 30 * day) byKey.month.items.push(c);
    else byKey.older.items.push(c);
  }
  return groups.filter((g) => g.items.length > 0);
}
