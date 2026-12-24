// Language tags for subtitle tracks: reading what people write (codes, names, old forms) as a
// BCP-47 tag, storing it in a form old readers still understand, and naming it for the menu.
// Based on Subscreen src/utils/qTubeSubtitleResources.ts @ ee4455e; changed: full tags (region and
// script) instead of the base language, names from Intl.DisplayNames, pills and right-to-left.

/** The ISO 639-1 codes Intl can name (two letters, canonical). */
export const ISO1 = (
  'aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky ' +
  'la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu'
).split(' ');
const ISO1_SET = new Set(ISO1);

/** Three-letter codes accepted although they have no two-letter code. */
export const ALLOW3 = new Set(['yue', 'fil', 'cmn', 'nan', 'hak', 'ckb']);

/** The variants offered first in the language picker. */
export const COMMON_VARIANTS = ['en-US', 'en-GB', 'en-IN', 'en-AU', 'es-ES', 'es-419', 'es-MX', 'pt-BR', 'pt-PT', 'fr-FR', 'fr-CA', 'zh-Hans', 'zh-Hant', 'zh-HK', 'yue', 'sr-Latn', 'sr-Cyrl', 'nb', 'nn', 'hi-Latn'];

/** Names people use for languages and variants, lower case → tag. */
export const SYNONYMS: Record<string, string> = {
  mandarin: 'zh',
  simplified: 'zh-Hans',
  'simplified chinese': 'zh-Hans',
  'simplified mandarin': 'zh-Hans',
  chs: 'zh-Hans',
  'zh-chs': 'zh-Hans',
  traditional: 'zh-Hant',
  'traditional chinese': 'zh-Hant',
  'traditional mandarin': 'zh-Hant',
  cht: 'zh-Hant',
  'zh-cht': 'zh-Hant',
  cantonese: 'yue',
  brazilian: 'pt-BR',
  'brazilian portuguese': 'pt-BR',
  pob: 'pt-BR',
  pb: 'pt-BR',
  'european portuguese': 'pt-PT',
  castilian: 'es-ES',
  latino: 'es-419',
  latam: 'es-419',
  'latin american spanish': 'es-419',
  'es-la': 'es-419',
  'es-lat': 'es-419',
  mexican: 'es-MX',
  'indian english': 'en-IN',
  british: 'en-GB',
  american: 'en-US',
  australian: 'en-AU',
  'canadian french': 'fr-CA',
  farsi: 'fa',
  persian: 'fa',
  flemish: 'nl-BE',
  bokmål: 'nb',
  bokmal: 'nb',
  nynorsk: 'nn',
  tagalog: 'fil',
  filipino: 'fil',
  hinglish: 'hi-Latn',
};

/** Not languages: undetermined, no content, several, missing, private use. */
const NOT_LANGUAGE = /^(und|zxx|mul|mis|q[a-t][a-z])$/;

// ---------------------------------------------------------------- Intl, with a fallback

type DN = { of(code: string): string | undefined };
const dnCache = new Map<string, DN | null>();
/** An Intl.DisplayNames, or null on an engine without it (a very old WebView). */
function displayNames(locale: string, type: 'language' | 'region' | 'script', fallbackNone: boolean, dialect = false): DN | null {
  const key = `${locale}|${type}|${fallbackNone}|${dialect}`;
  if (dnCache.has(key)) return dnCache.get(key)!;
  let dn: DN | null = null;
  try {
    const Ctor = (Intl as unknown as { DisplayNames?: new (l: string[], o: Record<string, string>) => DN }).DisplayNames;
    if (typeof Ctor === 'function') {
      const real = new Ctor([locale], { type, fallback: fallbackNone ? 'none' : 'code', ...(type === 'language' ? { languageDisplay: dialect ? 'dialect' : 'standard' } : {}) });
      // of() throws on input that is not a well-formed code: that is "no name" here.
      dn = {
        of: (code: string) => {
          try {
            return real.of(code);
          } catch {
            return undefined;
          }
        },
      };
    }
  } catch {
    dn = null;
  }
  // Only the English ones are kept; autonyms are one per tag and cheap to make again.
  if (locale === 'en') dnCache.set(key, dn);
  return dn;
}
const hasIntlNames = () => displayNames('en', 'language', true) !== null;

