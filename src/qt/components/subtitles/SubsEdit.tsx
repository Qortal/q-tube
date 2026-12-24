// Choosing subtitle files and what they are: a row of chips under a video, the details of one
// (language, type, label, what its lines suggest), and the files no video was found for.
// Used by the publish windows and by "Subtitles for …" (SubsManager).
import clsx from 'clsx';
import { AlertTriangle, Captions, ChevronDown, Lightbulb, Plus, Trash2 } from 'lucide-react';
import { useId, useMemo, useRef, useState, type DragEvent } from 'react';
import { isGo } from '../../lib/core';
import { cueText } from '../../lib/subtitles/cues';
import { addSubtitleFiles, removeDraft, setEncoding, SUBTITLE_ACCEPT, updateDraft, useSubDrafts, type SubDraft, type SubTarget } from '../../lib/subtitles/drafts';
import { viewerLanguages, type AutoKind } from '../../lib/subtitles/describe';
import type { SubKind } from '../../lib/subtitles/find';
import { advertLines, hintsFor } from '../../lib/subtitles/hints';
import { ALLOW3, baseOf, COMMON_VARIANTS, ISO1, trackName } from '../../lib/subtitles/languages';
import { addRecentTag, recentTags } from '../../lib/subtitles/prefs';
import { toast } from '../../lib/store';
import { kindInfo, KindIcon } from './KindIcon';
import '../../styles/subtitles-edit.css';

/** Adds files and says which were refused. */
export async function takeSubtitleFiles(files: readonly File[], target: SubTarget | null = null): Promise<void> {
  const refused = await addSubtitleFiles(files, target);
  if (refused.length) toast.error(refused.length === 1 ? 'This file can’t be used' : 'These files can’t be used', refused.slice(0, 4).join('\n'));
}

// ---------------------------------------------------------------- language

let allTags: { tag: string; title: string }[] | null = null;
function languages() {
  return (allTags ??= [...new Set([...ISO1, ...ALLOW3, ...COMMON_VARIANTS])]
    .map((tag) => ({ tag, title: trackName(tag).title }))
    .filter((x) => x.title && x.title !== 'Unknown language')
    .sort((a, b) => a.title.localeCompare(b.title)));
}

