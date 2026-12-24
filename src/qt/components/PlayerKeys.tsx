import { Hand, Keyboard } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import '../styles/player-keys-list.css';
import { Modal } from './ui';

// The player's keys and gestures in one window (Shift+? on the player, its right-click menu, or
// Settings, which is the way in on a phone). Loaded the first time it opens.

type Row = [keys: ReactNode, what: ReactNode];

const k = (...keys: string[]) =>
  keys.map((x, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      <kbd>{x}</kbd>
    </Fragment>
  ));
const or = (a: ReactNode, b: ReactNode) => (
  <>
    {a} <span className="faint">or</span> {b}
  </>
);

/** `gestures`: opened on a touch screen (from Settings), so its gestures come first. Shift+? and the right-click menu are a keyboard's and a mouse's. */
export default function PlayerKeys({ step, gestures = false, onClose }: { step: number; gestures?: boolean; onClose: () => void }) {
  const sections: [string, Row[]][] = [
    [
      'Play and seek',
      [
        [or(k('k'), k('Space')), 'Play or pause'],
        [k('j', 'l'), `Back or forward ${step} s`],
        [k('←', '→'), 'Back or forward 5 s'],
        [k(',', '.'), 'One frame back or forward (pauses the video)'],
        [k('Home', 'End'), 'The start or the end'],
        [k('0–9'), 'Jump to 0 % … 90 % of the video'],
        [k('Ctrl + ←', 'Ctrl + →'), 'The previous or next chapter (when the description lists chapters)'],
        [k('Ctrl + Z'), 'Back to where you were before a jump (while its mark shows)'],
      ],
    ],
    [
      'Speed',
      [
        [or(k('<', '>'), k('Shift + ,', 'Shift + .')), 'Slower or faster, in 0.25× steps from 0.25× to 4×'],
        [null, 'The speed button has 3× and 4×, and Custom for any speed in 0.05× steps'],
      ],
    ],
    [
      'Videos',
      [
        [k('Shift + N'), 'The next video (in a playlist, or Up next)'],
        [k('Shift + P'), 'The previous video in a playlist'],
        [or(k('/'), k('Ctrl + K')), 'Search'],
        [k('Shift + ?'), 'This list'],
        [null, 'A link with t=1m30s (or t=90, t=1:30) opens the video at that moment'],
        [null, 'Show transcript, at the end of the description, opens beside the player (or right under it) and lists what is said: a line plays from there, and it has its own search'],
      ],
    ],
    [
      'Sound and view',
      [
        [k('m'), 'Mute or unmute'],
        [k('↑', '↓'), 'Volume up or down 5 % (click the player first, or in full screen)'],
        [k('f'), 'Full screen'],
        [k('t'), 'Theater mode'],
        [k('i'), 'Mini player (i again opens the video)'],
        [k('c'), 'Subtitles on or off'],
        [k('Shift + C'), 'The subtitles menu'],
        [k('+', '-'), 'Bigger or smaller subtitles'],
        [k('Esc'), 'Closes a menu'],
      ],
    ],
    [
      'Mouse and touch',
      [
        ['Click, double click', 'Play or pause; full screen'],
        ['Right-click the video', 'Loop, copy its link (also at this moment), picture in picture, this list'],
        [or(k('Menu'), k('Shift + F10')), 'The same menu, once the player was clicked'],
        ['Press and hold the video', '2× speed until you let go'],
        ['Drag the seek bar, then move up', 'Finer seeking, finer still higher up'],
        ['Double-tap the left or right side', `Back or forward ${step} s; more taps skip further`],
        ['Double-tap the middle', 'Full screen'],
        ['Drag the video down (phones and tablets)', 'Mini player'],
      ],
    ],
  ];
  if (gestures) sections.unshift(...sections.splice(sections.length - 1));
  return (
    <Modal open onClose={onClose} title={gestures ? 'Player gestures and keys' : 'Keyboard shortcuts'} icon={gestures ? <Hand /> : <Keyboard />} wide>
      <div className="qp-keys">
        {sections.map(([title, rows]) => (
          <section key={title}>
            <h3>{title}</h3>
            <dl>
              {rows.map(([keys, what], i) => (
                <div key={i} className={keys == null ? 'note' : undefined}>
                  {keys != null && <dt>{keys}</dt>}
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
