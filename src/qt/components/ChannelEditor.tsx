// Edit channel: the channel's description, in classic Q-Tube's format exactly, published under
// the channel's own name (so classic Q-Tube, LinQ and this app all show the same text).
import { useQuery } from '@tanstack/react-query';
import { PenLine, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { qort } from '../lib/format';
import { useChannel, useSaveChannelDescription, useSession } from '../lib/queries';
import { channelDescriptionToEdit, isMine } from '../lib/service';
import { confirmDialog, errorText, isHubDecline, toast } from '../lib/store';
import { useUnitFee } from '../lib/unitFee';
import { MentionBox } from './MentionBox';
import { RichText } from './RichText';
import { Avatar, Banner, Button, Modal, Skeleton } from './ui';
import '../styles/names.css';

export const CHANNEL_DESCRIPTION_MAX = 5000;

export function ChannelEditor({ name, open = true, onClose }: { name: string; open?: boolean; onClose: () => void }) {
  const ch = useChannel(name);
  const fee = useUnitFee();
  const save = useSaveChannelDescription(name);
  // Read for this window: a node that does not answer is not an empty description.
  const now = useQuery({ queryKey: ['chdesc-edit', name.toLowerCase()], queryFn: () => channelDescriptionToEdit(name), gcTime: 0, staleTime: Infinity, retry: 1 });
  const initial = now.data ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const text = draft ?? initial;
  const dirty = draft !== null && draft.trim() !== initial.trim();
  // Re-checked when the account signs in or its names change while the window is open.
  const own = useSession() != null && isMine(name);
  const channel = ch.data?.name ?? name;

  const leave = async () => {
    if (save.isPending) return;
    if (dirty) {
      const r = await confirmDialog({ title: 'Discard your changes?', body: 'What you wrote is not saved.', confirmLabel: 'Discard', tone: 'danger' });
      if (!r.ok) return;
    }
    onClose();
  };
  const run = async (next: string, done: string) => {
    setError(null);
    try {
      const published = await save.mutateAsync(next);
      toast.success(published ? done : 'Nothing to save', published ? 'Others see it within a minute or so.' : undefined);
      onClose();
    } catch (e) {
      if (!isHubDecline(e)) setError(errorText(e));
    }
  };
  const remove = async () => {
    const r = await confirmDialog({
      title: 'Remove the channel description?',
      body: `“${channel}” will show no description in Q-Tube. This publishes an empty description (one small publish fee).`,
      confirmLabel: 'Remove description',
      tone: 'danger',
    });
    if (r.ok) await run('', 'Description removed');
  };

  return (
    <Modal
      open={open}
      onClose={() => void leave()}
      dirty={dirty || save.isPending}
      wide
      title="Edit channel"
      icon={<PenLine />}
      footer={
        <>
          {initial && (
            <Button variant="ghost" icon={<Trash2 />} className="channel-editor-remove" disabled={save.isPending || !own} onClick={() => void remove()}>
              Remove description
            </Button>
          )}
          <span className="grow" />
          <Button variant="ghost" onClick={() => void leave()} disabled={save.isPending}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!own || !dirty || !now.isSuccess} onClick={() => void run(text.trim(), 'Channel description saved')}>
            Save · {qort(fee, 2)}
          </Button>
        </>
      }
    >
      <div className="channel-editor">
        <div className="channel-editor-who">
          <Avatar name={channel} size={40} />
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="truncate">
              <b>{channel}</b>
            </div>
            <div className="faint">
              Editing as <b>{channel}</b>
            </div>
          </div>
        </div>
        {!own && <Banner tone="warning">“{channel}” is not one of your names, so you cannot change its description.</Banner>}
        {now.isPending ? (
          <Skeleton h={120} r={12} />
        ) : now.isError ? (
          <Banner
            tone="danger"
            action={
              <Button size="sm" loading={now.isFetching} onClick={() => void now.refetch()}>
                Try again
              </Button>
            }
          >
            The description could not be read, so it cannot be changed yet.
          </Banner>
        ) : (
          <div className="field">
            <label htmlFor="channel-editor-text">Description</label>
            <MentionBox
              id="channel-editor-text"
              rows={7}
              maxLength={CHANNEL_DESCRIPTION_MAX}
              value={text}
              disabled={!own || save.isPending}
              placeholder="What is this channel about? Links are fine."
              onText={setDraft}
            />
            <div className="hint row" style={{ justifyContent: 'space-between', gap: 12 }}>
              <span>Line breaks and links are kept. Formatting from the classic editor (colours, bold) is replaced by plain text.</span>
              <span className="tabular" style={{ flex: 'none' }}>
                {text.length}/{CHANNEL_DESCRIPTION_MAX}
              </span>
            </div>
          </div>
        )}
        {text.trim() && (
          <div className="channel-editor-preview">
            <div className="channel-editor-preview-label">Preview</div>
            <p className="channel-about open"><RichText text={text.trim()} mentions="known" elsewhere /></p>
          </div>
        )}
        <p className="faint channel-editor-note">The channel picture is the name’s Qortal avatar: set it in Qortal Hub → Names.</p>
        {error && <Banner tone="danger">{error}</Banner>}
      </div>
    </Modal>
  );
}

export default ChannelEditor;
