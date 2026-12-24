// The forms' footer: what is still missing, or a summary, and the Review button. Review opens
// only when nothing required is missing (title, file, a confirmed and valid year) and nothing
// holds it back (a poster still being prepared).
import { ClipboardCheck } from 'lucide-react';

export function FormFoot({ missing, blocked, summary, busy, onReview }: { missing: string[]; blocked?: string; summary: string; busy: boolean; onReview: () => void }) {
  const ready = !missing.length && !blocked && !busy;
  const list = missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}` : missing[0];
  return (
    <footer className="pub-foot pt-foot">
      <div className="pub-foot-info" role="status" aria-live="polite">
        {missing.length || blocked ? <span className="pt-missing">{missing.length ? `Add ${list} to continue.` : blocked}</span> : <span>{summary}</span>}
      </div>
      <div className="pub-foot-actions">
        <button type="button" className="btn btn-primary pub-go" disabled={!ready} aria-disabled={!ready} onClick={() => ready && onReview()}>
          <ClipboardCheck aria-hidden="true" />
          Review
        </button>
      </div>
    </footer>
  );
}

/** While the form's code arrives (or when it did not), in the same body and footer. */
export function FormLoading({ failed, retry }: { failed: boolean; retry: () => void }) {
  return (
    <>
      <div className="pub-body pt-body pt-loading">
        {failed ? (
          <div className="pub-note danger" role="alert">
            <div>
              The form could not be loaded.{' '}
              <button type="button" className="pub-link" onClick={retry}>
                Try again
              </button>
            </div>
          </div>
        ) : (
          <p className="pub-hint pub-center" role="status">
            <span className="spinner" aria-hidden="true" /> Loading…
          </p>
        )}
      </div>
      <FormFoot missing={[]} summary="" busy onReview={() => undefined} />
    </>
  );
}
