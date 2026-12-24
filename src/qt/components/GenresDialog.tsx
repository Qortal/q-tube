// "Genres…" (a movie or series) or "Categories…" (a video) for its owner: what it is, changed in one
// step. Reads the listing fresh and whole and publishes it again under the same identifier with only
// that changed (lib/metaDoc.ts), so the poster, preview frames and every other key stay.
import { useQuery } from '@tanstack/react-query';
import { Tags } from 'lucide-react';
import { useState } from 'react';
import { HOST } from '../lib/core';
import { qort } from '../lib/format';
import {
  filedAs,
  filedAsKind,
  filedFrom,
  genreName,
  kindOf,
  oldChoice,
  pickedGenres,
  sameFiling,
  type Filed,
} from '../lib/genres';
import {
  fetchRawVideoDocument,
  genrePatch,
  republishVideoDocument,
} from '../lib/metaDoc';
import { errorText, isHubDecline, toast } from '../lib/store';
import { useUnitFee } from '../lib/unitFee';
import { CategoryIcon } from './CategoryIcon';
import { GenrePicker } from './GenrePicker';
import { KindChoice } from './KindChoice';
import { Banner, Button, Modal, Skeleton, Spinner } from './ui';

export function GenresDialog({
  name,
  metadataId,
  title,
  onClose,
}: {
  name: string;
  metadataId: string;
  title: string;
  onClose: () => void;
}) {
  const fee = useUnitFee();
  // Always the listing as it is on QDN now (never a cached copy): it is published again whole.
  const raw = useQuery({
    queryKey: ['raw-listing', name, metadataId],
    queryFn: () => fetchRawVideoDocument(name, metadataId),
    staleTime: 0,
    gcTime: 0,
    retry: 1,
  });
  const [draft, setDraft] = useState<Filed | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now: Filed = raw.data ? filedFrom(raw.data) : {};
  const value = draft ?? now;
  const kind = kindOf(value.category);
  const old = oldChoice(value);
  const picks = pickedGenres(value);
  const dirty = draft !== null && !sameFiling(draft, now);
  // A video without a category shows nowhere but on its channel.
  const enough =
    value.category != null && (picks.length > 0 || kind !== 'video');
  const set = (genres: readonly number[]) => setDraft(filedAs(kind, genres));

  const save = async () => {
    if (!raw.data) return;
    setError(null);
    setBusy(true);
    try {
      await republishVideoDocument({
        name,
        metadataId,
        raw: raw.data,
        patch: genrePatch(value),
      });
      toast.success(
        'Saved',
        'It shows under these once the node has the update.'
      );
      onClose();
    } catch (e) {
      if (!isHubDecline(e)) setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      dirty={dirty || busy}
      wide
      title={kind === 'video' ? 'Categories' : 'Genres'}
      icon={<Tags />}
      footer={
        <>
          {busy && (
            <span className="row gap-8 faint">
              <Spinner /> Confirm in {HOST}…
            </span>
          )}
          <span className="grow" />
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!raw.data || !dirty || !enough}
            onClick={() => void save()}
          >
            Save · {qort(fee, 2)}
          </Button>
        </>
      }
    >
      {raw.isLoading ? (
        <Skeleton h={240} r={12} />
      ) : raw.isError ? (
        <Banner tone="danger">{errorText(raw.error)}</Banner>
      ) : (
        <>
          <p className="genre-for truncate">
            For <b>{title || metadataId}</b>
          </p>
          <KindChoice
            value={kind}
            onChange={(k) => setDraft(filedAsKind(value, k))}
          />
          <GenrePicker
            key={kind}
            kind={kind}
            value={picks}
            onChange={set}
            ranked
            focus
          >
            {old && (
              <div className="genre-choice">
                <span>
                  “{old.name}” is two{' '}
                  {kind === 'video' ? 'categories' : 'genres'} now. Which fits
                  best?
                </span>
                {old.now.map((g) => (
                  <button
                    key={g}
                    type="button"
                    className="chip"
                    onClick={() => set([g])}
                  >
                    <CategoryIcon id={g} /> {genreName(g)}
                  </button>
                ))}
              </div>
            )}
          </GenrePicker>
          {error && <Banner tone="danger">{error}</Banner>}
        </>
      )}
    </Modal>
  );
}

export default GenresDialog;
