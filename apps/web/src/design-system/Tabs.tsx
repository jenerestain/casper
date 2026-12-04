import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './cx';

export interface TabDef {
  id: string;
  label: ReactNode;
  badge?: ReactNode;
  content: ReactNode;
}

/** Accessible tab list (roving tabindex + arrow keys). Touch targets are 44px high. */
export function Tabs({ tabs, value, onChange, defaultValue, className, panelClassName, keepMounted }: { tabs: TabDef[]; value?: string; onChange?: (id: string) => void; defaultValue?: string; className?: string; panelClassName?: string; keepMounted?: boolean }) {
  const uid = useId();
  const [inner, setInner] = useState(defaultValue ?? tabs[0]?.id ?? '');
  const current = value ?? inner;
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const select = (id: string) => {
    setInner(id);
    onChange?.(id);
  };
  const onKey = (e: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === current);
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const n = tabs[(i + dir + tabs.length) % tabs.length]!;
    select(n.id);
    refs.current[n.id]?.focus();
  };
  return (
    <div className={cx('flex min-h-0 flex-col', className)}>
      <div role="tablist" onKeyDown={onKey} className="flex shrink-0 border-b-2 border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            role="tab"
            type="button"
            id={`${uid}-t-${t.id}`}
            aria-selected={t.id === current}
            aria-controls={`${uid}-p-${t.id}`}
            tabIndex={t.id === current ? 0 : -1}
            onClick={() => select(t.id)}
            className={cx(
              'flex min-h-11 flex-1 items-center justify-center gap-2 border-b-4 px-3 font-pixel [font-size:0.65rem]',
              t.id === current ? 'border-primary text-primary' : 'border-transparent text-muted',
            )}
          >
            {t.label}
            {t.badge ? <span className="rounded-full bg-danger px-1.5 text-2xs font-bold leading-4 text-on-primary">{t.badge}</span> : null}
          </button>
        ))}
      </div>
      {tabs.map((t) =>
        t.id === current || keepMounted ? (
          <div key={t.id} role="tabpanel" id={`${uid}-p-${t.id}`} aria-labelledby={`${uid}-t-${t.id}`} hidden={t.id !== current} className={cx('min-h-0 flex-1', panelClassName)}>
            {t.content}
          </div>
        ) : null,
      )}
    </div>
  );
}
