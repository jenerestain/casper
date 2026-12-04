import type { ReactElement, SVGProps } from 'react';
import { cx } from './cx';

/** 8-bit icons: each row is a string, `#` = filled pixel. Rendered as crisp SVG rects in currentColor. */
const ICONS = {
  chat: ['........', '.######.', '#......#', '#.#.#..#', '#......#', '.######.', '..#.....', '.#......'],
  close: ['........', '.##..##.', '..####..', '...##...', '..####..', '.##..##.', '........', '........'],
  check: ['........', '.......#', '......##', '#....##.', '##..##..', '.####...', '..##....', '........'],
  plus: ['........', '...##...', '...##...', '.######.', '.######.', '...##...', '...##...', '........'],
  minus: ['........', '........', '........', '.######.', '.######.', '........', '........', '........'],
  crown: ['........', '#..#..#.', '###.###.', '#######.', '#######.', '#######.', '.......', '........'],
  star: ['...##...', '...##...', '#######.', '.#####..', '..###...', '.##.##..', '.#...#..', '........'],
  users: ['.##..##.', '####.###', '.##..##.', '#..##..#', '#.####.#', '..#..#..', '........', '........'],
  user: ['..####..', '.######.', '.######.', '..####..', '.######.', '########', '########', '........'],
  wifi: ['........', '.######.', '#......#', '..####..', '.#....#.', '...##...', '...##...', '........'],
  wifioff: ['#.......', '.#.####.', '..#....#', '..####..', '.#.#..#.', '...##...', '...##.#.', '........'],
  back: ['........', '...#....', '..##....', '.#######', '..##....', '...#....', '........', '........'],
  logout: ['.####...', '.#......', '.#...#..', '.#...##.', '.######.', '.#...##.', '.#...#..', '.####...'],
  copy: ['..####..', '..#..#..', '####.#..', '#..###..', '#..#....', '#..#....', '####....', '........'],
  info: ['..####..', '.#....#.', '#..##..#', '#......#', '#..##..#', '#..##..#', '.#....#.', '..####..'],
  warn: ['...##...', '...##...', '..#..#..', '..#..#..', '.#.##.#.', '.#.##.#.', '#......#', '########'],
  hand: ['..#.#...', '..#.#.#.', '#.#.#.#.', '#.#####.', '######..', '.#####..', '..####..', '..###...'],
  gem: ['........', '..####..', '.#.##.#.', '########', '.######.', '..####..', '...##...', '........'],
  bolt: ['....##..', '...##...', '..##....', '.######.', '...##...', '..##....', '.##.....', '........'],
  send: ['........', '##......', '####....', '#######.', '####....', '##......', '........', '........'],
  menu: ['........', '########', '........', '########', '........', '########', '........', '........'],
  skip: ['........', '##..#...', '###.##..', '####.##.', '###.##..', '##..#...', '........', '........'],
  trash: ['..####..', '########', '.######.', '.#.##.#.', '.#.##.#.', '.#.##.#.', '.######.', '........'],
} as const;

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as IconName[];

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  name: IconName;
  /** px size (the grid is 8×8; multiples of 8 stay crisp) */
  size?: 16 | 20 | 24 | 32 | 40;
  title?: string;
}

export function Icon({ name, size = 16, title, className, ...rest }: IconProps) {
  const rows = ICONS[name];
  const rects: ReactElement[] = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '#') rects.push(<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" />);
  });
  return (
    <svg
      viewBox="0 0 8 8"
      width={size}
      height={size}
      fill="currentColor"
      shapeRendering="crispEdges"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      className={cx('inline-block shrink-0', className)}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      {rects}
    </svg>
  );
}

const GEM_SHAPE = ['...oo...', '..ohfo..', '.ohffgo.', 'ohffffgo', '.ohfggo.', '..ofgo..', '...oo...'];

export type GemName = 'white' | 'blue' | 'green' | 'red' | 'black' | 'gold';

const GEM_LABEL: Record<GemName, string> = { white: 'White', blue: 'Blue', green: 'Green', red: 'Red', black: 'Black', gold: 'Gold' };
export const gemLabel = (g: GemName) => GEM_LABEL[g];
export const gemVar = (g: GemName) => `var(--color-gem-${g})`;

/** Pixel gem in one of the six token colours. Colour comes from the design tokens. */
export function GemIcon({ gem, size = 20, className, label }: { gem: GemName; size?: 16 | 20 | 24 | 32 | 40; className?: string; label?: boolean }) {
  const cells: ReactElement[] = [];
  GEM_SHAPE.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const c = row[x];
      if (c === '.') continue;
      const fill = c === 'o' ? '#07050f' : gemVar(gem);
      cells.push(<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={fill} />);
      if (c === 'h') cells.push(<rect key={`h${x}-${y}`} x={x} y={y} width="1" height="1" fill="#fff" opacity="0.5" />);
      if (c === 'g') cells.push(<rect key={`g${x}-${y}`} x={x} y={y} width="1" height="1" fill="#000" opacity="0.28" />);
    }
  });
  return (
    <svg
      viewBox="0 0 8 7"
      width={size}
      height={Math.round((size * 7) / 8)}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label === false ? undefined : GEM_LABEL[gem]}
      aria-hidden={label === false ? true : undefined}
      className={cx('inline-block shrink-0', className)}
      data-gem={gem}
    >
      {cells}
    </svg>
  );
}
