// Ported from Subscreen src/utils/hash.ts @ ee4455e; keep in step with it.
export function fnv1a64Hex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i * 13;
    h2 = Math.imul(h2, 0x01000193);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0')
  );
}

export function titleHash(service: string, name: string, identifier: string) {
  return fnv1a64Hex(`${service}:${name}:${identifier}`);
}

export function personSlug(displayName: string) {
  return displayName
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 20)
    .replace(/-$/, '');
}

export function sanitizeIdentifierPart(title: string) {
  return title
    .replace(/[^a-zA-Z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .trim()
    .toLowerCase()
    .slice(0, 30);
}

export function processFilename(title: string) {
  return title.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 40) || 'video';
}

/** A file's name as sent to Hub: "Bête Noire.mp4" becomes "Bete_Noire.mp4". */
export function safeFilename(name: string) {
  const ascii = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const dot = ascii.lastIndexOf('.');
  const clean = (part: string) => part.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  const base = clean(dot > 0 ? ascii.slice(0, dot) : ascii);
  const extension = dot > 0 ? clean(ascii.slice(dot + 1)) : '';
  return `${base || 'file'}${extension ? `.${extension}` : ''}`;
}

export function normalizeName(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}
