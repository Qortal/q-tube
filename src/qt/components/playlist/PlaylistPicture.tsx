// A playlist's picture (or its first video's poster) in a 16:9 frame: drawn whole over a blurred copy,
// whatever its shape.
import clsx from 'clsx';
import { ListVideo } from 'lucide-react';
import { useState, type ReactNode } from 'react';

export function PlaylistPicture({
  image,
  waiting,
  children,
}: {
  image: string | null | undefined;
  /** The playlist is still being read. */
  waiting: boolean;
  /** Over the picture. */
  children?: ReactNode;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = image && failed !== image ? image : null;
  return (
    <div className={clsx('vthumb pl-thumb', waiting && 'is-waiting')}>
      {src ? (
        <>
          <img
            className="pl-blur"
            src={src}
            alt=""
            aria-hidden="true"
            decoding="async"
            draggable={false}
          />
          <img
            className="pl-img"
            src={src}
            alt=""
            decoding="async"
            draggable={false}
            onError={() => setFailed(src)}
          />
        </>
      ) : waiting ? (
        <span className="skeleton pl-wait" aria-hidden="true" />
      ) : (
        <div className="fallback">
          <ListVideo />
        </div>
      )}
      {children}
    </div>
  );
}
