// What a subtitle file's lines say about it: the Chinese or Serbian script, and whether it looks
// like subtitles for deaf and hard of hearing or forced subtitles. Only suggestions: nothing here
// changes a track by itself.
import { cueText, type Cue } from './cues';
import type { SubKind } from './find';

// Frequent characters written differently in Simplified and Traditional Chinese, as pairs
// (Simplified then Traditional). Characters used in both scripts (里, 后, 干, 只, 台…) are left out.
const PAIRS =
  '这這说說们們个個来來时時会會对對发發么麼为為国國过過还還没沒吗嗎听聽见見让讓现現样樣点點开開关關问問间間门門话話谁誰认認识識请請谢謝讲講该該边邊进進运運动動当當从從头頭实實经經东東长長两兩机機应應无無爱愛难難欢歡乐樂买買卖賣钱錢车車马馬鸟鳥鱼魚龙龍' +
  '写寫读讀书書学學习習觉覺电電视視脑腦网網络絡号號码碼张張带帶华華业業产產员員场場万萬与與专專丝絲严嚴丧喪临臨丽麗举舉义義乌烏乡鄉乱亂争爭亏虧亚亞亲親亿億仅僅仓倉仪儀众眾优優伞傘伟偉传傳伤傷伦倫' +
  '体體侠俠侦偵侧側俭儉债債倾傾偿償儿兒兰蘭兴興养養兽獸军軍农農决決况況冻凍净淨凉涼减減凑湊凤鳳凭憑凯凱击擊刘劉则則刚剛创創删刪别別剂劑剑劍剧劇劝勸办辦务務励勵劲勁劳勞势勢区區医醫协協单單卢盧' +
  '卫衛却卻厅廳厉厲压壓厌厭县縣参參双雙变變叹嘆吓嚇启啟吴吳呜嗚响響哑啞唤喚团團园園围圍图圖圆圓圣聖坏壞块塊坚堅给給种種气氣钟鐘岁歲帮幫师師怀懷总總戏戲战戰报報换換担擔杀殺杂雜权權条條极極枪槍' +
  '标標树樹桥橋检檢毕畢汉漢汤湯测測济濟热熱灯燈灵靈爷爺状狀独獨环環疗療盖蓋盘盤礼禮离離称稱积積稳穩穷窮笔筆签簽类類级級纪紀纸紙线線练練组組细細终終结結绝絕统統继繼续續维維罗羅职職联聯胜勝脸臉' +
  '节節苏蘇药藥获獲虽雖补補装裝规規计計记記讨討训訓议議论論设設访訪证證评評词詞试試误誤调調谈談质質贵貴费費资資赶趕轮輪软軟转轉轻輕较較达達远遠违違连連选選邮郵释釋铁鐵银銀错錯键鍵闭閉闹鬧闻聞' +
  '阳陽阴陰阵陣际際陆陸险險随隨页頁顶頂项項顺順须須顾顧预預领領题題颜顏风風飞飛饭飯馆館验驗骗騙鸡雞齐齊';
let sets: { hans: Set<string>; hant: Set<string> } | null = null;
function hanSets() {
  if (sets) return sets;
  const chars = Array.from(PAIRS);
  const hans = new Set<string>();
  const hant = new Set<string>();
  for (let k = 0; k + 1 < chars.length; k += 2) {
    hans.add(chars[k]);
    hant.add(chars[k + 1]);
  }
  sets = { hans, hant };
  return sets;
}

/** 'Hans' or 'Hant' when the text clearly uses one script (≥ 20 marked characters, ≥ 90 % one side). */
export function chineseScript(text: string): 'Hans' | 'Hant' | null {
  const { hans, hant } = hanSets();
  let s = 0;
  let t = 0;
  for (const ch of text) {
    if (hans.has(ch)) s++;
    else if (hant.has(ch)) t++;
  }
  const n = s + t;
  if (n < 20) return null;
  if (s / n >= 0.9) return 'Hans';
  if (t / n >= 0.9) return 'Hant';
  return null;
}

/** 'Cyrl' when ≥ 90 % of the letters are Cyrillic; 'Latn' for Latin letters with č ć š ž đ. */
export function serbianScript(text: string): 'Latn' | 'Cyrl' | null {
  const sample = text.slice(0, 50_000);
  const cyr = sample.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  const lat = sample.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (cyr + lat < 20) return null;
  if (cyr / (cyr + lat) >= 0.9) return 'Cyrl';
  if (lat / (cyr + lat) >= 0.9 && /[čćšžđČĆŠŽĐ]/.test(sample)) return 'Latn';
  return null;
}

/** The script of a bare zh or sr track's text, for its pill. */
export function scriptOf(base: string | null, text: string): string | null {
  if (base === 'zh') return chineseScript(text);
  if (base === 'sr') return serbianScript(text);
  return null;
}

