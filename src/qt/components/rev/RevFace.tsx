// A small picture of a Rev as it was published: its poster with its words, stickers and drawing.
import { Clapperboard } from 'lucide-react';
import type { Rev } from '../../lib/rev';
import { RevLayers } from './RevStage';
import { useRevDoc } from './useRevDoc';
import { useRevImage, useRevPoster } from './useRevPoster';

/** `near`: close enough to the screen to be fetched. */
export function RevFace({ rev, near }: { rev: Rev; near: boolean }) {
  const poster = useRevPoster(rev, near);
  const doc = useRevDoc(rev, near);
  const drawing = useRevImage(rev.name, doc?.drawing?.identifier, near).src;
  if (!poster.src)
    return (
      <span className="rg-face" data-wait={(near && !poster.slow) || undefined}>
        <Clapperboard aria-hidden />
      </span>
    );
  return (
    <span className="rg-face">
      <img src={poster.src} alt="" decoding="async" draggable={false} />
      {drawing && (
        <img src={drawing} alt="" decoding="async" draggable={false} />
      )}
      {doc && doc.layers.length > 0 && (
        <span className="rg-words" aria-hidden>
          <RevLayers layers={doc.layers} />
        </span>
      )}
    </span>
  );
}
