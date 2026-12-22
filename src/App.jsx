// Componente raíz: compone barra lateral, cabecera, chat y compositor.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSettings, useProviderStatus } from './hooks/useSettings.js';
import { useConversations } from './hooks/useConversations.js';
import { useChat } from './hooks/useChat.js';
import { Sidebar } from './components/Sidebar.jsx';
import { ChatView } from './components/ChatView.jsx';
import { InputBar } from './components/InputBar.jsx';
import { EmptyState } from './components/EmptyState.jsx';
import { SettingsPanel } from './components/SettingsPanel.jsx';
import { ApprovalModal } from './components/ApprovalModal.jsx';
import { ConfirmDialog, Dropdown, ToastProvider, useToast } from './components/ui.jsx';
import { genId, slimForSend } from './lib/chat.js';
import { formatCost, formatTokens } from './lib/models.js';
import {
  IconCompress,
  IconDownload,
  IconFolder,
  IconFolderOpen,
  IconMore,
  IconPencil,
  IconPlus,
  IconSidebar,
  IconTrash,
  IconX,
} from './lib/icons.jsx';

const SUMMARY_PROMPT =
  'Resume esta conversación para poder continuarla en un chat nuevo. Incluye: el objetivo del usuario, las decisiones tomadas, ' +
  'el estado actual del trabajo (archivos tocados y cambios), los problemas pendientes y los próximos pasos. Sé conciso pero no ' +
  'omitas detalles técnicos importantes (nombres de archivos, funciones, comandos, errores). Responde solo con el resumen.';

function basename(p) {
  return (p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
}

function lastProviderOf(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant' && (messages[i].model === 'claude' || messages[i].model === 'deepseek')) return messages[i].model;
  }
  return null;
}

function FolderChip({ folder, onPick, onClear }) {
  if (!folder) {
    return (
      <button
        onClick={onPick}
        className="no-drag flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] text-ink-400 transition-colors hover:bg-white/[0.05] hover:text-ink-200"
        title="Elegir la carpeta del proyecto"
      >
        <IconFolder size={14} />
        Sin carpeta
      </button>
    );
  }
  return (
    <div className="no-drag">
      <Dropdown
        trigger={({ toggle, open }) => (
          <button
            onClick={toggle}
            className={`flex h-7 max-w-[260px] items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] transition-colors ${
              open ? 'border-white/[0.12] bg-white/[0.06] text-ink-100' : 'border-white/[0.07] text-ink-300 hover:bg-white/[0.05] hover:text-ink-100'
            }`}
            title={folder}
          >
            <IconFolder size={14} className="flex-shrink-0" />
            <span className="truncate">{basename(folder)}</span>
          </button>
        )}
      >
        {({ close }) => (
          <>
            <div className="max-w-[320px] truncate px-2.5 pb-1.5 pt-1 font-mono text-[11.5px] text-ink-500" title={folder}>
              {folder}
            </div>
            <button
              className="menu-item"
              onClick={() => {
                close();
                window.api.openPath(folder);
              }}
            >
              <IconFolderOpen size={14} /> Abrir en el Explorador
            </button>
            <button
              className="menu-item"
              onClick={() => {
                close();
                onPick();
              }}
            >
              <IconFolder size={14} /> Cambiar carpeta…
            </button>
            <button
              className="menu-item"
              onClick={() => {
                close();
                onClear();
              }}
            >
              <IconX size={14} /> Quitar carpeta
            </button>
          </>
        )}
      </Dropdown>
    </div>
  );
}

