import { Bot, Captions, Ear, Languages, MessageSquareQuote, MicVocal } from 'lucide-react';
import type { AutoKind } from '../../lib/subtitles/describe';
import type { SubKind } from '../../lib/subtitles/find';
import { trackName } from '../../lib/subtitles/languages';

export interface KindInfo {
  /** The short word on the pill; none for normal subtitles. */
  pill: string;
  /** What it means, for the tooltip and screen readers. */
  help: string;
  /** For the row's aria-label ("for deaf and hard of hearing"). */
  spoken: string;
}

/** What a track's kind means. Auto tracks are named by how they were made. */
export function kindInfo(kind: SubKind, auto?: AutoKind, from?: string | null): KindInfo {
  if (auto === 'translated') {
    const src = from ? trackName(from).name : '';
    return { pill: 'Translated', help: src ? `Translated by a program from ${src}` : 'Translated by a program', spoken: src ? `translated by a program from ${src}` : 'translated by a program' };
  }
  if (auto === 'transcribed') return { pill: 'Auto', help: 'Made by a program; may have mistakes', spoken: 'made by a program' };
  switch (kind) {
    case 'sdh':
      return { pill: 'CC', help: 'For deaf and hard of hearing: includes sounds and who is speaking', spoken: 'for deaf and hard of hearing' };
    case 'forced':
      return { pill: 'Forced', help: 'Only signs and lines in other languages', spoken: 'forced: only signs and lines in other languages' };
    case 'commentary':
      return { pill: 'Commentary', help: 'Someone talking about the video', spoken: 'commentary' };
    default:
      return { pill: '', help: 'Subtitles: what is said', spoken: '' };
  }
}

/** The 20 px icon every track row has, so normal tracks have one too. */
export function KindIcon({ kind, auto, size = 18 }: { kind: SubKind; auto?: AutoKind; size?: number }) {
  const props = { size, 'aria-hidden': true as const, className: 'qp-subs-kind' };
  if (auto === 'translated') return <Languages {...props} />;
  if (auto === 'transcribed') return <Bot {...props} />;
  if (kind === 'sdh') return <Ear {...props} />;
  if (kind === 'forced') return <MessageSquareQuote {...props} />;
  if (kind === 'commentary') return <MicVocal {...props} />;
  return <Captions {...props} />;
}
