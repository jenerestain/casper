import { forwardRef, type InputHTMLAttributes } from 'react';
import { cx } from './cx';

/** Pixel-style range input (native `<input type="range">`, so keyboard + touch + screen readers just work). 44 px tall hit area. */
export const Slider = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>>(function Slider({ className, ...rest }, ref) {
  return <input ref={ref} type="range" className={cx('px-range', className)} {...rest} />;
});
