// Ejecución de comandos para los modelos (PowerShell en Windows) y registro de
// procesos en segundo plano (servidores, juegos, vigilantes…).
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_WIN = process.platform === 'win32';
const DEFAULT_TIMEOUT_S = 600; // 10 min por defecto; 0 = sin límite
const INLINE_OUTPUT_CHARS = 100000; // salida que se devuelve al modelo de una vez
const BACKGROUND_BUFFER_CHARS = 4 * 1024 * 1024;
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]/g;

// ===== Shell =====
let shellCache = null;
function shellInfo() {
  if (shellCache) return shellCache;
  if (!IS_WIN) {
    shellCache = { kind: 'bash', path: process.env.SHELL || '/bin/bash', label: 'bash' };
    return shellCache;
  }
  const pwshCandidates = [
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell', '7-preview', 'pwsh.exe'),
  ];
  const pwsh = pwshCandidates.find((p) => fs.existsSync(p));
  if (pwsh) shellCache = { kind: 'pwsh', path: pwsh, label: 'PowerShell 7 (pwsh)' };
  else {
    const winPs = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    shellCache = { kind: 'powershell', path: fs.existsSync(winPs) ? winPs : 'powershell.exe', label: 'Windows PowerShell 5.1' };
  }
  return shellCache;
}

function logDir() {
  const dir = path.join(os.tmpdir(), 'dualmind-logs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function prelude() {
  return [
    "$ProgressPreference = 'SilentlyContinue'",
    'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}',
    '$OutputEncoding = [System.Text.Encoding]::UTF8',
    'try { chcp 65001 > $null } catch {}',
  ].join('\n');
}

// Construye la invocación. Los scripts largos van a un .ps1 temporal (la línea
// de comandos de Windows tiene un límite de ~32K caracteres).
function buildInvocation(command) {
  const sh = shellInfo();
  if (sh.kind === 'bash') return { file: sh.path, args: ['-lc', command], cleanup: null };
  const script = `${prelude()}\n${command}\nif ($LASTEXITCODE) { exit $LASTEXITCODE }`;
  const base = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  if (encoded.length < 24000) return { file: sh.path, args: [...base, '-EncodedCommand', encoded], cleanup: null };
  const tmp = path.join(logDir(), `script-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.ps1`);
  fs.writeFileSync(tmp, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(script, 'utf-8')]));
  return { file: sh.path, args: [...base, '-File', tmp], cleanup: () => fs.rm(tmp, { force: true }, () => {}) };
}

function childEnv() {
  return {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    TERM: 'dumb',
    ELECTRON_RUN_AS_NODE: undefined,
  };
}

function killTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (IS_WIN && child.pid) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

// Limpia la salida para el modelo: sin colores ANSI y sin barras de progreso
// reescritas con \r.
function cleanOutput(text) {
  return text
    .replace(ANSI_RE, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (line.includes('\r') ? line.split('\r').filter(Boolean).pop() || '' : line))
    .join('\n');
}

function saveLog(prefix, text) {
  const file = path.join(logDir(), `${prefix}-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
  fs.writeFileSync(file, text, 'utf-8');
  return file;
}

// Recorta salidas enormes: principio + final, y el log completo en un archivo.
function forModel(text, prefix = 'cmd') {
  const clean = cleanOutput(text);
  if (clean.length <= INLINE_OUTPUT_CHARS) return { text: clean, logFile: null };
  const logFile = saveLog(prefix, clean);
  const head = clean.slice(0, 20000);
  const tail = clean.slice(-(INLINE_OUTPUT_CHARS - 20000));
  return {
    text: `${head}\n\n… [${(clean.length - head.length - tail.length).toLocaleString('es')} caracteres omitidos. Salida completa en: ${logFile} — léela con read_file si la necesitas] …\n\n${tail}`,
    logFile,
  };
}

function abortError() {
  const err = new Error('Cancelado por el usuario');
  err.name = 'AbortError';
  return err;
}

// ===== Primer plano =====
function runCommand({ command, cwd, timeoutSeconds, signal, onOutput }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const inv = buildInvocation(command);
    const started = Date.now();
    let child;
    try {
      child = spawn(inv.file, inv.args, { cwd, env: childEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: !IS_WIN });
    } catch (err) {
      inv.cleanup?.();
      return reject(new Error(`No se pudo iniciar el shell: ${err.message}`));
    }
    let output = '';
    let timedOut = false;
    let aborted = false;
    const onData = (d) => {
      const s = d.toString('utf-8');
      output += s;
      onOutput?.(s);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);

    const limit = timeoutSeconds === 0 ? 0 : (Number(timeoutSeconds) > 0 ? Number(timeoutSeconds) : DEFAULT_TIMEOUT_S) * 1000;
    const timer = limit
      ? setTimeout(() => {
          timedOut = true;
          killTree(child);
        }, limit)
      : null;
    const onAbort = () => {
      aborted = true;
      killTree(child);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    child.on('error', (err) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      inv.cleanup?.();
      reject(new Error(`Error al ejecutar el comando: ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      inv.cleanup?.();
      if (aborted) return reject(abortError());
      resolve({ exitCode: code, output, timedOut, durationMs: Date.now() - started, timeoutMs: limit });
    });
  });
}

