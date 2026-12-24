// A file's quality: read from the video's frame size with its snapshots (Subscreen
// qualityFromDimensions), and editable once read.
import type { VideoFrames } from '../../../lib/subscreen/utils/videoExtracts';
import type { TitlePort } from './port';

export function QualitySelect({ port, frames, disabled, label, onChange }: { port: TitlePort; frames?: VideoFrames; disabled?: boolean; label: string; onChange: (quality: number | undefined) => void }) {
  const ready = frames?.status === 'done';
  const value = frames?.quality;
  return (
    <select
      className="select pt-quality"
      aria-label={label}
      value={value ?? ''}
      disabled={disabled || !ready}
      title={ready ? undefined : 'Read from the file with its snapshots'}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined)}
    >
      <option value="">{ready ? 'Unknown' : 'Reading…'}</option>
      {port.media.QUALITY_STEPS.map((q) => (
        <option key={q} value={q}>
          {port.media.formatQuality(q)}
        </option>
      ))}
    </select>
  );
}
