// "Watch next…" for the owner of a video: change the (at most two) videos that play after it.
// Reads the listing fresh and whole, changes only `watchNext`, and publishes it again under the
// same identifier (lib/metaDoc.ts), so the poster, preview frames and every other key stay.
import { useQuery } from '@tanstack/react-query';
import { ListVideo } from 'lucide-react';
import { useState } from 'react';
import { HOST } from '../lib/core';
import { qort } from '../lib/format';
import { fetchRawVideoDocument, parseWatchNext, republishVideoDocument, type WatchNextRef } from '../lib/metaDoc';
import { errorText, isHubDecline, toast } from '../lib/store';
import { useUnitFee } from '../lib/unitFee';
import { Banner, Button, Modal, Skeleton, Spinner } from './ui';
import { WatchNextPicker } from './WatchNextPicker';
import '../styles/upnext.css';

const sameList = (a: WatchNextRef[], b: WatchNextRef[]) =>
  a.length === b.length && a.every((x, i) => x.name.toLowerCase() === b[i].name.toLowerCase() && x.identifier === b[i].identifier);

export function WatchNextDialog({ name, metadataId, title, onClose }: { name: string; metadataId: string; title: string; onClose: () => void }) {
  const fee = useUnitFee();
  // Always the listing as it is on QDN now (never a cached copy): it is published again whole.
  const raw = useQuery({ queryKey: ['raw-listing', name, metadataId], queryFn: () => fetchRawVideoDocument(name, metadataId), staleTime: 0, gcTime: 0, retry: 1 });
  const initial = raw.data ? parseWatchNext(raw.data.watchNext, { name, identifier: metadataId }) : [];
  const [draft, setDraft] = useState<WatchNextRef[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = draft ?? initial;
  const dirty = draft !== null && !sameList(draft, initial);

  const save = async () => {
    if (!raw.data) return;
    setError(null);
    setBusy(true);
    try {
      await republishVideoDocument({ name, metadataId, raw: raw.data, patch: { watchNext: value.length ? value : undefined } });
      toast.success('Watch next saved. It shows once the node has the update.');
      onClose();
    } catch (e) {
      if (!isHubDecline(e)) {
        setError(errorText(e));
        toast.fail('Could not save Watch next', e);
      }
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
      title="Watch next"
      icon={<ListVideo />}
      footer={
        <>
          {busy && (
            <span className="row gap-8 faint wn-dialog-wait">
              <Spinner /> Confirm in {HOST}…
            </span>
          )}
          <span className="grow" />
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!raw.data || !dirty} onClick={() => void save()}>
            Save · {qort(fee, 2)}
          </Button>
        </>
      }
    >
      <div className="wn-dialog">
        <p className="faint wn-dialog-for">
          For <b>{title || metadataId}</b>
        </p>
        {raw.isLoading ? (
          <Skeleton h={160} r={12} />
        ) : raw.isError ? (
          <Banner tone="danger">{errorText(raw.error)}</Banner>
        ) : (
          <WatchNextPicker value={value} onChange={setDraft} owner={name} exclude={{ name, metadataId }} />
        )}
        <p className="faint wn-dialog-note">Saving publishes this video’s listing again with the same poster, preview frames and details. Only the Watch next list changes.</p>
        {error && <Banner tone="danger">{error}</Banner>}
      </div>
    </Modal>
  );
}

export default WatchNextDialog;
