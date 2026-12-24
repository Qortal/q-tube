// One credit entry (Subscreen CreditEntryRow): [role] + person name with suggestions from the
// people already on QDN + "as character" for actors. Enter on a highlighted suggestion fills the
// name; Enter on typed text moves to the character (actors) or adds (crew); Enter in the
// character field adds.
import clsx from 'clsx';
import { UserPlus } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { usePeopleSearch } from '../../../lib/screenQueries';
import { CREW_ROLES, type CreditRole, type MergedPerson } from '../../../lib/subscreen/types/title';
import { Avatar, useDebounced } from '../../ui';
import type { TitlePort } from './port';

/** Role picker order: cast first, then crew (Subscreen CREDIT_ENTRY_ROLES). */
const CREDIT_ENTRY_ROLES: readonly CreditRole[] = ['actor', ...CREW_ROLES];
const PERSON_NAME_MAX = 80;

export interface CreditEntryValue {
  displayName: string;
  role: CreditRole;
  character?: string;
  /** Set when the name matches a person from the suggestions. */
  person?: MergedPerson;
}

/** false keeps the inputs; a string keeps them and shows it as a hint; anything else clears them. */
export type CreditEntrySubmitResult = boolean | string | void;

const cleanName = (v: string) => v.trim().replace(/\s+/g, ' ').slice(0, PERSON_NAME_MAX).trim();

