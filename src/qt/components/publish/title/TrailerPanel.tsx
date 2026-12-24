// The trailer published with a movie or series (Subscreen TrailerSlot/TrailerPanel, file only):
// choose a video, see it in a plain player, change or remove it.
import { AlertTriangle, CheckCircle2, Clapperboard, Trash2 } from 'lucide-react';
import { useCallback, useRef } from 'react';
import { bytes } from '../../../lib/format';
import { toast } from '../../../lib/store';
import { MAX_VIDEO_BYTES, PUBLIC_NODE_FILE_LIMIT } from '../../../lib/publishVideo';
import { PlaybackWarning } from './PlaybackWarning';
import type { TitlePort } from './port';
import { usePlaybackProblems } from './useTitleForm';
import { isVideoFile, VIDEO_ACCEPT } from './util';

/** A plain player for a picked file; the object URL lives as long as the element shows this file. */
function FilePreview({ file, poster }: { file: File; poster?: string }) {
  const attach = useCallback(
    (el: HTMLVideoElement | null) => {
      if (!el) return;
      const url = URL.createObjectURL(file);
      el.src = url;
      return () => {
        el.removeAttribute('src');
        el.load();
        URL.revokeObjectURL(url);
      };
    },
    [file],
  );
  return <video ref={attach} className="pt-trailer-video" controls playsInline preload="metadata" poster={poster} />;
}

export function TrailerPanel({
  port,
  file,
  poster,
  publicNode,
  disabled,
  onChange,
}: {
  port: TitlePort;
  file?: File;
  poster?: string;
  publicNode: boolean;
  disabled?: boolean;
  onChange: (file: File | undefined) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const problemsFor = usePlaybackProblems(port, [file]);
  const problems = problemsFor(file) || [];

  const choose = (chosen?: File) => {
    if (!chosen) return;
    if (!isVideoFile(chosen)) {
      toast.error('Trailer', 'Choose a video file for the trailer.');
      return;
    }
    if (chosen.size > MAX_VIDEO_BYTES) {
      toast.error('Trailer', 'The trailer is larger than 2 GB. Choose a smaller file.');
      return;
    }
    onChange(chosen);
  };

  return (
    <section className="pt-trailer" aria-label="Trailer">
      <input
        ref={input}
        type="file"
        accept={VIDEO_ACCEPT}
        hidden
        onChange={(e) => {
          choose(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {!file ? (
        <>
          <button type="button" className="btn btn-sm btn-block" disabled={disabled} onClick={() => input.current?.click()}>
            <Clapperboard aria-hidden="true" />
            Add trailer
          </button>
          <span className="pt-muted pt-center">Recommended. Published with your title.</span>
        </>
      ) : (
        <>
          <div className="pt-trailer-head">
            <CheckCircle2 aria-hidden="true" />
            <span className="truncate" title={file.name}>
              Trailer · {file.name}
            </span>
          </div>
          <FilePreview file={file} poster={poster} />
          <span className="pt-muted">{`${bytes(file.size)} · published with your title`}</span>
          {publicNode && file.size > PUBLIC_NODE_FILE_LIMIT && (
            <div className="pub-note warning">
              <AlertTriangle aria-hidden="true" />
              <div>Public nodes may refuse files over 1 MB, so the trailer may not publish.</div>
            </div>
          )}
          <PlaybackWarning port={port} files={problems.length ? [{ name: file.name, problems }] : []} noun="trailer" />
          <div className="pt-row">
            <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => input.current?.click()}>
              Choose another
            </button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={disabled} onClick={() => onChange(undefined)}>
              <Trash2 aria-hidden="true" />
              Remove trailer
            </button>
          </div>
        </>
      )}
    </section>
  );
}
