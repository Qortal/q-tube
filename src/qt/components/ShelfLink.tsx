import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from '../lib/router';

/**
 * A row's title that opens the whole row: `to`, its own page (a link, so it can also open in a
 * new tab); `onClick`, the full list in place (Movies and TV Series rows). It goes inside the
 * row's heading. Screen readers hear "<title>, see all" (a text title is given as the name
 * itself: the hidden span alone made browsers read "<title> , see all"). A title too long for
 * its row ends in "…" on one line, the chevron right after it.
 */
export function ShelfLink({
  to,
  onClick,
  children,
}: {
  to?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  const label =
    typeof children === 'string' ? `${children}, see all` : undefined;
  const inner = (
    <>
      <span className="shelf-link-text">{children}</span>
      <span className="sr-only">, see all</span>
      <ChevronRight className="shelf-link-chev" aria-hidden="true" />
    </>
  );
  return to ? (
    <Link to={to} className="shelf-link" aria-label={label}>
      {inner}
    </Link>
  ) : (
    <button
      type="button"
      className="shelf-link"
      onClick={onClick}
      aria-label={label}
    >
      {inner}
    </button>
  );
}