export function CreditEntryRow({
  port,
  disabled,
  submitLabel = 'Add',
  initial,
  autoFocus,
  onSubmit,
  onCancel,
}: {
  port: TitlePort;
  disabled?: boolean;
  submitLabel?: string;
  initial?: { displayName: string; role?: CreditRole; character?: string };
  autoFocus?: boolean;
  onSubmit: (value: CreditEntryValue) => CreditEntrySubmitResult | Promise<CreditEntrySubmitResult>;
  onCancel?: () => void;
}) {
  const id = useId();
  const [role, setRole] = useState<CreditRole>(initial?.role ?? 'actor');
  const [query, setQuery] = useState(initial?.displayName ?? '');
  const [character, setCharacter] = useState(initial?.character ?? '');
  const [picked, setPicked] = useState<MergedPerson | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [hint, setHint] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const characterRef = useRef<HTMLInputElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const same = port.people.samePersonName;

  const typed = query.trim();
  const debounced = useDebounced(typed, 250);
  const search = usePeopleSearch(debounced, debounced.length >= 2);
  const seen = new Set<string>();
  const people = (search.data ?? []).filter((p) => {
    const key = port.people.personNameKey(p.displayName);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
  const exact = people.some((p) => same(p.displayName, typed));
  const options: Array<{ kind: 'person'; person: MergedPerson } | { kind: 'new'; label: string }> = [
    ...people.map((person) => ({ kind: 'person' as const, person })),
    ...(typed && !exact ? [{ kind: 'new' as const, label: cleanName(typed) }] : []),
  ];
  const showList = open && typed.length > 0 && options.length > 0;
  const actor = role === 'actor';
  const locked = Boolean(disabled || submitting);

  const submit = async () => {
    if (locked) return;
    const displayName = cleanName(query);
    if (!displayName) {
      nameRef.current?.focus();
      return;
    }
    const hadFocus = Boolean(rowRef.current?.contains(document.activeElement));
    const person = picked && same(picked.displayName, displayName) ? picked : people.find((p) => same(p.displayName, displayName));
    setOpen(false);
    setSubmitting(true);
    let result: CreditEntrySubmitResult;
    try {
      result = await onSubmit({
        displayName: person?.displayName.trim() || displayName,
        role,
        character: actor ? character.trim().slice(0, 80) || undefined : undefined,
        person: person ?? undefined,
      });
    } catch {
      result = 'Could not add this person. Try again.';
    } finally {
      setSubmitting(false);
    }
    if (result === false) return;
    if (typeof result === 'string') {
      setHint(result);
      return;
    }
    setQuery('');
    setCharacter('');
    setPicked(null);
    setHint('');
    if (hadFocus) window.setTimeout(() => nameRef.current?.focus(), 0);
  };

  const choose = (o: (typeof options)[number]) => {
    if (o.kind === 'person') {
      setQuery(o.person.displayName);
      setPicked(o.person);
    } else {
      setQuery(o.label);
      setPicked(null);
    }
    setHint('');
    setOpen(false);
    setActive(-1);
    if (actor) characterRef.current?.focus();
  };

  const onNameKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!options.length) return;
      e.preventDefault();
      setOpen(true);
      const n = options.length;
      const down = e.key === 'ArrowDown';
      setActive((a) => (down ? (a + 1 >= n ? 0 : a + 1) : a <= 0 ? n - 1 : a - 1));
    } else if (e.key === 'Escape' && showList) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (showList && active >= 0 && active < options.length) choose(options[active]);
      else if (typed) {
        setOpen(false);
        if (actor) characterRef.current?.focus();
        else void submit();
      }
    }
  };

  return (
    <div ref={rowRef} className={clsx('pt-credit-row', actor && 'actor')}>
      <label className="pt-credit-role">
        <span className="sr-only">Role</span>
        <select className="select" value={role} disabled={locked} onChange={(e) => {
          setRole(e.target.value as CreditRole);
          setHint('');
        }}>
          {CREDIT_ENTRY_ROLES.map((r) => (
            <option key={r} value={r}>
              {port.credits.CREDIT_ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      <div className="pt-credit-name">
        <input
          ref={nameRef}
          className="input"
          value={query}
          disabled={locked}
          autoFocus={autoFocus}
          placeholder="Search a name"
          aria-label={`${port.credits.CREDIT_ROLE_LABELS[role]} name`}
          role="combobox"
          aria-expanded={showList}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={showList && active >= 0 ? `${id}-o${active}` : undefined}
          maxLength={PERSON_NAME_MAX}
          autoCapitalize="words"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint={actor ? 'next' : 'done'}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(-1);
            setHint('');
            if (picked && !same(picked.displayName, e.target.value)) setPicked(null);
          }}
          onKeyDown={onNameKey}
        />
        {showList && (
          <ul id={`${id}-list`} className="pt-suggest" role="listbox" aria-label="People">
            {options.map((o, i) => (
              <li
                key={o.kind === 'person' ? `p:${o.person.ref.identifier}` : 'new'}
                id={`${id}-o${i}`}
                role="option"
                aria-selected={i === active}
                className={clsx(i === active && 'active')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(o)}
              >
                {o.kind === 'person' ? (
                  <>
                    <Avatar name={o.person.displayName} src={o.person.photo} size={26} ring={false} />
                    <span className="truncate">{o.person.displayName}</span>
                  </>
                ) : (
                  <>
                    <UserPlus aria-hidden="true" />
                    <span className="truncate">{`Add “${o.label}” as a new person`}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {actor && (
        <input
          ref={characterRef}
          className="input pt-credit-character"
          value={character}
          disabled={locked}
          placeholder="Character (optional)"
          aria-label="Character name (optional)"
          maxLength={80}
          autoCapitalize="words"
          enterKeyHint="done"
          onChange={(e) => {
            setCharacter(e.target.value);
            setHint('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
        />
      )}
      <div className="pt-credit-actions">
        {onCancel && (
          <button type="button" className="btn btn-sm" disabled={submitting} onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="button" className="btn btn-sm btn-primary" disabled={locked || !typed} onClick={() => void submit()}>
          {submitting && <span className="spinner" aria-hidden="true" />}
          {submitLabel}
        </button>
      </div>
      {hint && (
        <p className="pt-credit-hint" role="status">
          {hint}
        </p>
      )}
    </div>
  );
}
