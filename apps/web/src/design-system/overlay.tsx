import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';
import { IconButton } from './Button';
import { Heading } from './typography';
import { Inline } from './layout';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Esc to close, scroll lock, focus trap + restore. Shared by Modal and Sheet. */
function useOverlay(open: boolean, onClose: (() => void) | undefined, ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const first = node?.querySelector<HTMLElement>('[data-autofocus]') ?? node?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? node)?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && onClose) {
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Tab' && node) {
        const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)];
        if (items.length === 0) return;
        const a = items[0]!;
        const z = items[items.length - 1]!;
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          z.focus();
        } else if (!e.shiftKey && document.activeElement === z) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.({ preventScroll: true });
    };
  }, [open, onClose, ref]);
}

interface OverlayProps {
  open: boolean;
  onClose?: () => void;
  title: string;
  children: ReactNode;
  /** hide the title visually but keep it for screen readers */
  hideTitle?: boolean;
  footer?: ReactNode;
  testId?: string;
  /** blocks closing via backdrop/escape (e.g. mandatory discard) */
  dismissible?: boolean;
}

function Portal({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}

/** Centered dialog. */
export function Modal({ open, onClose, title, children, footer, hideTitle, testId, dismissible = true, size = 'md' }: OverlayProps & { /** `lg` for long reading content (e.g. How to play) */ size?: 'md' | 'lg' }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useOverlay(open, dismissible ? onClose : undefined, ref);
  if (!open) return null;
  return (
    <Portal>
      <div className="fixed inset-0 z-modal flex items-end justify-center p-0 sm:items-center sm:p-4">
        <div className="absolute inset-0 bg-black/70" onClick={dismissible ? onClose : undefined} aria-hidden />
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          data-testid={testId}
          className={cx('anim-pop px-frame relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-lg bg-surface sm:rounded-lg', size === 'lg' ? 'max-w-2xl' : 'max-w-md')}
        >
          <Inline justify="between" px={4} py={3} className="border-b-2 border-line">
            <Heading level={3} id={titleId} tone="primary" className={hideTitle ? 'sr-only' : undefined}>
              {title}
            </Heading>
            {onClose && dismissible ? <IconButton icon="close" label="Close" variant="ghost" onClick={onClose} /> : null}
          </Inline>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
          {footer ? <div className="safe-bottom border-t-2 border-line p-4">{footer}</div> : null}
        </div>
      </div>
    </Portal>
  );
}

/** Edge-attached panel: bottom sheet by default (mobile), `side="right"` for a drawer. */
export function Sheet({ open, onClose, title, children, footer, side = 'bottom', testId, height = 'auto' }: OverlayProps & { side?: 'bottom' | 'right'; height?: 'auto' | 'tall' }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useOverlay(open, onClose, ref);
  if (!open) return null;
  return (
    <Portal>
      <div className="fixed inset-0 z-sheet">
        <div className="absolute inset-0 bg-black/60" onClick={onClose} aria-hidden />
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          data-testid={testId}
          className={cx(
            'px-frame absolute flex flex-col bg-surface',
            side === 'bottom' && 'anim-slide-up inset-x-0 bottom-0 max-h-[88dvh] rounded-t-lg',
            side === 'bottom' && height === 'tall' && 'h-[88dvh]',
            side === 'right' && 'anim-slide-right inset-y-0 right-0 w-full max-w-sm',
          )}
        >
          {side === 'bottom' ? <div className="mx-auto mt-2 h-1 w-10 bg-line" aria-hidden /> : null}
          <Inline justify="between" px={4} py={3} className="border-b-2 border-line">
            <Heading level={3} id={titleId} tone="primary">
              {title}
            </Heading>
            <IconButton icon="close" label="Close" variant="ghost" onClick={onClose} />
          </Inline>
          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
          {footer ? <div className="safe-bottom border-t-2 border-line p-3">{footer}</div> : null}
        </div>
      </div>
    </Portal>
  );
}
