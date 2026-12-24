// "Subtitles: English, French, Chinese (Traditional) and 9 more": a video's subtitle languages in
// one line; "9 more" opens the whole list. Load it with lazy(): it brings the language names with it.
import { useMemo, useState } from 'react';
import { trackLanguages, viewerLanguages } from '../../lib/subtitles/describe';
import { useSubtitleRows } from '../../lib/subtitles/find';
import { subsPrefs } from '../../lib/subtitles/prefs';
import { useSubtitleTarget } from '../../lib/subtitles/target';

/** More than this many languages fold into "… and N more", which opens the whole list. */
const FOLD = 4;
const SHOWN = 3;

/** Uses the player's own search (same query key) and asks for nothing else. Renders nothing without subtitles. */
export default function SubsLine({ video, className }: { video: { name: string; metadataId: string } | null; className?: string }) {
  const { rows } = useSubtitleRows(useSubtitleTarget(video));
  const names = useMemo(() => trackLanguages(rows, viewerLanguages(subsPrefs().tag)), [rows]);
  // Open for one video only: another episode starts folded again.
  const key = video ? `${video.name}/${video.metadataId}` : '';
  const [openFor, setOpenFor] = useState<string | null>(null);
  if (!rows.length) return null;
  // Some nodes list the tracks without their titles: the menu in the player names them.
  if (!names.length) return <p className={className}>Subtitles available</p>;
  if (names.length <= FOLD) return <p className={className}>Subtitles: {names.join(', ')}</p>;
  const open = openFor === key;
  return (
    <p className={className}>
      Subtitles: {open ? `${names.join(', ')} ` : `${names.slice(0, SHOWN).join(', ')} and `}
      <button type="button" className="subs-line-more" aria-expanded={open} onClick={() => setOpenFor(open ? null : key)}>
        {open ? 'Show fewer' : `${names.length - SHOWN} more`}
      </button>
    </p>
  );
}
