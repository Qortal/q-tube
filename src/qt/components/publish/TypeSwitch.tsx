// What to publish, in the header of every publish window: Video · Rev · Movie · TV Series.
// The window decides what a switch keeps (Video → Movie or TV Series keeps the picked files).
import clsx from 'clsx';
import { Clapperboard, Film, Tv, Video } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';

export type SwitchType = 'video' | 'rev' | 'movie' | 'series';

const TYPES: { id: SwitchType; label: string; icon: typeof Video }[] = [
  { id: 'video', label: 'Video', icon: Video },
  { id: 'rev', label: 'Rev', icon: Clapperboard },
  { id: 'movie', label: 'Movie', icon: Film },
  { id: 'series', label: 'TV Series', icon: Tv },
];

export function TypeSwitch({ value, onChange, disabled }: { value: SwitchType; onChange(t: SwitchType): void; disabled?: boolean }) {
  const group = useRef<HTMLDivElement>(null);
  // Arrow keys move along the group, as in a radio group; Enter or Space picks.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    const buttons = Array.from(group.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (at + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };
  return (
    <div ref={group} className="pub-types" role="group" aria-label="What to publish" onKeyDown={onKey}>
      {TYPES.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          className={clsx('pub-type', value === id && 'on')}
          aria-pressed={value === id}
          disabled={disabled && value !== id}
          data-type={id}
          onClick={() => value !== id && onChange(id)}
        >
          <Icon aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
