// Primitivas de UI: Modal, Dropdown, Toasts, Toggle, Segmented.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconAlert, IconCheck, IconInfo, IconX } from '../lib/icons.jsx';

// ===== Modal =====
export function Modal({ open, onClose, children, width = 'max-w-lg', labelledBy, dismissable = true }) {
  useEffect(() => {
    if (!open || !dismissable) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose, dismissable]);

  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-black/60 p-6 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (dismissable && e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className={`flex max-h-[calc(100vh-48px)] w-full ${width} animate-scale-in flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-ink-900 shadow-pop`}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel = 'Confirmar', danger, onConfirm, onCancel }) {
  return (
    <Modal open={open} onClose={onCancel} width="max-w-sm">
      <div className="p-5">
        <h3 className="font-display text-[15px] font-semibold text-ink-100">{title}</h3>
        {message && <p className="mt-2 text-[13px] leading-relaxed text-ink-400">{message}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-white/[0.06] bg-black/10 px-5 py-3">
        <button className="btn-ghost" onClick={onCancel}>
          Cancelar
        </button>
        <button className={danger ? 'btn-danger' : 'btn-primary'} onClick={onConfirm} autoFocus>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

// ===== Dropdown =====
// Menú anclado a un botón, en un portal con posición fija (no lo recortan los
// contenedores con scroll). `align` = left|right, `side` = bottom|top (se
// voltea solo si no cabe).
export function Dropdown({ trigger, children, align = 'left', side = 'bottom', className = '', open: controlled, onOpenChange }) {
  const [internal, setInternal] = useState(false);
  const open = controlled ?? internal;
  const setOpen = useCallback(
    (v) => {
      if (onOpenChange) onOpenChange(v);
      else setInternal(v);
    },
    [onOpenChange]
  );
  const anchorRef = useRef(null);
  const menuRef = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return undefined;
    }
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect();
      const m = menuRef.current;
      if (!a || !m) return;
      const mw = m.offsetWidth;
      const mh = m.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let s = side;
      if (s === 'bottom' && a.bottom + 6 + mh > vh - 8 && a.top - 6 - mh > 8) s = 'top';
      else if (s === 'top' && a.top - 6 - mh < 8 && a.bottom + 6 + mh < vh - 8) s = 'bottom';
      const top = s === 'bottom' ? a.bottom + 6 : a.top - 6 - mh;
      const left = align === 'right' ? a.right - mw : a.left;
      setPos({
        top: Math.max(8, Math.min(top, vh - mh - 8)),
        left: Math.max(8, Math.min(left, vw - mw - 8)),
      });
    };
    place();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    if (ro && menuRef.current) ro.observe(menuRef.current);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, side, align]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (anchorRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onDown);
    };
  }, [open, setOpen]);

  const close = () => setOpen(false);
  return (
    <div ref={anchorRef} className="relative">
      {trigger({ open, toggle: () => setOpen(!open), close })}
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className={`menu fixed ${className}`}
            style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: 'hidden' }}
          >
            {typeof children === 'function' ? children({ close }) : children}
          </div>,
          document.body
        )}
    </div>
  );
}

// ===== Toggle y control segmentado =====
export function Toggle({ checked, onChange, label, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 flex-shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-deepseek' : 'bg-white/15'}`}
    >
      <span
        className={`absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[18px]' : 'translate-x-0.5'}`}
      />
    </button>
  );
}

export function Segmented({ options, value, onChange, size = 'md' }) {
  const pad = size === 'sm' ? 'px-2.5 py-1 text-[12px]' : 'px-3 py-1.5 text-[12.5px]';
  return (
    <div className="inline-flex rounded-lg border border-white/[0.07] bg-black/20 p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          className={`${pad} rounded-md font-medium transition-colors ${
            value === o.id ? 'bg-white/[0.1] text-ink-100 shadow-sm' : 'text-ink-400 hover:text-ink-200'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ===== Toasts =====
const ToastContext = createContext(() => {});

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const toast = useCallback((message, opts = {}) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev.slice(-3), { id, message, type: opts.type || 'info' }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), opts.duration || 3800);
  }, []);
  return (
    <ToastContext.Provider value={toast}>
      {children}
      {createPortal(
        <div className="pointer-events-none fixed bottom-24 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="pointer-events-auto flex max-w-md animate-slide-up items-center gap-2.5 rounded-xl border border-white/[0.08] bg-ink-800/95 px-3.5 py-2.5 text-[13px] text-ink-100 shadow-pop backdrop-blur-xl"
            >
              {t.type === 'error' ? (
                <IconAlert size={15} className="flex-shrink-0 text-red-400" />
              ) : t.type === 'success' ? (
                <IconCheck size={15} className="flex-shrink-0 text-emerald-400" />
              ) : (
                <IconInfo size={15} className="flex-shrink-0 text-ink-400" />
              )}
              <span className="leading-snug">{t.message}</span>
              <button
                className="ml-1 text-ink-500 hover:text-ink-200"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                aria-label="Cerrar"
              >
                <IconX size={13} />
              </button>
            </div>
          ))}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

export function ProviderDot({ provider, size = 8, className = '' }) {
  const color = provider === 'claude' ? '#D97757' : '#4D6BFE';
  return (
    <span
      className={`inline-block flex-shrink-0 rounded-full ${className}`}
      style={{ width: size, height: size, background: color, boxShadow: `0 0 0 3px ${color}22` }}
    />
  );
}

export function LogoMark({ size = 24 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="12" cy="16" r="9" fill="#4D6BFE" />
      <circle cx="20" cy="16" r="9" fill="#D97757" style={{ mixBlendMode: 'screen' }} />
    </svg>
  );
}