// Consumo acumulado de la conversación (suma de todas las respuestas).
// discarded: lo gastado en respuestas que se editaron o regeneraron.
function conversationTotals(messages, discarded) {
  let input = discarded?.input || 0;
  let output = discarded?.output || 0;
  let cost = discarded?.cost || 0;
  let subscriptionCost = 0;
  let priced = 0;
  let count = 0;
  for (const m of messages) {
    const u = m.role === 'assistant' ? m.usage : null;
    if (!u) continue;
    count++;
    input += u.inputTokens || 0;
    output += u.outputTokens || 0;
    if (typeof u.costUsd === 'number') {
      priced++;
      if (m.billing === 'subscription') subscriptionCost += u.costUsd;
      else cost += u.costUsd;
    }
  }
  if (!count && !cost) return null;
  const title = [
    `Total de esta conversación (${count} respuesta${count === 1 ? '' : 's'}):`,
    `Entrada: ${input.toLocaleString('es')} tokens`,
    `Salida: ${output.toLocaleString('es')} tokens`,
    cost ? `Costo de API: $${cost.toFixed(4)}` : null,
    discarded?.cost ? `(incluye $${discarded.cost.toFixed(4)} de respuestas descartadas al editar o regenerar)` : null,
    subscriptionCost ? `Claude Code con suscripción (equivalente en API): $${subscriptionCost.toFixed(4)}` : null,
    priced < count ? 'Algunas respuestas no tienen costo conocido.' : null,
  ]
    .filter(Boolean)
    .join('\n');
  const label = `${formatTokens(input + output)} tokens${cost ? ` · ${formatCost(cost)}` : ''}`;
  return { label, title };
}