// Without Intl.DisplayNames: the most common languages and regions by name.
const FALLBACK_LANG: Record<string, string> = {
  ar: 'Arabic', bg: 'Bulgarian', bn: 'Bangla', ca: 'Catalan', cs: 'Czech', da: 'Danish', de: 'German', el: 'Greek', en: 'English', es: 'Spanish',
  et: 'Estonian', fa: 'Persian', fi: 'Finnish', fil: 'Filipino', fr: 'French', he: 'Hebrew', hi: 'Hindi', hr: 'Croatian', hu: 'Hungarian', id: 'Indonesian',
  it: 'Italian', ja: 'Japanese', ko: 'Korean', lt: 'Lithuanian', lv: 'Latvian', ms: 'Malay', nb: 'Norwegian Bokmål', nl: 'Dutch', no: 'Norwegian', pl: 'Polish',
  pt: 'Portuguese', ro: 'Romanian', ru: 'Russian', sk: 'Slovak', sl: 'Slovenian', sr: 'Serbian', sv: 'Swedish', ta: 'Tamil', th: 'Thai', tr: 'Turkish',
  uk: 'Ukrainian', ur: 'Urdu', vi: 'Vietnamese', yue: 'Cantonese', zh: 'Chinese',
};
const FALLBACK_REGION: Record<string, string> = {
  AU: 'Australia', BE: 'Belgium', BR: 'Brazil', CA: 'Canada', CN: 'China', DE: 'Germany', ES: 'Spain', FR: 'France', GB: 'United Kingdom', HK: 'Hong Kong',
  IN: 'India', MX: 'Mexico', NZ: 'New Zealand', PT: 'Portugal', TW: 'Taiwan', US: 'United States', '419': 'Latin America',
};
const FALLBACK_SCRIPT: Record<string, string> = { Hans: 'Simplified', Hant: 'Traditional', Latn: 'Latin', Cyrl: 'Cyrillic', Arab: 'Arabic' };

interface Parts {
  language: string;
  script?: string;
  region?: string;
}
/** A tag split into its parts (Intl.Locale where there is one). */
function parts(tag: string): Parts | null {
  try {
    if (typeof Intl.Locale === 'function') {
      const l = new Intl.Locale(tag);
      return { language: l.language, script: l.script, region: l.region };
    }
  } catch {
    return null;
  }
  const m = /^([a-z]{2,3})(?:-([A-Z][a-z]{3}))?(?:-([A-Z]{2}|\d{3}))?$/i.exec(tag);
  if (!m) return null;
  return { language: m[1].toLowerCase(), script: m[2] ? m[2][0].toUpperCase() + m[2].slice(1).toLowerCase() : undefined, region: m[3]?.toUpperCase() };
}
const join = (p: Parts) => [p.language, p.script, p.region].filter(Boolean).join('-');

/** The script a language is written in by default in a region (zh-TW → Hant), from CLDR's likely subtags. */
function likelyScript(language: string, region?: string): string | undefined {
  try {
    if (typeof Intl.Locale === 'function') return new Intl.Locale(region ? `${language}-${region}` : language).maximize().script;
  } catch {
    /* no likely-subtags data */
  }
  if (language === 'zh' || language === 'yue') return region && ['TW', 'HK', 'MO'].includes(region) ? 'Hant' : language === 'yue' ? 'Hant' : 'Hans';
  return undefined;
}

function canonical(tag: string): string | null {
  try {
    if (typeof Intl.getCanonicalLocales === 'function') return Intl.getCanonicalLocales(tag)[0] ?? null;
  } catch {
    return null;
  }
  const p = parts(tag);
  return p ? join(p) : null;
}

