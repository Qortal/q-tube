// Says which chosen files Hub or GO may not play (MKV, H.265, AC-3 sound…) and how to fix them
// (Subscreen PlaybackWarning). Publishing still works: the warning only says what viewers would get.
import { AlertTriangle } from 'lucide-react';
import type { PlaybackProblem } from '../../../lib/subscreen/utils/videoFormat';
import type { TitlePort } from './port';

const SHOWN = 4;

export function PlaybackWarning({
  port,
  files,
  total = files.length,
  noun = 'file',
}: {
  port: TitlePort;
  files: Array<{ name: string; problems: PlaybackProblem[] }>;
  /** How many files were checked, for "2 of 8 episodes". */
  total?: number;
  noun?: string;
}) {
  if (!files.length) return null;
  const f = port.format;
  const silent = files.every((item) => f.onlySoundProblems(item.problems));
  const fix = `Convert ${files.length === 1 ? 'it' : 'them'} to MP4 with AV1 video and Opus sound before publishing.`;
  const single = files.length === 1 && total === 1;
  const count = files.length === total ? `${total} ${noun}s` : `${files.length} of ${total} ${noun}s`;
  const heading = single
    ? silent
      ? `This ${noun} will be silent in Hub`
      : `This ${noun} won’t play in Hub`
    : silent
      ? `${count} will be silent in Hub`
      : `${count} won’t play in Hub`;

  return (
    <div className="pub-note warning pt-playback" role="status">
      <AlertTriangle aria-hidden="true" />
      <div>
        <strong>{heading}</strong>
        {single ? (
          <p>{`${f.describePlaybackProblems(files[0].problems)} ${fix}`}</p>
        ) : (
          <>
            <ul>
              {files.slice(0, SHOWN).map((item) => (
                <li key={item.name}>{`${item.name}: ${f.shortPlaybackProblems(item.problems)}`}</li>
              ))}
              {files.length > SHOWN && <li>{`and ${files.length - SHOWN} more`}</li>}
            </ul>
            <p>{fix}</p>
          </>
        )}
      </div>
    </div>
  );
}
