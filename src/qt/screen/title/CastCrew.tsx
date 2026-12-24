// A title's cast and crew from every publisher's credits document (Subscreen's format), grouped by
// role. Each person opens their page.
import { Users } from 'lucide-react';
import { useMemo, type JSX } from 'react';
import { Skeleton } from '../../components/ui';
import { Link } from '../../lib/router';
import { screenPersonPath, type CreditEntry } from '../../lib/subscreen';
import { groupCreditsByRole } from '../../lib/subscreen/utils/credits';
import { personLinkProps, useWarmPeople } from '../person/personLink';
import { Portrait } from '../person/Portrait';
import '../../styles/screen-title.css';

function Person({ c }: { c: CreditEntry }) {
  const person = { displayName: c.displayName, ref: c.personRef };
  return (
    <Link to={screenPersonPath(person)} className="scr-person-chip" data-person={c.displayName} {...personLinkProps(person)}>
      <Portrait name={c.displayName} shape="round" />
      <span className="scr-person-text">
        <b className="truncate">{c.displayName}</b>
        {c.role === 'actor' && c.character ? <span className="truncate faint">as {c.character}</span> : null}
      </span>
    </Link>
  );
}

export function CastCrew({ credits, loading }: { credits: CreditEntry[] | undefined; loading: boolean }): JSX.Element {
  const groups = useMemo(() => groupCreditsByRole(credits ?? []), [credits]);
  useWarmPeople();
  return (
    <section className="scr-section scr-cast" aria-label="Cast and crew">
      <h2 className="scr-section-title">
        <Users aria-hidden="true" /> Cast &amp; crew
      </h2>
      {loading && !groups.length ? (
        <div className="scr-cast-list">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="scr-person-chip is-skeleton" aria-hidden="true">
              <Skeleton w={36} h={36} r={18} />
              <Skeleton h={12} w={110} />
            </div>
          ))}
        </div>
      ) : groups.length ? (
        groups.map((g) => (
          <div key={g.role} className="scr-cast-group" data-role={g.role}>
            <h3 className="scr-cast-role">{g.label}</h3>
            <div className="scr-cast-list">
              {g.items.map((c) => (
                <Person key={`${c.role}:${c.personRef.name}/${c.personRef.identifier}:${c.displayName}`} c={c} />
              ))}
            </div>
          </div>
        ))
      ) : (
        <p className="faint scr-empty-note">No cast or crew listed yet. Subscreen can add them from the title's page.</p>
      )}
    </section>
  );
}
