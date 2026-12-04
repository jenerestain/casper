import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';
import { Icon } from './icons';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';
export interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}

interface ToastApi {
  show: (message: string, tone?: ToastTone, ms?: number) => void;
  error: (message: string) => void;
  success: (message: string) => void;
  dismiss: (id: number) => void;
}

const Ctx = createContext<ToastApi | null>(null);

const TONE: Record<ToastTone, string> = {
  info: 'border-info text-text',
  success: 'border-success text-text',
  warning: 'border-warning text-text',
  danger: 'border-danger text-text',
};
const ICON = { info: 'info', success: 'check', warning: 'warn', danger: 'warn' } as const;
const ICON_TONE: Record<ToastTone, string> = { info: 'text-info', success: 'text-success', warning: 'text-warning', danger: 'text-danger' };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setItems((xs) => xs.filter((x) => x.id !== id));
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
  }, []);

  const show = useCallback(
    (message: string, tone: ToastTone = 'info', ms = 4000) => {
      const id = ++seq.current;
      setItems((xs) => [...xs.filter((x) => x.message !== message).slice(-2), { id, tone, message }]);
      timers.current.set(id, setTimeout(() => dismiss(id), ms));
    },
    [dismiss],
  );

  useEffect(() => {
    const t = timers.current;
    return () => t.forEach(clearTimeout);
  }, []);

  const api = useMemo<ToastApi>(() => ({ show, dismiss, error: (m) => show(m, 'danger', 5000), success: (m) => show(m, 'success') }), [show, dismiss]);

  return (
    <Ctx.Provider value={api}>
      {children}
      {typeof document !== 'undefined'
        ? createPortal(<ToastViewport items={items} onDismiss={dismiss} />, document.body)
        : null}
    </Ctx.Provider>
  );
}

export function ToastViewport({ items, onDismiss }: { items: ToastItem[]; onDismiss: (id: number) => void }) {
  return (
    <div aria-live="polite" role="region" aria-label="Notifications" className="pointer-events-none fixed inset-x-0 top-0 z-toast flex flex-col items-center gap-2 p-3 safe-top">
      {items.map((t) => (
        <div key={t.id} role={t.tone === 'danger' ? 'alert' : 'status'} data-testid="toast" data-tone={t.tone} className={cx('anim-pop pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-md border-2 bg-surface-2 p-3 text-sm shadow-pixel', TONE[t.tone])}>
          <Icon name={ICON[t.tone]} size={20} className={ICON_TONE[t.tone]} />
          <span className="min-w-0 flex-1 break-words">{t.message}</span>
          <button type="button" aria-label="Dismiss" onClick={() => onDismiss(t.id)} className="-m-2 flex size-11 items-center justify-center text-muted">
            <Icon name="close" size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function useToast(): ToastApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('useToast must be used inside <ToastProvider>');
  return c;
}
