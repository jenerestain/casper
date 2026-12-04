import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cx } from './cx';
import { Spinner } from './feedback';
import { Icon, type IconName } from './icons';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
export type ButtonSize = 'md' | 'lg' | 'sm';

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-on-primary border-primary-strong hover:brightness-110',
  accent: 'bg-accent text-on-primary border-[#3fc79b] hover:brightness-110',
  secondary: 'bg-surface-3 text-text border-line hover:bg-line',
  ghost: 'bg-transparent text-text border-transparent shadow-none! hover:bg-surface-2',
  danger: 'bg-danger text-on-primary border-[#d44a60] hover:brightness-110',
};
// min-h keeps every size at or above the 44px touch target except `sm`, which is only for dense desktop-only toolbars.
const SIZE: Record<ButtonSize, string> = {
  sm: 'min-h-9 px-3 text-xs',
  md: 'min-h-11 px-4 text-sm',
  lg: 'min-h-13 px-6 text-base',
};

/** Button look as a class string, so a real link (`<a>`) can wear it without nesting a button inside it. */
export function buttonClass({ variant = 'primary', size = 'md', block, className }: { variant?: ButtonVariant; size?: ButtonSize; block?: boolean; className?: string } = {}): string {
  return cx(
    'inline-flex select-none items-center justify-center gap-2 rounded-md border-2 font-pixel leading-none shadow-pixel-sm transition-transform no-underline',
    'active:translate-y-0.5 active:shadow-none disabled:cursor-not-allowed disabled:opacity-50 disabled:active:translate-y-0',
    '[font-size:0.7rem] sm:[font-size:0.75rem]',
    VARIANT[variant],
    SIZE[size],
    block && 'w-full',
    className,
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: IconName;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, block, className, disabled, children, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass({ variant, size, block, className })}
      {...rest}
    >
      {loading ? <Spinner size={16} /> : icon ? <Icon name={icon} size={16} /> : null}
      {children}
    </button>
  );
});

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: IconName;
  /** accessible name (required: there is no visible text) */
  label: string;
  variant?: ButtonVariant;
  badge?: ReactNode;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ icon, label, variant = 'secondary', badge, className, type = 'button', ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cx(
        'relative inline-flex size-11 shrink-0 select-none items-center justify-center rounded-md border-2 shadow-pixel-sm active:translate-y-0.5 active:shadow-none disabled:opacity-50',
        VARIANT[variant],
        className,
      )}
      {...rest}
    >
      <Icon name={icon} size={20} />
      {badge ? <span className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full border-2 border-bg bg-danger px-1 text-center text-2xs font-bold leading-4 text-on-primary">{badge}</span> : null}
    </button>
  );
});
