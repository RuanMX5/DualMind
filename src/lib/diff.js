// Diff por líneas (LCS) con contexto, para mostrar cambios de archivos.

const MAX_CELLS = 2_500_000;

function lcsDiff(a, b) {
  const n = a.length;
  const m = b.length;
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: 'same', text: a[i] });
      i++;
      j++;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      ops.push({ type: 'del', text: a[i++] });
    } else {
      ops.push({ type: 'add', text: b[j++] });
    }
  }
  while (i < n) ops.push({ type: 'del', text: a[i++] });
  while (j < m) ops.push({ type: 'add', text: b[j++] });
  return ops;
}

export function diffLines(before = '', after = '') {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const middle =
    midA.length * midB.length <= MAX_CELLS
      ? lcsDiff(midA, midB)
      : [...midA.map((text) => ({ type: 'del', text })), ...midB.map((text) => ({ type: 'add', text }))];

  const ops = [
    ...a.slice(0, start).map((text) => ({ type: 'same', text })),
    ...middle,
    ...a.slice(endA).map((text) => ({ type: 'same', text })),
  ];
  // Números de línea.
  let ln = 1;
  let rn = 1;
  for (const op of ops) {
    if (op.type === 'same') {
      op.oldNo = ln++;
      op.newNo = rn++;
    } else if (op.type === 'del') op.oldNo = ln++;
    else op.newNo = rn++;
  }
  return ops;
}

// Agrupa en bloques con `context` líneas alrededor de cada cambio.
export function toHunks(ops, context = 3) {
  const changed = ops.map((op, i) => (op.type !== 'same' ? i : -1)).filter((i) => i >= 0);
  if (changed.length === 0) return [];
  const hunks = [];
  let current = null;
  for (const idx of changed) {
    const from = Math.max(0, idx - context);
    const to = Math.min(ops.length - 1, idx + context);
    if (current && from <= current.to + 1) current.to = Math.max(current.to, to);
    else {
      current = { from, to };
      hunks.push(current);
    }
  }
  return hunks.map((h) => ({ ...h, lines: ops.slice(h.from, h.to + 1) }));
}

export function diffStats(ops) {
  let added = 0;
  let removed = 0;
  for (const op of ops) {
    if (op.type === 'add') added++;
    else if (op.type === 'del') removed++;
  }
  return { added, removed };
}
