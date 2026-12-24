import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { attachPage, livePlayer, publish, type PlayItem } from '../lib/playerHost';
import type { QPlayerHandle, QPlayerProps } from './QPlayer';

type Props = QPlayerProps & {
  item: PlayItem;
  /** Opened to start over: from the beginning, also when the bar already plays it. */
  restart?: boolean;
};

/** A page's player: same props as QPlayer. The player itself is the app's one player, moved here. */
export const PagePlayer = forwardRef<QPlayerHandle, Props>(function PagePlayer({ item, restart, onTheater, onTime, onPause, onEnded, ...player }, ref) {
  const slot = useRef<HTMLDivElement>(null);
  const [owner] = useState(() => ({}));
  // Every render: the latest values and callbacks (compared there; nothing re-renders when nothing changed).
  useLayoutEffect(() => publish(owner, item, player, { onTheater, onTime, onPause, onEnded }, restart));
  useLayoutEffect(() => attachPage(slot.current!), []);
  useImperativeHandle(
    ref,
    () => ({
      get video() {
        return livePlayer.current?.video ?? null;
      },
      seek: (s) => livePlayer.current?.seek(s),
      retry: () => livePlayer.current?.retry(),
      skipBy: (s) => livePlayer.current?.skipBy(s),
    }),
    [],
  );
  return <div className="player-slot" ref={slot} />;
});
