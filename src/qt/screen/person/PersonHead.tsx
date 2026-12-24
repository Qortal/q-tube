import clsx from 'clsx';
import { Copy } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type JSX } from 'react';
import { RichText } from '../../components/RichText';
import { Button, Skeleton } from '../../components/ui';
import { copyAndSay } from '../../lib/clipboard';
import { channelPath, Link } from '../../lib/router';
import { toast } from '../../lib/store';
import { CATEGORY_MOVIES, CATEGORY_SERIES } from '../../lib/subscreen';
import { creditRoleLabel } from '../../lib/subscreen/utils/credits';
import { personCreditLabel } from '../../lib/subscreen/utils/peopleBrowse';
import { personQortalLink } from '../../lib/subscreen/utils/qortalLinks';
import type { MergedPerson } from '../../lib/subscreen';
import type { Film, PersonView } from './personLoad';
import { Portrait } from './Portrait';

/** "1994 – 2018", or "2004". */
function years(films: Film[]): string {
  const all = films.flatMap((f) => f.year ?? []);
  if (!all.length) return '';
  const [from, to] = [Math.min(...all), Math.max(...all)];
  return from === to ? String(from) : `${from} – ${to}`;
}

/**
 * Portrait, name, roles, how many titles over which years, the profile's text. `wash` is the
 * softened poster of their best title: it is behind the head (the look decides how much of it
 * shows) and behind the initials of someone without a picture. While things load, each part keeps
 * the room it will take.
 */
export function PersonHead({ view, films, wash, loading }: { view: PersonView; films: Film[]; wash: string | null; loading: boolean }): JSX.Element {
  const name = view.name;
  const movies = films.filter((f) => f.category === CATEGORY_MOVIES).length;
  const series = films.filter((f) => f.category === CATEGORY_SERIES).length;
  const counts = personCreditLabel({ displayName: name ?? '', movieCount: movies, seriesCount: series } as MergedPerson);
  const facts = [counts, years(films)].filter(Boolean);
  // Someone no title names has neither: no empty lines for them then.
  const lines = loading || view.late || view.roles.length > 0 || facts.length > 0;
  return (
    <header className="prs-head">
      <div className="prs-back" aria-hidden="true">
        {wash && <span key={wash} style={{ backgroundImage: `url("${wash}")` }} />}
      </div>
      <div className="prs-photo">{name ? <Portrait name={name} shape="tall" art={wash} eager /> : <span className="prs-portrait is-tall skeleton" aria-hidden="true" />}</div>
      <div className="prs-info">
        {name ? <h1 className={clsx('prs-name', name.length > 24 && 'is-long')}>{name}</h1> : <Skeleton className="prs-name-wait" w="min(340px, 80%)" h={34} />}
        {view.aka.length > 0 && <p className="prs-aka">Also written {view.aka.join(', ')}</p>}
        <div className="prs-roles" hidden={!lines}>
          {view.roles.map((r) => (
            <span key={r} className="prs-role">
              {creditRoleLabel(r)}
            </span>
          ))}
          {!view.roles.length && loading && <Skeleton w={72} h={24} className="prs-role-wait" />}
        </div>
        <p className="prs-facts" hidden={!lines}>
          {facts.length
            ? facts.map((f) => (
                <span key={f}>{f}</span>
              ))
            : loading && <Skeleton w={150} h={14} />}
        </p>
      </div>
      <div className="prs-about">
        {view.bio ? <Bio text={view.bio} by={view.bioBy} /> : view.bioWait ? <BioWait /> : null}
        {name && (
          <div className="prs-actions">
            <Button
              size="sm"
              icon={<Copy />}
              onClick={() => copyAndSay(personQortalLink(name), () => toast.success('Link copied', 'Paste it in Q-Chat, a Q-App or a message.'))}
            >
              Copy link
            </Button>
          </div>
        )}
      </div>
    </header>
  );
}

function BioWait() {
  return (
    <div className="prs-bio" aria-hidden="true">
      {['96%', '100%', '93%', '98%', '55%'].map((w) => (
        <Skeleton key={w} h={13} w={w} className="prs-bio-line" />
      ))}
    </div>
  );
}

/** The profile's text: five lines, then "Read more" when there is more. */
function Bio({ text, by }: { text: string; by: string | null }) {
  const box = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || open) return;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 2);
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  return (
    <div className="prs-bio">
      <p ref={box} className={open ? 'prs-bio-text' : 'prs-bio-text is-short'}>
        <RichText text={text} />
      </p>
      <p className="prs-by">
        {long && (
          <button type="button" className="prs-read" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? 'Show less' : 'Read more'}
          </button>
        )}
        {by && (
          <span>
            Profile by <Link to={channelPath(by)}>{by}</Link>
          </span>
        )}
      </p>
    </div>
  );
}