const knownLanguage = (lang: string) => {
  if (NOT_LANGUAGE.test(lang)) return false;
  const dn = displayNames('en', 'language', true);
  if (dn) return Boolean(dn.of(lang));
  return ISO1_SET.has(lang) || ALLOW3.has(lang);
};
const knownRegion = (r: string) => {
  const dn = displayNames('en', 'region', true);
  return dn ? Boolean(dn.of(r)) : /^([A-Z]{2}|\d{3})$/.test(r);
};
const knownScript = (s: string) => {
  const dn = displayNames('en', 'script', true);
  return dn ? Boolean(dn.of(s)) : /^[A-Z][a-z]{3}$/.test(s);
};

let nameIndex: Map<string, string> | null = null;
/** English names of the ISO 639-1 languages, lower case → code. */
export function languageNameIndex(): Map<string, string> {
  if (nameIndex) return nameIndex;
  nameIndex = new Map();
  const dn = displayNames('en', 'language', true);
  for (const c of ISO1) {
    const n = dn ? dn.of(c) : FALLBACK_LANG[c];
    if (n) nameIndex.set(n.toLowerCase(), c);
  }
  return nameIndex;
}

// ---------------------------------------------------------------- canonical and stored tags

/**
 * Any language input (a code, an old code, a tag with _ or the wrong case, an English name or a
 * known synonym) as a stored tag, or null when it is not a language.
 */
export function canonicalTag(input: string | null | undefined): string | null {
  const raw = String(input ?? '')
    .trim()
    .replace(/_/g, '-');
  if (!raw || raw.length > 40) return null;
  const low = raw.toLowerCase();
  const syn = SYNONYMS[low] ?? languageNameIndex().get(low);
  if (syn) return storageTag(syn);
  if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(raw)) return null;
  const c = canonical(raw);
  if (!c) return null;
  const p = parts(c);
  if (!p || !knownLanguage(p.language)) return null;
  if (p.region && !knownRegion(p.region)) p.region = undefined;
  if (p.script && !knownScript(p.script)) p.script = undefined;
  return storageTag(join(p));
}

/**
 * A tag of at most two parts, so readers that only take `language[-x]` (Subscreen 1.1.6) still read
 * the language. Script and region together keep the one that says more: the region when the
 * script is the usual one there (zh-Hant-TW → zh-TW), else the script (sr-Latn-RS → sr-Latn).
 */
export function storageTag(tag: string): string {
  const p = parts(tag);
  if (!p) return tag;
  if (p.script && p.region) {
    if (likelyScript(p.language, p.region) === p.script) p.script = undefined;
    else p.region = undefined;
  }
  return join(p);
}

/** The language part of a tag (en-IN → en). */
export const baseOf = (tag: string | null | undefined): string | null => (tag ? (parts(tag)?.language ?? tag.split('-')[0].toLowerCase()) : null);

// ---------------------------------------------------------------- names for the menu

export interface TrackName {
  /** Menu line 1: "English (India)", "Chinese (Traditional)". */
  name: string;
  /** The language's own name when it differs ("繁體中文", "português (Brasil)"). */
  autonym?: string;
  /** Short marks after the name: script then region ("繁", "TW"). */
  pills: string[];
  /** The full name, for titles ("Chinese (Traditional, Taiwan)"). */
  title: string;
  dir: 'ltr' | 'rtl';
}

const RTL = new Set(['ar', 'fa', 'he', 'ur', 'ps', 'sd', 'ug', 'yi', 'dv', 'ckb']);

let tofu: boolean | null = null;
/** For tests: make the glyph check report (or not) the missing-glyph box. */
export function setTofuForTest(v: boolean | null): void {
  tofu = v;
  names.clear();
}
/** Whether 简 and 繁 draw as the same box (no Chinese font): checked once with a canvas. */
function chineseIsTofu(): boolean {
  if (tofu !== null) return tofu;
  tofu = false;
  try {
    const c = document.createElement('canvas');
    c.width = 40;
    c.height = 20;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return tofu;
    const draw = (ch: string) => {
      g.clearRect(0, 0, 40, 20);
      g.font = '16px sans-serif';
      g.fillStyle = '#000';
      g.fillText(ch, 2, 16);
      return g.getImageData(0, 0, 40, 20).data.join(',');
    };
    const a = draw('简');
    const b = draw('繁');
    tofu = a === b;
  } catch {
    tofu = false;
  }
  return tofu;
}

