// The names to pick from while an "@" is written, by Torq's rules: what is looked up, which names
// come first, and what a picked one puts into the text.

/** A name can be this long. */
const NAME_MAX = 40;
/** As many are listed. */
const SHOWN = 40;

/** The name being written: its "@", where it ends, and what to look up. */
export interface NameAt {
  at: number;
  end: number;
  query: string;
}

/** The name before the caret (null: none is being written). Names can have spaces, one at a time; an "@" with a space after it is only a sign. */
export function nameAtCaret(text: string, caret: number): NameAt | null {
  const typed = /(?:^|\s)@((?:[^\s@{}][^\n@{}]*)?)$/.exec(text.slice(0, caret))?.[1];
  if (typed === undefined || typed.length > NAME_MAX || /\s{2}/.test(typed))
    return null;
  // An "@" put in front of a word already there looks up that word, without the mark it ends with.
  const rest = /\s$/.test(typed)
    ? ''
    : (/^[^\s@{}]*/.exec(text.slice(caret))?.[0] ?? '').replace(
        /[.,!?;:)\]"'’”]+$/u,
        ''
      );
  return {
    at: caret - typed.length - 1,
    end: caret + rest.length,
    query: typed + rest,
  };
}

/** `@name`, or `@{name}` when it has spaces or signs. */
export const nameToken = (name: string): string =>
  /^[a-zA-Z0-9_-]+$/.test(name) ? `@${name}` : `@{${name}}`;

/** Whether the caret stands after a picked name and its space: the words that follow are not of it. */
export function afterPicked(
  text: string,
  caret: number,
  picked: Iterable<string>
): boolean {
  const before = text.slice(0, caret);
  const typed = before.slice(before.lastIndexOf('@'));
  for (const token of picked) if (typed.startsWith(`${token} `)) return true;
  return false;
}

/** The text with the picked name in it, and where the caret goes: after the name and its space. */
export function withName(
  text: string,
  { at, end }: NameAt,
  name: string,
  /** What stands for it in the text, when it is not the name itself. */
  token = nameToken(name)
): { text: string; caret: number } {
  const rest = text.slice(end);
  return {
    text: `${text.slice(0, at)}${token}${rest.startsWith(' ') ? '' : ' '}${rest}`,
    caret: at + token.length + 1,
  };
}

/** An "@" put at the caret (in place of what is selected), and where the caret goes. */
export function withAt(
  text: string,
  from: number,
  to: number
): { text: string; caret: number } {
  const before = text.slice(0, from);
  const mark = before && !/\s$/.test(before) ? ' @' : '@';
  // The word behind it is not the name: a picked one would take its place.
  const rest = text.slice(to);
  return {
    text: before + mark + (rest && !/^\s/.test(rest) ? ' ' : '') + rest,
    caret: from + mark.length,
  };
}

/**
 * The names that match, best first: the very name, then those that start with what was typed, then
 * those with it inside; channels you follow before others, short names before long ones. With
 * nothing typed yet: the channels you follow.
 */
export function rankNames(
  names: readonly string[],
  query: string,
  followed: readonly string[]
): string[] {
  const typed = query.trim().toLowerCase();
  const known = new Set(followed.map((n) => n.toLowerCase()));
  const all = new Map<string, string>();
  for (const n of names) {
    const key = n.trim().toLowerCase();
    if (key && !all.has(key)) all.set(key, n);
  }
  const score = (key: string) =>
    (key === typed
      ? 1000
      : key.startsWith(typed)
        ? 500
        : key.includes(typed)
          ? 200
          : 0) + (known.has(key) ? 50 : 0);
  return [...all]
    .filter(([key]) => key.includes(typed))
    .sort(
      ([a, x], [b, y]) =>
        score(b) - score(a) || x.length - y.length || x.localeCompare(y)
    )
    .slice(0, SHOWN)
    .map(([, name]) => name);
}
