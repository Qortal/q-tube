// Where the movie file or the episode files are dropped or chosen, and the public-node note for
// files a public node may refuse (PublishFlow's wording).
import clsx from 'clsx';
import { AlertTriangle, Film, FolderOpen } from 'lucide-react';
import { useRef } from 'react';
import { isGo } from '../../../lib/core';
import { isSubtitleFile, SUBTITLE_ACCEPT } from '../../../lib/subtitles/drafts';
import { toast } from '../../../lib/store';
import { MAX_VIDEO_BYTES, PUBLIC_NODE_FILE_LIMIT } from '../../../lib/publishVideo';
import { takeSubtitleFiles } from '../../subtitles/SubsEdit';
import { useFileDrop } from './useTitleForm';
import { isVideoFile, VIDEO_ACCEPT } from './util';

/** Keeps the video files under QDN's 2 GB limit; says which were left out and why. */
function acceptVideos(files: File[]): File[] {
  const ok: File[] = [];
  const refused: string[] = [];
  for (const f of files) {
    if (!isVideoFile(f)) refused.push(`${f.name}: not a video file`);
    else if (f.size > MAX_VIDEO_BYTES) refused.push(`${f.name}: larger than 2 GB`);
    else ok.push(f);
  }
  if (refused.length) toast.error(refused.length === 1 ? 'This file can’t be published' : 'These files can’t be published', refused.slice(0, 4).join('\n'));
  return ok;
}

export function VideoDrop({ multiple, disabled, label, hint, onFiles, compact, subtitles }: { /** Subtitle files are taken too, for the video their name fits. */ subtitles?: boolean; multiple?: boolean; disabled?: boolean; label: string; hint: string; onFiles: (files: File[]) => void; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const take = (picked: File[]) => {
    const subs = subtitles ? picked.filter(isSubtitleFile) : [];
    if (subs.length) void takeSubtitleFiles(subs);
    const files = subs.length ? picked.filter((f) => !isSubtitleFile(f)) : picked;
    if (!files.length) return;
    // One video: the first one among the files, so its subtitles or poster may be dropped with it.
    const ok = acceptVideos(multiple ? files : [files.find(isVideoFile) ?? files[0]]);
    if (ok.length) onFiles(ok);
  };
  const drop = useFileDrop(take, disabled);
  return (
    <div className={clsx('pt-drop', drop.over && 'over', compact && 'compact')} {...drop.props}>
      <input
        ref={input}
        type="file"
        accept={subtitles && !isGo() ? `${VIDEO_ACCEPT},${SUBTITLE_ACCEPT}` : VIDEO_ACCEPT}
        multiple={multiple}
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) take(files);
        }}
      />
      {!compact && <Film className="pt-drop-icon" aria-hidden="true" />}
      <span className="pt-drop-text">{hint}</span>
      <button type="button" className="btn btn-primary btn-sm" disabled={disabled} onClick={() => input.current?.click()}>
        <FolderOpen aria-hidden="true" />
        {label}
      </button>
    </div>
  );
}

/** PublishFlow's public-node warning, for the files of this title (video files and trailer). */
export function PublicNodeNote({ files, noun }: { files: File[]; noun: string }) {
  const big = files.filter((f) => f.size > PUBLIC_NODE_FILE_LIMIT).length;
  if (!big) return null;
  const which = files.length === 1 ? `this ${noun}` : big === 1 ? `one of these ${noun}s` : big === files.length ? `these ${noun}s` : `${big} of these ${noun}s`;
  return (
    <div className="pub-note warning pt-public-node">
      <AlertTriangle aria-hidden="true" />
      <div>
        You are connected through a public node. Public nodes may refuse files over 1 MB, so {which} may not publish. A Qortal node of your own takes large videos.
      </div>
    </div>
  );
}
