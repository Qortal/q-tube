import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, CloudUpload, Download, Loader2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { HOST } from '../lib/core';
import { timeAgo } from '../lib/format';
import { qk, useSession } from '../lib/queries';
import { noNameText, subscriptions } from '../lib/service';
import { checkNames, exportText, parseNames, saveTextFile } from '../lib/subsFile';
import { setSubscribed, useSync, syncNow } from '../lib/sync';
import { confirmDialog, isHubDecline, toast } from '../lib/store';
import { Button } from './ui';

function save() {
  syncNow().catch((e) => toast.fail('Could not save your subscriptions to QDN', e));
}

/** One line on the Subscriptions page: is the list saved for your other devices? */
export function SyncChip() {
  const session = useSession();
  const { phase, pending, lastSync, error } = useSync();
  if (!session || phase === 'off') return null;
  if (phase === 'pulling' || phase === 'waiting' || phase === 'publishing') {
    return (
      <span className="sync-chip" role="status">
        <Loader2 className="spin" /> {phase === 'publishing' ? 'Saving to QDN…' : phase === 'waiting' ? 'Fetching your saved list…' : 'Checking your other devices…'}
      </span>
    );
  }
  if (phase === 'error' || pending > 0) {
    return (
      <span className="sync-chip warn" role="status" title={error ?? undefined}>
        {phase === 'error' ? <AlertTriangle /> : <CloudUpload />}
        {phase === 'error' ? 'Not synced' : `${pending} change${pending === 1 ? '' : 's'} on this device only`}
        <button className="sync-chip-action" onClick={save}>
          {phase === 'error' ? 'Try again' : 'Sync'}
        </button>
      </span>
    );
  }
  return (
    <span className="sync-chip ok" role="status" title={lastSync ? `Checked ${timeAgo(lastSync)}` : undefined}>
      <Check /> Synced across your devices
    </span>
  );
}

/** The Settings card. */
export function SyncSettings() {
  const session = useSession();
  const { phase, name, pending, lastSync, error } = useSync();
  const busy = phase === 'pulling' || phase === 'publishing';
  if (!session) return <div className="faint">Sign in to keep your subscriptions in step on every device.</div>;
  if (!name) return <div className="faint">{noNameText('Your subscriptions stay on this device: syncing needs a Qortal name, which keeps the encrypted copy.')}</div>;
  return (
    <>
      <div className="settings-row">
        <div className="grow">
          <div className="settings-title">
            {phase === 'error' ? (
              'Last sync failed'
            ) : pending > 0 ? (
              `${pending} change${pending === 1 ? '' : 's'} not saved yet`
            ) : phase === 'waiting' ? (
              'Fetching your saved list…'
            ) : phase === 'publishing' ? (
              'Saving to QDN…'
            ) : !lastSync ? (
              'Checking your subscriptions…'
            ) : (
              <>
                <span className="hide-sm">Subscriptions</span>
                <span className="show-sm">Subs</span> synced
              </>
            )}
          </div>
          <div className="faint settings-hint">
            {phase === 'error' && error ? `${error} · ` : ''}
            {lastSync ? `Checked ${timeAgo(lastSync)}` : 'Not checked yet'}
          </div>
        </div>
        <Button size="sm" variant={pending > 0 || phase === 'error' ? 'primary' : undefined} loading={busy} onClick={save}>
          Sync now
        </Button>
      </div>
      <div className="faint settings-hint">
        Saved to QDN under {name}, encrypted so only your account can read it. Other devices pick up changes within a minute; each save costs the 0.01 QORT publish fee and asks for your OK in {HOST}.
      </div>
    </>
  );
}

/** Export to a file and import from one (Q-Tube, classic Q-Tube, YouTube Takeout CSV, or names one per line). */
export function SubsFileButtons() {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const doExport = async () => {
    try {
      const names = await subscriptions();
      if (!names.length) return toast.info('No subscriptions to export yet');
      await saveTextFile(`qtube-subscriptions-${new Date().toISOString().slice(0, 10)}.json`, exportText(names));
    } catch (e) {
      if (!isHubDecline(e)) toast.fail('Could not export', e);
    }
  };

  const doImport = async (file: File) => {
    try {
      const wanted = parseNames(await file.text());
      if (!wanted.length) return toast.fail('Nothing to import', new Error('No channel names found in that file.'));
      setBusy(`Checking 0/${wanted.length}…`);
      const { found, missing } = await checkNames(wanted, (n) => setBusy(`Checking ${n}/${wanted.length}…`));
      setBusy(null);
      const have = new Set((await subscriptions()).map((n) => n.toLowerCase()));
      const add = found.filter((n) => !have.has(n.toLowerCase()));
      if (!add.length) {
        return toast.info(found.length ? 'Already subscribed to all of them' : 'None of these channels are on Qortal', missing.length ? `${missing.length} not found: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''}` : undefined);
      }
      const { ok } = await confirmDialog({
        title: `Subscribe to ${add.length} channel${add.length === 1 ? '' : 's'}?`,
        body: (
          <div className="col gap-8">
            <div className="faint">{add.slice(0, 12).join(', ')}{add.length > 12 ? ` and ${add.length - 12} more` : ''}</div>
            {found.length > add.length && <div className="faint">{found.length - add.length} already subscribed.</div>}
            {missing.length > 0 && <div className="faint">{missing.length} not on Qortal: {missing.slice(0, 6).join(', ')}{missing.length > 6 ? '…' : ''}</div>}
          </div>
        ),
        confirmLabel: 'Subscribe',
      });
      if (!ok) return;
      await setSubscribed(add, true);
      void qc.invalidateQueries({ queryKey: qk.subs });
      void qc.invalidateQueries({ queryKey: ['channel'] });
      toast.success(`Subscribed to ${add.length} channel${add.length === 1 ? '' : 's'}`);
    } catch (e) {
      setBusy(null);
      toast.fail('Could not import', e);
    }
  };

  return (
    <div className="settings-row">
      <div className="grow">
        <div className="settings-title">Export or import</div>
        <div className="faint settings-hint">{busy ?? 'A file from Q-Tube, a YouTube subscriptions.csv, or channel names one per line.'}</div>
      </div>
      <div className="row gap-8 wrap">
        <Button size="sm" icon={<Download />} onClick={() => void doExport()}>
          Export
        </Button>
        <Button size="sm" icon={<Upload />} loading={Boolean(busy)} onClick={() => input.current?.click()}>
          Import
        </Button>
        <input
          ref={input}
          type="file"
          hidden
          accept=".json,.csv,.txt,application/json,text/csv,text/plain"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void doImport(f);
          }}
        />
      </div>
    </div>
  );
}