export function LanguageSelect({ id, value, onChange, invalid }: { id?: string; value: string | null; onChange: (tag: string) => void; invalid?: boolean }) {
  const [near] = useState(() => [...new Set([...recentTags(), ...viewerLanguages(null), 'en'])].filter((t) => trackName(t).title !== 'Unknown language').slice(0, 8));
  // Variants of the chosen language come right after it: English → India, United Kingdom, …
  const variants = value ? languages().filter((l) => l.tag !== value && baseOf(l.tag) === baseOf(value)) : [];
  const known = value && languages().some((l) => l.tag === value);
  return (
    <select
      id={id}
      className={clsx('select', invalid && 'invalid')}
      value={value ?? ''}
      data-pub-invalid={invalid ? 'true' : undefined}
      onChange={(e) => {
        addRecentTag(e.target.value);
        onChange(e.target.value);
      }}
    >
      <option value="" disabled>
        Choose the language
      </option>
      {value && !known && <option value={value}>{trackName(value).title}</option>}
      {variants.length > 0 && (
        <optgroup label={`Other kinds of ${trackName(baseOf(value)).name}`}>
          {variants.map((l) => (
            <option key={l.tag} value={l.tag}>
              {l.title}
            </option>
          ))}
        </optgroup>
      )}
      <optgroup label="Suggested">
        {near.map((t) => (
          <option key={t} value={t}>
            {trackName(t).title}
          </option>
        ))}
      </optgroup>
      <optgroup label="All languages">
        {languages().map((l) => (
          <option key={l.tag} value={l.tag}>
            {l.title}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

// ---------------------------------------------------------------- what a track is

export interface KindFields {
  tag: string | null;
  kind: SubKind;
  auto?: AutoKind;
  from?: string;
  label?: string;
}

const KINDS: { kind: SubKind; name: string; text: string }[] = [
  { kind: 'subtitles', name: 'Normal', text: 'what is said' },
  { kind: 'sdh', name: 'Deaf and hard of hearing (CC)', text: 'also sounds and who is speaking' },
  { kind: 'forced', name: 'Forced', text: 'only signs and lines in other languages' },
  { kind: 'commentary', name: 'Commentary', text: 'someone talking about the video' },
];

/** Language, type, made by a program, label: for a picked file and for a published track. */
export function TrackFieldsForm({ value, onChange, showErrors }: { value: KindFields; onChange: (patch: Partial<KindFields>) => void; showErrors?: boolean }) {
  const id = useId();
  return (
    <>
      <div className="pub-field">
        <label htmlFor={`${id}-lang`}>Language</label>
        <LanguageSelect id={`${id}-lang`} value={value.tag} invalid={showErrors && !value.tag} onChange={(tag) => onChange({ tag })} />
      </div>
      <fieldset className="subs-kinds">
        <legend>Type</legend>
        {KINDS.map((k) => (
          <label key={k.kind} className={clsx('subs-kind', value.kind === k.kind && 'on')}>
            <input type="radio" name={`${id}-kind`} checked={value.kind === k.kind} onChange={() => onChange({ kind: k.kind })} />
            <KindIcon kind={k.kind} />
            <span>
              <b>{k.name}</b>
              <small>{k.text}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="subs-two">
        <div className="pub-field">
          <label htmlFor={`${id}-auto`}>Written by</label>
          <select id={`${id}-auto`} className="select" value={value.auto ?? ''} onChange={(e) => onChange({ auto: (e.target.value || undefined) as AutoKind | undefined, from: e.target.value === 'translated' ? value.from : undefined })}>
            <option value="">A person</option>
            <option value="transcribed">A program, from the sound</option>
            <option value="translated">A program, translated</option>
          </select>
        </div>
        {value.auto === 'translated' && (
          <div className="pub-field">
            <label htmlFor={`${id}-from`}>Translated from</label>
            <LanguageSelect id={`${id}-from`} value={value.from ?? null} onChange={(from) => onChange({ from })} />
          </div>
        )}
        <div className="pub-field">
          <label htmlFor={`${id}-label`}>
            Label <span className="pub-optional">optional</span>
          </label>
          <input id={`${id}-label`} className="input" value={value.label ?? ''} maxLength={40} autoComplete="off" placeholder="Director, song lyrics…" onChange={(e) => onChange({ label: e.target.value.replace(/[\r\n]+/g, ' ') })} />
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- one picked file

const time = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function DraftDetails({ draft, duration, showErrors }: { draft: SubDraft; duration?: number | null; showErrors?: boolean }) {
  const id = useId();
  const hints = useMemo(() => hintsFor(draft, duration), [draft, duration]);
  const ads = useMemo(() => advertLines(draft.cues), [draft.cues]);
  const first = draft.cues.slice(0, 2).map((c) => cueText(c).replace(/\n/g, ' / '));
  const last = draft.cues.reduce((m, c) => Math.max(m, c.end), 0);
  return (
    <div className="subs-details">
      <TrackFieldsForm value={draft} showErrors={showErrors} onChange={(patch) => updateDraft(draft.id, { ...patch, label: patch.label ?? draft.label, ...('tag' in patch ? { tagFrom: 'user' as const } : {}) })} />
      {hints.map((h) => (
        <div key={h.key} className="pub-note info">
          <Lightbulb aria-hidden="true" />
          <div>{h.text}</div>
          {h.apply && (
            <button type="button" className="btn btn-sm" onClick={() => updateDraft(draft.id, { ...h.apply, ...(h.apply!.tag ? { tagFrom: 'user' as const } : {}) })}>
              {h.key === 'script' ? 'Use that' : 'Yes'}
            </button>
          )}
        </div>
      ))}
      {ads.length > 0 && (
        <label className="subs-ads">
          <input type="checkbox" checked={draft.removeAds} onChange={(e) => updateDraft(draft.id, { removeAds: e.target.checked })} />
          <span>
            Remove {ads.length === 1 ? 'the advert line' : `${ads.length} advert lines`}
            <small>“{cueText(draft.cues[ads[0]]).replace(/\n/g, ' ').slice(0, 90)}”</small>
          </span>
        </label>
      )}
      {draft.candidates.length > 0 && (
        <div className="pub-field">
          <label htmlFor={`${id}-enc`}>Letters look wrong? Try another encoding</label>
          <select id={`${id}-enc`} className="select" value={draft.encoding} onChange={(e) => setEncoding(draft, e.target.value)}>
            {[...new Set([draft.encoding, 'utf-8', ...draft.candidates])].map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </div>
      )}
      {first.length > 0 && (
        <p className="subs-sample" dir="auto" lang={draft.tag ?? undefined}>
          {first.map((l, k) => (
            <span key={k}>{l}</span>
          ))}
        </p>
      )}
      <p className="pub-hint subs-facts">
        {draft.sourceName}
        {draft.cues.length > 0 && ` · ${draft.cues.length.toLocaleString()} lines · ${time(draft.cues[0].start)} to ${time(last)}`}
      </p>
      <button type="button" className="btn btn-sm btn-ghost subs-remove" onClick={() => removeDraft(draft.id)}>
        <Trash2 aria-hidden="true" /> Remove
      </button>
    </div>
  );
}

function Chip({ draft, open, onToggle, showErrors }: { draft: SubDraft; open: boolean; onToggle: () => void; showErrors?: boolean }) {
  const n = trackName(draft.tag);
  const k = kindInfo(draft.kind, draft.auto, draft.from);
  const bad = Boolean(draft.problem) || !draft.tag;
  return (
    <button type="button" className={clsx('subs-chip', open && 'on', bad && 'bad')} aria-expanded={open} data-pub-invalid={bad && showErrors ? 'true' : undefined} title={draft.sourceName} onClick={onToggle}>
      {bad ? <AlertTriangle aria-hidden="true" /> : <KindIcon kind={draft.kind} auto={draft.auto} size={16} />}
      <span className="subs-chip-name">{draft.problem ? 'Can’t be used' : draft.tag ? n.title : 'Choose language'}</span>
      {!bad && k.pill && <span className="subs-chip-pill">{k.pill}</span>}
      {!bad && draft.tagFrom === 'name' && <span className="subs-chip-guess">from its name</span>}
      <ChevronDown aria-hidden="true" className="subs-chip-arrow" />
    </button>
  );
}

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

/** The button that opens the file picker. GO gets no file type list: Android greys out .srt. */
export function AddSubtitlesButton({ target, disabled, children, className }: { target: SubTarget | null; disabled?: boolean; children?: string; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={clsx('btn btn-sm', className)} disabled={disabled} onClick={() => input.current?.click()}>
        <Plus aria-hidden="true" /> {children ?? 'Add subtitles'}
      </button>
      <input
        ref={input}
        type="file"
        accept={isGo() ? undefined : SUBTITLE_ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) void takeSubtitleFiles(files, target);
        }}
      />
    </>
  );
}

/** A video's subtitle files: chips, the details of the open one, and the button to add more. */
export function SubsRow({ target, duration, disabled, showErrors, title = 'Subtitles', hint }: { target: SubTarget; duration?: number | null; disabled?: boolean; showErrors?: boolean; title?: string; hint?: string }) {
  const all = useSubDrafts();
  const list = useMemo(() => all.filter((d) => d.target === target), [all, target]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const open = list.find((d) => d.id === openId) ?? null;
  const same = list.find((d, i) => d.tag && list.some((x, j) => j < i && x.tag === d.tag && x.kind === d.kind && (x.auto ?? '') === (d.auto ?? '') && x.label.trim() === d.label.trim()));
  return (
    <div
      className={clsx('subs-edit', over && 'over')}
      onDragOver={(e) => {
        if (disabled || !hasFiles(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const files = [...e.dataTransfer.files];
        // A video dropped here is for the window.
        if (disabled || !files.length || !files.every((f) => /\.(srt|vtt|ass|ssa)$/i.test(f.name))) return;
        // The window behind sees that this drop is taken (defaultPrevented) and only ends its "Drop to add".
        e.preventDefault();
        void takeSubtitleFiles(files, target);
      }}
    >
      <div className="subs-edit-head">
        <span className="subs-edit-title">
          <Captions aria-hidden="true" /> {title} {!list.length && title === 'Subtitles' && <span className="pub-optional">optional</span>}
        </span>
        <AddSubtitlesButton target={target} disabled={disabled} />
      </div>
      {list.length > 0 ? (
        <div className="subs-chips">
          {list.map((d) => (
            <Chip key={d.id} draft={d} open={d === open} showErrors={showErrors} onToggle={() => setOpenId((x) => (x === d.id ? null : d.id))} />
          ))}
        </div>
      ) : (
        hint && <p className="pub-hint">{hint}</p>
      )}
      {open?.problem && (
        <div className="pub-note danger">
          <AlertTriangle aria-hidden="true" />
          <div>{open.problem}. Is it really a subtitle file?</div>
        </div>
      )}
      {open && <DraftDetails key={open.id} draft={open} duration={duration} showErrors={showErrors} />}
      {same && (
        <p className="pub-hint">
          Two files are {trackName(same.tag).title}
          {kindInfo(same.kind, same.auto).pill ? ` · ${kindInfo(same.kind, same.auto).pill}` : ''}. Give one a label, so viewers can tell them apart.
        </p>
      )}
    </div>
  );
}

/** Subtitle files whose video is not clear from their name. */
export function SubsTray({ videos }: { videos: { target: SubTarget; title: string }[] }) {
  const loose = useSubDrafts().filter((d) => !d.target);
  if (!loose.length) return null;
  return (
    <section className="subs-tray" aria-label="Subtitle files without a video">
      <p>
        <Captions aria-hidden="true" /> Which video {loose.length === 1 ? 'is this subtitle file' : 'are these subtitle files'} for?
      </p>
      <ul>
        {loose.map((d) => (
          <li key={d.id}>
            <span className="truncate" title={d.sourceName}>
              {d.sourceName}
            </span>
            <select
              className="select"
              aria-label={`Video for ${d.sourceName}`}
              data-pub-invalid="true"
              value=""
              onChange={(e) => {
                const v = videos[Number(e.target.value)];
                if (v) updateDraft(d.id, { target: v.target });
              }}
            >
              <option value="" disabled>
                Choose a video
              </option>
              {videos.map((v, i) => (
                <option key={i} value={i}>
                  {v.title}
                </option>
              ))}
            </select>
            <button type="button" className="icon-btn sm" aria-label={`Remove ${d.sourceName}`} onClick={() => removeDraft(d.id)}>
              <Trash2 aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