function AppInner() {
  const toast = useToast();
  const { settings, update } = useSettings();
  const { status, checking, refresh: refreshStatus } = useProviderStatus(settings);
  const convs = useConversations();

  const [provider, setProvider] = useState('deepseek');
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem('sidebar') !== 'closed');
  const [settingsState, setSettingsState] = useState({ open: false, tab: 'general' });
  const [approvals, setApprovals] = useState([]);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [renamingTitle, setRenamingTitle] = useState(null);
  const [compacting, setCompacting] = useState(false);
  const inputRef = useRef(null);
  const sidebarRef = useRef(null);

  const notifyError = useCallback((msg) => toast(msg, { type: 'error' }), [toast]);

  const chat = useChat({
    conversationId: convs.currentId,
    defaultFolder: settings?.lastProjectFolder || null,
    onSaved: convs.upsert,
    onError: notifyError,
  });

  const safeUpdate = useCallback(
    async (key, value) => {
      try {
        return await update(key, value);
      } catch (err) {
        notifyError(`No se pudo guardar el ajuste: ${err.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`);
        return null;
      }
    },
    [update, notifyError]
  );

  useEffect(() => {
    localStorage.setItem('sidebar', sidebarOpen ? 'open' : 'closed');
  }, [sidebarOpen]);

  // Al abrir una conversación se continúa con el último modelo que respondió.
  const providerInitFor = useRef(null);
  useEffect(() => {
    if (!settings || chat.loading || chat.loadedId !== convs.currentId || providerInitFor.current === convs.currentId) return;
    providerInitFor.current = convs.currentId;
    setProvider(lastProviderOf(chat.messages) || settings.defaultModel || 'deepseek');
  }, [settings, chat.loading, chat.loadedId, chat.messages, convs.currentId]);

  // Aprobaciones pedidas por el backend.
  useEffect(() => {
    const offReq = window.api.onApprovalRequest((req) => setApprovals((q) => [...q, req]));
    const offCancel = window.api.onApprovalCancel(({ id }) => setApprovals((q) => q.filter((r) => r.id !== id)));
    return () => {
      offReq();
      offCancel();
    };
  }, []);

  const setAllowAll = chat.setAllowAll;
  const resolveApproval = useCallback(
    (id, decision) => {
      setApprovals((q) => q.filter((r) => r.id !== id));
      window.api.resolveApproval(id, decision);
      // "Permitir siempre en este chat" queda guardado en la conversación.
      if (decision?.approved && decision?.always) setAllowAll(true);
    },
    [setAllowAll]
  );

  const openSettings = useCallback((tab = 'general') => setSettingsState({ open: true, tab }), []);

  const newConversation = useCallback(() => {
    convs.createDraft();
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [convs]);

  const send = useCallback(
    ({ text, attachments }) => {
      if (provider === 'deepseek' && status?.deepseek && !status.deepseek.configured) {
        toast('Añade tu API key de DeepSeek para empezar.', { type: 'error' });
        openSettings('deepseek');
        return false;
      }
      return chat.send({ text, attachments, provider });
    },
    [chat, provider, status, toast, openSettings]
  );

  const onEdit = useCallback(
    (index, text) => {
      const original = chat.messages[index];
      chat.send({ text, attachments: original?.attachments || [], provider, editIndex: index });
    },
    [chat, provider]
  );

  const onRegenerate = useCallback(
    (p) => {
      setProvider(p);
      chat.regenerate(p);
    },
    [chat]
  );

  const onContinue = useCallback(() => {
    const last = chat.messages[chat.messages.length - 1];
    if (last?.model) setProvider(last.model);
    chat.continueLast();
  }, [chat]);

  const pickFolder = useCallback(async () => {
    const folder = await window.api.pickFolder(chat.meta.projectFolder);
    if (folder) chat.setProjectFolder(folder);
  }, [chat]);

  const exportConversation = useCallback(
    async (id) => {
      const r = await window.api.exportConversation(id);
      if (r?.ok) toast('Conversación exportada.', { type: 'success' });
      else if (r && !r.canceled) notifyError(r.error || 'No se pudo exportar.');
    },
    [toast, notifyError]
  );

  const compact = useCallback(async () => {
    if (chat.isStreaming || compacting || chat.messages.length < 2) return;
    setCompacting(true);
    try {
      const messages = [...slimForSend(chat.messages), { role: 'user', content: SUMMARY_PROMPT }];
      const r = await window.api.summarize({ provider, messages });
      if (!r?.text) {
        notifyError(`No se pudo resumir la conversación${r?.error ? `: ${r.error}` : '.'}`);
        return;
      }
      const title = chat.meta.title || 'Conversación';
      const now = Date.now();
      await convs.createWith({
        title: `${title} (continuación)`,
        customTitle: true,
        projectFolder: chat.meta.projectFolder || null,
        messages: [
          { id: genId(), role: 'user', content: `Este es el resumen de nuestra conversación anterior («${title}»):\n\n${r.text}`, createdAt: now },
          {
            id: genId(),
            role: 'assistant',
            model: provider,
            content: 'Perfecto, tengo el contexto de la conversación anterior. ¿Cómo seguimos?',
            blocks: [{ type: 'text', text: 'Perfecto, tengo el contexto de la conversación anterior. ¿Cómo seguimos?' }],
            createdAt: now,
          },
        ],
      });
      toast('Conversación compactada en un chat nuevo.', { type: 'success' });
    } catch (err) {
      notifyError(err.message || String(err));
    } finally {
      setCompacting(false);
    }
  }, [chat, compacting, provider, convs, toast, notifyError]);

  const deleteConversation = useCallback(
    async (conv) => {
      setConfirmDelete(null);
      try {
        await convs.remove(conv.id);
      } catch (err) {
        notifyError(`No se pudo eliminar: ${err.message}`);
      }
    },
    [convs, notifyError]
  );

  const renameCurrent = useCallback(
    async (title) => {
      setRenamingTitle(null);
      const clean = (title || '').trim();
      if (!clean || clean === chat.meta.title) return;
      chat.markRenamed(clean);
      if (convs.isSaved(convs.currentId)) await convs.rename(convs.currentId, clean);
    },
    [chat, convs]
  );

  // Atajos de teclado globales.
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented) return;
      const mod = e.ctrlKey || e.metaKey;
      const modalOpen = settingsState.open || approvals.length > 0 || !!confirmDelete;
      if (e.key === 'Escape' && chat.isStreaming && !modalOpen) {
        e.preventDefault();
        chat.stop();
        return;
      }
      if (!mod || modalOpen) return;
      const k = e.key.toLowerCase();
      if (k === 'n' && !e.shiftKey) {
        e.preventDefault();
        newConversation();
      } else if (k === 'b') {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (k === 'k') {
        e.preventDefault();
        setSidebarOpen(true);
        requestAnimationFrame(() => sidebarRef.current?.focusSearch());
      } else if (k === ',') {
        e.preventDefault();
        openSettings();
      } else if (k === 'm' && e.shiftKey) {
        e.preventDefault();
        setProvider((p) => (p === 'claude' ? 'deepseek' : 'claude'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chat, settingsState.open, approvals.length, confirmDelete, newConversation, openSettings]);

  // Soltar imágenes en cualquier parte de la ventana.
  useEffect(() => {
    const over = (e) => e.preventDefault();
    const drop = (e) => {
      e.preventDefault();
      if (e.dataTransfer?.files?.length) inputRef.current?.addFiles(e.dataTransfer.files);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);

  if (!settings || !convs.loaded) {
    return <div className="drag h-full bg-ink-950" />;
  }

  const lastUsage = [...chat.messages].reverse().find((m) => m.role === 'assistant' && m.usage)?.usage;
  const totals = conversationTotals(chat.messages, chat.meta.discarded);
  const isEmpty = !chat.loading && chat.messages.length === 0;
  const title = chat.meta.title || 'Nueva conversación';

  return (
    <div className="flex h-full bg-ink-950 text-ink-100">
      {sidebarOpen && (
        <Sidebar
          ref={sidebarRef}
          list={convs.list}
          currentId={convs.currentId}
          onSelect={convs.select}
          onNew={newConversation}
          onRename={async (id, t) => {
            await convs.rename(id, t);
            if (id === convs.currentId) chat.markRenamed(t);
          }}
          onTogglePin={convs.togglePin}
          onExport={exportConversation}
          onDelete={setConfirmDelete}
          onOpenSettings={openSettings}
          onCollapse={() => setSidebarOpen(false)}
        />
      )}

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="drag flex h-11 flex-shrink-0 items-center gap-1.5 border-b border-white/[0.04] pl-3 pr-[150px]">
          {!sidebarOpen && (
            <>
              <button className="no-drag icon-btn" onClick={() => setSidebarOpen(true)} title="Mostrar barra lateral (Ctrl+B)" aria-label="Mostrar barra lateral">
                <IconSidebar size={17} />
              </button>
              <button className="no-drag icon-btn" onClick={newConversation} title="Nueva conversación (Ctrl+N)" aria-label="Nueva conversación">
                <IconPlus size={17} />
              </button>
            </>
          )}
          {renamingTitle !== null ? (
            <input
              autoFocus
              value={renamingTitle}
              onChange={(e) => setRenamingTitle(e.target.value)}
              onBlur={() => renameCurrent(renamingTitle)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') renameCurrent(renamingTitle);
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setRenamingTitle(null);
                }
              }}
              className="no-drag input ml-1 h-7 max-w-[360px] py-0"
            />
          ) : (
            <button
              className="no-drag ml-1 min-w-0 max-w-[420px] truncate rounded-lg px-2 py-1 text-[13.5px] font-medium text-ink-200 transition-colors hover:bg-white/[0.04]"
              onDoubleClick={() => setRenamingTitle(chat.meta.title || '')}
              title="Doble clic para renombrar"
            >
              {title}
            </button>
          )}
          <div className="ml-1 flex items-center gap-1">
            {totals && (
              <span className="no-drag cursor-default rounded-md px-1.5 py-0.5 text-[11.5px] text-ink-500" title={totals.title}>
                {totals.label}
              </span>
            )}
            <FolderChip folder={chat.meta.projectFolder} onPick={pickFolder} onClear={() => chat.setProjectFolder(null)} />
            {chat.messages.length > 0 && (
              <div className="no-drag">
                <Dropdown
                  trigger={({ toggle }) => (
                    <button className="icon-btn h-7 w-7" onClick={toggle} aria-label="Opciones de la conversación" title="Opciones">
                      <IconMore size={15} />
                    </button>
                  )}
                >
                  {({ close }) => (
                    <>
                      <button
                        className="menu-item"
                        onClick={() => {
                          close();
                          setRenamingTitle(chat.meta.title || '');
                        }}
                      >
                        <IconPencil size={14} /> Renombrar
                      </button>
                      <button
                        className="menu-item"
                        disabled={chat.isStreaming || compacting}
                        onClick={() => {
                          close();
                          compact();
                        }}
                      >
                        <IconCompress size={14} /> Compactar en un chat nuevo
                      </button>
                      <button
                        className="menu-item"
                        disabled={!convs.isSaved(convs.currentId)}
                        onClick={() => {
                          close();
                          exportConversation(convs.currentId);
                        }}
                      >
                        <IconDownload size={14} /> Exportar a Markdown
                      </button>
                      <div className="my-1 h-px bg-white/[0.06]" />
                      <button
                        className="menu-item text-red-300 hover:bg-red-500/10"
                        onClick={() => {
                          close();
                          const conv = convs.list.find((c) => c.id === convs.currentId);
                          if (conv) setConfirmDelete(conv);
                        }}
                      >
                        <IconTrash size={14} /> Eliminar
                      </button>
                    </>
                  )}
                </Dropdown>
              </div>
            )}
          </div>
        </header>

        {compacting && (
          <div className="flex items-center justify-center gap-2 border-b border-white/[0.04] bg-white/[0.02] py-1.5 text-[12.5px] text-ink-400">
            <span className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-ink-500 border-t-transparent" />
            Resumiendo la conversación…
          </div>
        )}

        {isEmpty ? (
          <EmptyState
            status={status}
            projectFolder={chat.meta.projectFolder}
            onPickFolder={pickFolder}
            onSuggestion={(t) => inputRef.current?.setText(t)}
            onOpenSettings={openSettings}
          />
        ) : (
          <ChatView
            messages={chat.messages}
            streaming={chat.streaming}
            projectFolder={chat.meta.projectFolder}
            onEdit={onEdit}
            onRegenerate={onRegenerate}
            onContinue={onContinue}
            onOpenSettings={() => openSettings(provider === 'claude' ? 'claude' : 'deepseek')}
          />
        )}

        <InputBar
          ref={inputRef}
          provider={provider}
          onProviderChange={setProvider}
          settings={settings}
          onSetting={safeUpdate}
          streaming={chat.isStreaming}
          disabled={chat.loading}
          onSend={send}
          onStop={chat.stop}
          usage={lastUsage}
          onOpenSettings={openSettings}
          onError={notifyError}
          allowAll={chat.meta.allowAll}
          onAllowAllChange={chat.setAllowAll}
        />
      </main>

      <SettingsPanel
        open={settingsState.open}
        initialTab={settingsState.tab}
        onClose={() => {
          setSettingsState((s) => ({ ...s, open: false }));
          refreshStatus();
        }}
        settings={settings}
        update={safeUpdate}
        status={status}
        checking={checking}
        refreshStatus={refreshStatus}
        toast={toast}
      />

      <ApprovalModal queue={approvals} onResolve={resolveApproval} />

      <ConfirmDialog
        open={!!confirmDelete}
        title="¿Eliminar la conversación?"
        message={confirmDelete ? `«${confirmDelete.title}» se eliminará de forma permanente.` : ''}
        confirmLabel="Eliminar"
        danger
        onConfirm={() => deleteConversation(confirmDelete)}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppInner />
    </ToastProvider>
  );
}