const SCRIPT_PILL: Record<string, string> = { Hans: '简', Hant: '繁', Latn: 'Abc', Cyrl: 'Абв' };
function scriptPill(script: string): string {
  if ((script === 'Hans' || script === 'Hant') && chineseIsTofu()) return script === 'Hans' ? 'Simp.' : 'Trad.';
  return SCRIPT_PILL[script] ?? script;
}

function englishName(p: Parts): string | null {
  const dn = displayNames('en', 'language', true);
  const tag = join(p);
  if (dn) return dn.of(tag) ?? null;
  const lang = FALLBACK_LANG[p.language];
  if (!lang) return null;
  const extra = [p.script && (FALLBACK_SCRIPT[p.script] ?? p.script), p.region && (FALLBACK_REGION[p.region] ?? p.region)].filter(Boolean);
  return extra.length ? `${lang} (${extra.join(', ')})` : lang;
}

function textDirection(tag: string, language: string): 'ltr' | 'rtl' {
  try {
    if (typeof Intl.Locale === 'function') {
      const l = new Intl.Locale(tag) as Intl.Locale & { getTextInfo?: () => { direction?: string }; textInfo?: { direction?: string } };
      const d = (l.getTextInfo?.() ?? l.textInfo)?.direction;
      if (d === 'rtl' || d === 'ltr') return d;
    }
  } catch {
    /* fall through to the list */
  }
  return RTL.has(language) ? 'rtl' : 'ltr';
}

const names = new Map<string, TrackName>();

/** How a track's language reads in the menu. A null or unknown tag is "Unknown language". */
export function trackName(tag: string | null | undefined, raw?: string | null): TrackName {
  const key = `${tag ?? ''}|${raw ?? ''}`;
  const hit = names.get(key);
  if (hit) return hit;
  const out = makeName(tag, raw);
  if (names.size > 500) names.clear();
  names.set(key, out);
  return out;
}

function makeName(tag: string | null | undefined, raw?: string | null): TrackName {
  const unknown = (): TrackName => {
    const r = String(raw ?? tag ?? '').trim();
    return { name: 'Unknown language', pills: r ? [r.slice(0, 12)] : [], title: 'Unknown language', dir: 'ltr' };
  };
  if (!tag) return unknown();
  const p = parts(tag);
  if (!p || NOT_LANGUAGE.test(p.language)) return unknown();
  const full = englishName(p);
  if (!full) {
    // No name for it: the code, when there is no Intl to ask.
    if (!hasIntlNames()) return { name: tag, pills: [], title: tag, dir: textDirection(tag, p.language) };
    return unknown();
  }
  const chinese = p.language === 'zh' || p.language === 'yue';
  // zh-TW: the script that goes with the region (Traditional), shown as a pill and in the title.
  const implied = chinese && p.region && !p.script ? likelyScript(p.language, p.region) : undefined;
  const script = p.script ?? implied;
  let title = implied ? (englishName({ ...p, script: implied }) ?? full) : full;
  let name = full;
  if (chinese && script) name = englishName({ language: p.language, script }) ?? full;
  else if (p.region && full.length > 28) name = englishName({ language: p.language, script: p.script }) ?? full;
  const pills: string[] = [];
  if (script) pills.push(scriptPill(script));
  if (p.region) pills.push(p.region === '419' ? 'LatAm' : p.region);
  let autonym: string | undefined;
  try {
    // The language's own name as its speakers write it (简体中文, not 中文（简体）).
    const own = displayNames(tag, 'language', true, true)?.of(tag);
    if (own && own !== name && own !== full) autonym = own;
  } catch {
    autonym = undefined;
  }
  if (p.language === 'hi' && p.script === 'Latn') {
    name = title = 'Hindi (Latin script)';
    autonym = 'Hinglish';
  }
  return { name, autonym, pills, title, dir: textDirection(tag, p.language) };
}

/** The base language's English name (en-IN → "English"), for sorting. */
export function baseName(tag: string | null): string {
  const b = baseOf(tag);
  return b ? trackName(b).name : '';
}
