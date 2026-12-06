import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { cx } from './cx';
import { Text } from './typography';

const FIELD_BASE =
  'block w-full min-h-11 rounded-md border-2 border-line bg-bg px-3 py-2 text-base text-text placeholder:text-faint ' +
  'focus:border-accent aria-[invalid=true]:border-danger disabled:opacity-60';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function Input({ className, invalid, ...rest }, ref) {
  // text-base (16px) also prevents iOS Safari zooming into the field on focus
  return <input ref={ref} aria-invalid={invalid || undefined} className={cx(FIELD_BASE, className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, ...rest }, ref) {
  return <select ref={ref} className={cx(FIELD_BASE, 'appearance-none pr-8', className)} {...rest} />;
});

/** Labelled pixel checkbox; the whole row is the 44px touch target. `hint` explains the effect. */
export const Checkbox = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string; hint?: string }>(function Checkbox({ label, hint, className, id, ...rest }, ref) {
  const auto = useId();
  const cid = id ?? auto;
  return (
    <label htmlFor={cid} className={cx('flex min-h-11 cursor-pointer items-start gap-3 rounded-md py-2', className)}>
      <input ref={ref} id={cid} type="checkbox" aria-describedby={hint ? `${cid}-hint` : undefined} className="mt-0.5 size-6 shrink-0 cursor-pointer accent-[var(--color-accent)]" {...rest} />
      <span className="flex flex-col gap-0.5">
        <Text size="sm" weight="bold">{label}</Text>
        {hint ? <Text size="2xs" tone="muted" id={`${cid}-hint`}>{hint}</Text> : null}
      </span>
    </label>
  );
});

export interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  children: (a: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
  className?: string;
}

/** Label + control + hint/error with consistent spacing and a11y wiring. */
export function Field({ label, hint, error, children, className }: FieldProps) {
  const id = useId();
  const descId = error || hint ? `${id}-desc` : undefined;
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-xs font-medium text-muted">
        {label}
      </label>
      {children({ id, describedBy: descId, invalid: !!error })}
      {error ? (
        <Text id={descId} size="xs" tone="danger">
          {error}
        </Text>
      ) : hint ? (
        <Text id={descId} size="xs" tone="faint">
          {hint}
        </Text>
      ) : null}
    </div>
  );
}
