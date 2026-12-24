// A subtitle file's name → its language and kind, as a guess ("Movie.en-IN.sdh.srt" → en-IN, CC).
// Based on Subscreen src/hooks/usePublishSubtitles.ts guessLanguage @ ee4455e; changed: whole
// tags (pt-BR, zh-TW, es-419), ISO 639-2 codes, kind words, only the last tokens, and no title
// words read as codes.
import { ALLOW3, ISO1, SYNONYMS, languageNameIndex, storageTag } from './languages';
import type { SubKind } from './find';

/** ISO 639-2 bibliographic and terminology codes of the ISO 639-1 languages. */
const ISO2: Record<string, string> = {};
(
  'aar:aa abk:ab ave:ae afr:af aka:ak amh:am arg:an ara:ar asm:as ava:av aym:ay aze:az bak:ba bel:be bul:bg bih:bh bis:bi bam:bm ben:bn bod:bo tib:bo bre:br bos:bs ' +
  'cat:ca che:ce cha:ch cos:co cre:cr ces:cs cze:cs chu:cu chv:cv cym:cy wel:cy dan:da deu:de ger:de div:dv dzo:dz ewe:ee ell:el gre:el eng:en epo:eo spa:es est:et ' +
  'eus:eu baq:eu fas:fa per:fa ful:ff fin:fi fij:fj fao:fo fra:fr fre:fr fry:fy gle:ga gla:gd glg:gl grn:gn guj:gu glv:gv hau:ha heb:he hin:hi hmo:ho hrv:hr hat:ht ' +
  'hun:hu hye:hy arm:hy her:hz ina:ia ind:id ile:ie ibo:ig iii:ii ipk:ik ido:io isl:is ice:is ita:it iku:iu jpn:ja jav:jv kat:ka geo:ka kon:kg kik:ki kua:kj kaz:kk ' +
  'kal:kl khm:km kan:kn kor:ko kau:kr kas:ks kur:ku kom:kv cor:kw kir:ky ltz:lb lug:lg lim:li lin:ln lao:lo lit:lt lub:lu lav:lv mlg:mg mah:mh mri:mi mao:mi ' +
  'mkd:mk mac:mk mal:ml mon:mn mar:mr msa:ms may:ms mlt:mt mya:my bur:my nau:na nob:nb nde:nd nep:ne ndo:ng nld:nl dut:nl nno:nn nor:no nbl:nr nav:nv nya:ny oci:oc ' +
  'oji:oj orm:om ori:or oss:os pan:pa pli:pi pol:pl pus:ps por:pt que:qu roh:rm run:rn ron:ro rum:ro rus:ru kin:rw san:sa srd:sc snd:sd sme:se sag:sg sin:si slk:sk ' +
  'slo:sk slv:sl smo:sm sna:sn som:so sqi:sq alb:sq srp:sr ssw:ss sot:st sun:su swe:sv swa:sw tam:ta tel:te tgk:tg tha:th tir:ti tuk:tk tgl:tl tsn:tn ton:to tur:tr ' +
  'tso:ts tat:tt twi:tw tah:ty uig:ug ukr:uk urd:ur uzb:uz ven:ve vie:vi vol:vo wln:wa wol:wo xho:xh yid:yi yor:yo zha:za zho:zh chi:zh zul:zu'
)
  .split(' ')
  .forEach((p) => {
    const [k, v] = p.split(':');
    ISO2[k] = v;
  });
const ISO1_SET = new Set(ISO1);

/** Country codes and old forms people use as language codes: a guess, only for file names. */
const MISUSED: Record<string, string> = {
  se: 'sv', dk: 'da', kr: 'ko', jp: 'ja', gr: 'el', cz: 'cs', ua: 'uk', cn: 'zh', br: 'pt-BR',
  'es-la': 'es-419', 'es-lat': 'es-419', lat: 'es-419', 'zh-chs': 'zh-Hans', 'zh-cht': 'zh-Hant', chs: 'zh-Hans', cht: 'zh-Hant', pob: 'pt-BR', pb: 'pt-BR',
};
/** Two-letter codes that are also English words: a language only as the last token, never alone. */
const EN_WORDS = new Set('it is no to so be am an as or my in he hi la id me we us on at do go up of if by oh ok na ha'.split(' '));
const KIND: Record<string, SubKind> = { sdh: 'sdh', cc: 'sdh', hoh: 'sdh', forced: 'forced', foreign: 'forced', signs: 'forced', commentary: 'commentary', comm: 'commentary' };
const SKIP = new Set(['sub', 'subs', 'subtitle', 'subtitles', 'default', 'full']);
const LEGACY2 = new Set(['iw', 'in', 'tl', 'mo', 'sh', 'ji', 'jw']);
type Qual = { region?: string; script?: string; euro?: boolean };
const QUAL: Record<string, Qual> = {
  brazilian: { region: 'BR' }, brazil: { region: 'BR' }, canadian: { region: 'CA' }, european: { euro: true }, latin: { region: '419' }, latam: { region: '419' },
  traditional: { script: 'Hant' }, simplified: { script: 'Hans' }, indian: { region: 'IN' }, british: { region: 'GB' }, american: { region: 'US' }, mexican: { region: 'MX' },
};
const EURO: Record<string, string> = { es: 'ES', pt: 'PT', fr: 'FR' };

const titleCase = (s: string) => /^[A-Z][a-z]+$/.test(s);

