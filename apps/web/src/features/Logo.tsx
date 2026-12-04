import { cx } from '../design-system';

/** Casper wordmark: a pixel ghost + display type. */
export function Logo({ size = 'md', className }: { size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const px = { sm: 20, md: 28, lg: 56 }[size];
  const text = { sm: 'text-sm', md: 'text-base', lg: 'text-2xl md:text-3xl' }[size];
  return (
    <span className={cx('inline-flex items-center gap-3 text-primary', className)}>
      <svg viewBox="0 0 12 12" width={px} height={px} shapeRendering="crispEdges" aria-hidden>
        <path fill="currentColor" d="M3 1h6v1h1v1h1v8h-1V10H9v1H8v-1H7v1H5v-1H4v1H3v-1H2V3h1z" transform="translate(0 0)" />
        <rect x="4" y="4" width="1" height="2" fill="#110f1d" />
        <rect x="7" y="4" width="1" height="2" fill="#110f1d" />
      </svg>
      <span className={cx('font-pixel', text)}>CASPER</span>
    </span>
  );
}