/** More than 5 % of the cues name sounds or speakers: [door slams], (laughs), ♪, JOHN: */
export function looksCC(cues: Cue[]): boolean {
  if (!cues.length) return false;
  const marked = cues.filter((c) => {
    const t = cueText(c);
    return /\[[^\]]+\]|\([^)]+\)|♪/.test(t) || /(^|\n)\s*[A-Z][A-Z .'-]{1,24}:/.test(t);
  }).length;
  return marked / cues.length > 0.05;
}

/**
 * Few lines for the length, or the first only after 10 % of it. "Few" is under one a minute: a
 * full track has about ten a minute, and the forced track of 2012 (2009) has 88 in 158 minutes.
 */
export function looksForced(cues: Cue[], videoSeconds?: number | null): boolean {
  if (!cues.length) return false;
  const length = videoSeconds && videoSeconds > 0 ? videoSeconds : cues[cues.length - 1].end;
  if (!(length > 0)) return false;
  return cues.length < length / 60 || cues[0].start > length * 0.1;
}

// ---------------------------------------------------------------- hints for a picked file

const ADVERT = /opensubtitles|subscene|\byts\b|addic7ed|www\.|https?:\/\/|subtitles? by|sync(?:ed|hronized)? by|downloaded from/i;
/** Cues that advertise a site, by their index. */
export const advertLines = (cues: Cue[]): number[] => cues.flatMap((c, k) => (ADVERT.test(cueText(c)) ? [k] : []));

const SCRIPTS: [name: string, test: RegExp, bases: string[]][] = [
  ['Chinese or Japanese', /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/gu, ['zh', 'yue', 'ja', 'cmn', 'nan', 'hak', 'ko']],
  ['Korean', /\p{Script=Hangul}/gu, ['ko']],
  ['Cyrillic', /\p{Script=Cyrillic}/gu, ['ru', 'uk', 'be', 'bg', 'sr', 'mk', 'kk', 'ky', 'mn', 'tg', 'tt', 'ba', 'cv', 'ce', 'os', 'ab', 'av', 'kv', 'bs', 'uz', 'az', 'sh', 'cu']],
  ['Arabic', /\p{Script=Arabic}/gu, ['ar', 'fa', 'ur', 'ps', 'ckb', 'ku', 'sd', 'ug', 'ms', 'pa', 'ks', 'az']],
  ['Hebrew', /\p{Script=Hebrew}/gu, ['he', 'yi']],
  ['Devanagari', /\p{Script=Devanagari}/gu, ['hi', 'mr', 'ne', 'sa', 'sd', 'ks']],
  ['Thai', /\p{Script=Thai}/gu, ['th']],
  ['Greek', /\p{Script=Greek}/gu, ['el']],
];

export interface Hint {
  key: 'cc' | 'forced' | 'script' | 'letters' | 'ads' | 'cut';
  text: string;
  /** What "Apply" changes; none when only the user can say. */
  apply?: { kind?: SubKind; tag?: string };
}

/** What a picked file's lines say against, or beyond, what was chosen for it. */
export function hintsFor(d: { cues: Cue[]; tag: string | null; kind: SubKind }, videoSeconds?: number | null): Hint[] {
  const out: Hint[] = [];
  if (!d.cues.length) return out;
  const text = d.cues.slice(0, 1500).map(cueText).join('\n');
  const base = d.tag ? d.tag.split('-')[0] : null;
  if (d.kind === 'subtitles' && looksCC(d.cues)) out.push({ key: 'cc', text: 'These lines also describe sounds or name who is speaking. Mark them as made for deaf and hard of hearing (CC)?', apply: { kind: 'sdh' } });
  else if (d.kind === 'subtitles' && looksForced(d.cues, videoSeconds)) out.push({ key: 'forced', text: 'Only a few lines for this length. Are these forced subtitles (only signs and lines in other languages)?', apply: { kind: 'forced' } });
  const script = scriptOf(base, text);
  if (script && base && !new RegExp(`-${script}\\b`).test(d.tag!)) {
    const region = /^zh-(TW|HK|MO|CN|SG)$/.exec(d.tag!)?.[1];
    const implied = region ? (region === 'CN' || region === 'SG' ? 'Hans' : 'Hant') : null;
    const words = { Hans: 'Simplified Chinese', Hant: 'Traditional Chinese', Cyrl: 'Serbian in Cyrillic letters', Latn: 'Serbian in Latin letters' }[script];
    if (implied !== script) out.push({ key: 'script', text: `These lines look like ${words}.`, apply: { tag: `${base}-${script}` } });
  }
  if (base) {
    const letters = text.match(/\p{L}/gu)?.length ?? 0;
    for (const [name, re, bases] of SCRIPTS) {
      const n = text.match(re)?.length ?? 0;
      if (letters > 40 && n / letters > 0.5 && !bases.includes(base)) {
        out.push({ key: 'letters', text: `Most letters here are ${name}. Check the language.` });
        break;
      }
    }
  }
  const last = d.cues.reduce((m, c) => Math.max(m, c.end), 0);
  if (videoSeconds && last > videoSeconds + 60) out.push({ key: 'cut', text: 'The last line comes after the video has ended: the timing may be for another version of it.' });
  return out;
}