function canon(tag: string): string | null {
  try {
    return Intl.getCanonicalLocales(tag)[0] ?? null;
  } catch {
    return null;
  }
}
function names(kind: 'region' | 'script'): { of(c: string): string | undefined } | null {
  try {
    const dn = new Intl.DisplayNames(['en'], { type: kind, fallback: 'none' });
    return {
      of: (c: string) => {
        try {
          return dn.of(c);
        } catch {
          return undefined;
        }
      },
    };
  } catch {
    return null;
  }
}
const regionNames = names('region');
const scriptNames = names('script');

/** A single code: a base tag, or null. */
function bare(tok: string, final: boolean, only: boolean): string | null {
  const low = tok.toLowerCase();
  if (MISUSED[low]) return MISUSED[low];
  if (titleCase(tok) && tok.length <= 3) return null; // Her, Man, War, Run, My
  if (low.length === 2) {
    if (!ISO1_SET.has(low) && !LEGACY2.has(low)) return null;
    if (EN_WORDS.has(low) && (!final || only)) return null;
    return canon(low);
  }
  if (low.length === 3) return ISO2[low] ?? (ALLOW3.has(low) ? canon(low) : null);
  return null;
}

/** A tag written in parts (pt-BR, zh-Hans, es-419, sr-Latn): accepted only with a real language, region and script. */
function fullTag(parts: string[]): string | null {
  const raw = parts.join('-');
  const low = raw.toLowerCase();
  if (MISUSED[low]) return MISUSED[low];
  if (!/^[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?$/i.test(raw)) return null;
  if (parts[0].length === 3 && !ALLOW3.has(parts[0].toLowerCase())) return null; // eng-ar, eng-en: not one tag
  const c = canon(raw);
  if (!c) return null;
  let loc: Intl.Locale;
  try {
    loc = new Intl.Locale(c);
  } catch {
    return null;
  }
  if (!ISO1_SET.has(loc.language) && !ALLOW3.has(loc.language)) return null;
  if (loc.region && regionNames && !regionNames.of(loc.region)) return null; // pi-EN
  if (loc.script && scriptNames && !scriptNames.of(loc.script)) return null;
  return c;
}

function langOf(tok: string, final: boolean, only: boolean): string | null {
  return bare(tok, final, only) ?? SYNONYMS[tok.toLowerCase()] ?? languageNameIndex().get(tok.toLowerCase()) ?? null;
}

function applyQual(tag: string, q: Qual): string {
  let loc: Intl.Locale;
  try {
    loc = new Intl.Locale(tag);
  } catch {
    return tag;
  }
  if (q.region && !loc.region) return `${loc.language}${loc.script ? '-' + loc.script : ''}-${q.region}`;
  if (q.script && !loc.script) return `${loc.language}-${q.script}${loc.region ? '-' + loc.region : ''}`;
  if (q.euro && EURO[loc.language] && !loc.region) return `${loc.language}-${EURO[loc.language]}`;
  return tag;
}

/** Language and kind from a subtitle file's name. Both are guesses; null when the name says nothing. */
export function parseName(fileName: string | null | undefined): { tag: string | null; kind: SubKind | null } {
  const base = String(fileName ?? '')
    .replace(/\.(srt|vtt|ass|ssa|txt|sub)$/i, '')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ');
  const tokens = base.split(/[.\s]+/).filter(Boolean);
  let kind: SubKind | null = null;
  let tag: string | null = null;
  let seen = 0;
  for (let i = tokens.length - 1; i >= 0 && !tag && seen < 2; i--) {
    const parts = tokens[i].split(/[-_]+/).filter(Boolean);
    // Kind and filler words, whole or as trailing parts (en-sdh, movie_en_sdh, ENsub).
    while (parts.length) {
      const last = parts[parts.length - 1];
      const p = last.toLowerCase();
      if (KIND[p]) {
        kind ??= KIND[p];
        parts.pop();
        continue;
      }
      if (p === 'hi' && parts.length === 1 && i > 0 && tokens.length > 2 && langOf(tokens[i - 1], false, false)) {
        kind ??= 'sdh';
        parts.pop();
        continue;
      }
      if (SKIP.has(p)) {
        parts.pop();
        continue;
      }
      const m = /^(.+?)(subs?|subtitles?)$/i.exec(last);
      if (m && m[1].length >= 2) parts[parts.length - 1] = m[1];
      break;
    }
    if (!parts.length) continue;
    const final = seen === 0;
    const only = tokens.length === 1;
    for (let k = Math.max(0, parts.length - 3); k < parts.length && !tag; k++) {
      const slice = parts.slice(k);
      tag = slice.length === 1 ? langOf(slice[0], final, only) : fullTag(slice);
      if (tag && k > 0) {
        const q = QUAL[parts[k - 1].toLowerCase()];
        if (q) tag = applyQual(tag, q);
      }
    }
    if (tag && parts.length === 1 && i > 0) {
      const q = QUAL[tokens[i - 1].toLowerCase()];
      if (q) tag = applyQual(tag, q);
    }
    seen++;
  }
  // Old forms (iw, tl, cmn) as today's; the tag stays as written otherwise (no region dropped).
  if (tag) {
    const c = canon(tag) ?? tag;
    tag = c.split('-').length > 2 ? storageTag(c) : c;
  }
  return { tag, kind };
}