// ===== Segundo plano =====
const processes = new Map();
let nextId = 1;

function startBackground({ command, cwd, waitSeconds = 5 }) {
  return new Promise((resolve, reject) => {
    const inv = buildInvocation(command);
    let child;
    try {
      child = spawn(inv.file, inv.args, { cwd, env: childEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], detached: !IS_WIN });
    } catch (err) {
      inv.cleanup?.();
      return reject(new Error(`No se pudo iniciar el shell: ${err.message}`));
    }
    const id = `p${nextId++}`;
    const logFile = path.join(logDir(), `bg-${id}-${Date.now()}.log`);
    const log = fs.createWriteStream(logFile, { flags: 'a' });
    const proc = { id, command, cwd, child, pid: child.pid, output: '', readPos: 0, dropped: 0, startedAt: Date.now(), exitCode: null, endedAt: null, logFile };
    processes.set(id, proc);
    const onData = (d) => {
      const s = d.toString('utf-8');
      log.write(s);
      proc.output += s;
      if (proc.output.length > BACKGROUND_BUFFER_CHARS) {
        const cut = proc.output.length - BACKGROUND_BUFFER_CHARS;
        proc.output = proc.output.slice(cut);
        proc.readPos = Math.max(0, proc.readPos - cut);
        proc.dropped += cut;
      }
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.stdin.on('error', () => {});
    child.on('error', (err) => {
      proc.output += `\n[error] ${err.message}\n`;
      proc.exitCode = -1;
      proc.endedAt = Date.now();
    });
    child.on('close', (code) => {
      proc.exitCode = code ?? -1;
      proc.endedAt = Date.now();
      log.end();
      inv.cleanup?.();
    });
    const wait = Math.max(0, Math.min(Number(waitSeconds) || 0, 120)) * 1000;
    const done = () => resolve(proc);
    if (!wait) return done();
    const t = setTimeout(done, wait);
    child.once('close', () => {
      clearTimeout(t);
      setTimeout(done, 50);
    });
  });
}

function readNew(proc, all = false) {
  const text = all ? proc.output : proc.output.slice(proc.readPos);
  proc.readPos = proc.output.length;
  return text;
}

function statusLine(proc) {
  const secs = Math.round(((proc.endedAt || Date.now()) - proc.startedAt) / 1000);
  if (proc.endedAt && proc.stopped) return `Proceso ${proc.id} (PID ${proc.pid}) detenido tras ${secs} s.`;
  return proc.endedAt
    ? `Proceso ${proc.id} (PID ${proc.pid}) terminó con código ${proc.exitCode} tras ${secs} s.`
    : `Proceso ${proc.id} (PID ${proc.pid}) sigue en ejecución (${secs} s).`;
}

function getProcess(id) {
  const proc = processes.get(String(id || '').trim());
  if (!proc) {
    const known = [...processes.keys()];
    throw new Error(`No existe el proceso "${id}". ${known.length ? `Procesos conocidos: ${known.join(', ')}` : 'No hay procesos en segundo plano.'}`);
  }
  return proc;
}

function listProcesses() {
  if (processes.size === 0) return 'No hay procesos en segundo plano.';
  return [...processes.values()]
    .map((p) => `${p.id}  ${p.endedAt ? `terminado (código ${p.exitCode})` : 'en ejecución'}  PID ${p.pid}  ·  ${p.command.slice(0, 160).replace(/\s+/g, ' ')}  ·  log: ${p.logFile}`)
    .join('\n');
}

async function waitForOutput(proc, seconds, signal) {
  const until = Date.now() + Math.max(0, Math.min(Number(seconds) || 0, 600)) * 1000;
  while (Date.now() < until && !proc.endedAt && proc.output.length === proc.readPos) {
    if (signal?.aborted) throw abortError();
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function waitForExit(proc, seconds, signal) {
  const until = Date.now() + Math.max(0, Math.min(Number(seconds) || 0, 600)) * 1000;
  while (Date.now() < until && !proc.endedAt) {
    if (signal?.aborted) throw abortError();
    await new Promise((r) => setTimeout(r, 150));
  }
}

function stopProcess(proc) {
  if (proc.endedAt) return;
  proc.stopped = true;
  killTree(proc.child);
}

function sendInput(proc, text) {
  if (proc.endedAt) throw new Error(`El proceso ${proc.id} ya terminó.`);
  if (!proc.child.stdin.writable) throw new Error('El proceso no acepta entrada.');
  proc.child.stdin.write(text);
}

function killAll() {
  for (const proc of processes.values()) stopProcess(proc);
}

module.exports = {
  shellInfo,
  runCommand,
  startBackground,
  readNew,
  statusLine,
  getProcess,
  listProcesses,
  waitForOutput,
  waitForExit,
  stopProcess,
  sendInput,
  killAll,
  forModel,
  cleanOutput,
  DEFAULT_TIMEOUT_S,
};
