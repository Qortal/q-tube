// Ported from Subscreen src/utils/html.ts @ ee4455e; keep in step with it.
import DOMPurify from 'dompurify';

export function extractTextFromHtml(html: string) {
  if (!html) return '';
  // A DOMParser document is inert: no image loads, handlers or scripts run.
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.body?.textContent || '').replace(/\s+/g, ' ').trim();
}

/** Editable plain text from description HTML: keeps paragraph and line breaks. */
export function htmlToText(html: string) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(sanitizeHtml(html), 'text/html');
  doc.querySelectorAll('br').forEach((node) => node.replaceWith('\n'));
  doc.querySelectorAll('p, div, li, h1, h2, h3, h4, h5, h6, blockquote').forEach((node) => {
    node.append('\n\n');
  });
  return (doc.body.textContent || '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function textToHtml(text: string) {
  return text
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br />')}</p>`)
    .join('');
}

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function sanitizeHtml(html: string) {
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

export function encodePathPart(value: string) {
  return encodeURIComponent(value);
}

export function decodePathPart(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function cleanDescription(text?: string, html?: string) {
  const fromText = (text && text.trim()) || '';
  const fromHtml = extractTextFromHtml(html || '');
  const raw = fromHtml.length > fromText.length ? fromHtml : fromText;
  return raw.replace(/^\*\*category:[^*]+\*\*/, '').trim();
}

export function shortDescription(
  text?: string,
  html?: string,
  max = 160
) {
  const cleaned = cleanDescription(text, html);
  if (!cleaned) return '';
  if (cleaned.length <= max) return cleaned;
  const trimmed = cleaned.slice(0, max).replace(/\s+\S*$/, '').trim();
  return `${trimmed || cleaned.slice(0, max)}…`;
}
