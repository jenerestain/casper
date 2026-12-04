export type ClassValue = string | false | null | undefined | 0;
/** Join class names, skipping falsy values. */
export function cx(...v: ClassValue[]): string {
  return v.filter(Boolean).join(' ');
}

/** The spacing steps primitives expose (multiples of the 4px base unit). */
export type Space = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 8 | 10 | 12 | 16;

// Static maps so Tailwind can see every class at build time.
export const GAP: Record<Space, string> = { 0: 'gap-0', 1: 'gap-1', 2: 'gap-2', 3: 'gap-3', 4: 'gap-4', 5: 'gap-5', 6: 'gap-6', 8: 'gap-8', 10: 'gap-10', 12: 'gap-12', 16: 'gap-16' };
export const P: Record<Space, string> = { 0: 'p-0', 1: 'p-1', 2: 'p-2', 3: 'p-3', 4: 'p-4', 5: 'p-5', 6: 'p-6', 8: 'p-8', 10: 'p-10', 12: 'p-12', 16: 'p-16' };
export const PX: Record<Space, string> = { 0: 'px-0', 1: 'px-1', 2: 'px-2', 3: 'px-3', 4: 'px-4', 5: 'px-5', 6: 'px-6', 8: 'px-8', 10: 'px-10', 12: 'px-12', 16: 'px-16' };
export const PY: Record<Space, string> = { 0: 'py-0', 1: 'py-1', 2: 'py-2', 3: 'py-3', 4: 'py-4', 5: 'py-5', 6: 'py-6', 8: 'py-8', 10: 'py-10', 12: 'py-12', 16: 'py-16' };
