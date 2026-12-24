import clsx from 'clsx';
import { CATEGORY_ART, type IconPart } from '../lib/categoryArt';
import { genreIcon } from '../lib/genres';
import '../styles/category-icons.css';

const PART: Record<IconPart[0], string> = {
  B: 'ci-b',
  S: 'ci-s',
  A: 'ci-a',
  a: 'ci-a ci-flat',
  l: 'ci-l',
  e: 'ci-e',
  d: 'ci-d',
  p: 'ci-p',
  D: 'ci-d ci-on',
  P: 'ci-p ci-on',
};

/** A category's or a genre's icon, painted by the look (styles/category-icons.css). */
export function CategoryIcon({
  id,
  className,
}: {
  id: number;
  className?: string;
}) {
  const icon = genreIcon(id);
  return icon ? (
    <svg
      className={clsx('cat-ico', className)}
      viewBox="0 0 24 24"
      aria-hidden
      focusable="false"
    >
      {CATEGORY_ART[icon].map(([part, path], i) => (
        <path key={i} className={PART[part]} d={path} />
      ))}
    </svg>
  ) : null;
}

/** The light in Hub 3.0's icons, once for all of them: it falls on each from the top left. */
export function CategoryLight() {
  const from = {
    gradientUnits: 'userSpaceOnUse',
    x1: 5,
    y1: 2,
    x2: 19,
    y2: 22,
  } as const;
  return (
    <svg
      className="ci-light"
      width="0"
      height="0"
      aria-hidden
      focusable="false"
    >
      <linearGradient id="ci-glass" {...from}>
        <stop className="ci-glass-1" offset="0" />
        <stop className="ci-glass-2" offset="1" />
      </linearGradient>
      <linearGradient id="ci-lamp" {...from}>
        <stop className="ci-lamp-1" offset="0" />
        <stop className="ci-lamp-2" offset="1" />
      </linearGradient>
    </svg>
  );
}
