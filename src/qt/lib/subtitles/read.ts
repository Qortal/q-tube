// A subtitle body as published, read into text: Q-Tube's JSON, a plain base64 string, or raw
// subtitle text. No node access here, so it is tested on its own (scripts/test-transcript.mjs).
// Based on Subscreen src/utils/qTubeSubtitleResources.ts @ ee4455e.
import { formatOf, type SubFormat } from './cues.ts';
import { decodeSubtitleFile } from './decode.ts';

export interface BodyText {
  text: string;
  format: SubFormat;
  /** The language the body says it is in. */
  language: string | null;
  encoding: string;
}

function b64Bytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * A published body as subtitle text: Q-Tube's JSON (`subtitleData`, or Subscreen's `data`), a plain
 * base64 string, or raw subtitle text. The format comes from the content.
 */
export function readBody(raw: string): BodyText {
  const s = raw.replace(/^\uFEFF/, '').trim();
  let b64: string | null = null;
  let language: string | null = null;
  if (s.startsWith('{')) {
    try {
      const j = JSON.parse(s) as { subtitleData?: unknown; data?: unknown; language?: unknown };
      const d = typeof j.subtitleData === 'string' ? j.subtitleData : typeof j.data === 'string' ? j.data : null;
      if (d) b64 = d.replace(/^data:[^,]*,/, '');
      if (typeof j.language === 'string') language = j.language;
    } catch {
      b64 = null;
    }
  } else if (/^[A-Za-z0-9+/=\s]+$/.test(s) && s.replace(/\s+/g, '').length % 4 === 0 && s.length > 16) {
    b64 = s;
  }
  if (b64 != null) {
    const d = decodeSubtitleFile(b64Bytes(b64), language);
    return { text: d.text, format: formatOf(d.text), language, encoding: d.encoding };
  }
  const text = s.replace(/\r\n?/g, '\n');
  return { text, format: formatOf(text), language, encoding: 'utf-8' };
}
