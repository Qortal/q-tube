// The rows Notifications shows while its notes are read, on its page and in the list under the bell
// (there also while the list's file comes). In the main file, so both show the same ones.
import { Skeleton } from './ui';

const WAIT = ['58%', '74%', '46%', '66%', '52%'];

/** Rows while the notes are read: `rows` of them (five on the page). */
export function Waiting({ rows = WAIT.length }: { rows?: number }) {
  return (
    <ul className="note-list" role="status" aria-label="Loading">
      {WAIT.slice(0, rows).map((w) => (
        <li key={w} className="note-item">
          <div className="note-row">
            <Skeleton w={40} h={40} r={20} />
            <span className="note-main">
              <Skeleton w={w} h={13} />
              <Skeleton w="34%" h={11} />
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}
