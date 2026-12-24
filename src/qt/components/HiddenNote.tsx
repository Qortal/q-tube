import { EyeOff } from 'lucide-react';
import { HIDDEN_CHANNELS_PATH } from '../lib/hidden';
import { Link } from '../lib/router';

/**
 * What a list holds from channels you hid is left out; this says how much, and where to show them
 * again. `what` is what is counted ("video", "items"); without it the channels themselves are.
 */
export function HiddenNote({ n, what }: { n: number; what?: string }) {
  if (!n) return null;
  const are = n === 1 ? 'is' : 'are';
  return (
    <p className="faint hidden-note">
      <EyeOff /> {what ? `${n} ${what} from channels you hid ${are} not shown.` : `${n} ${n === 1 ? 'channel' : 'channels'} you hid ${are} not shown.`} <Link to={HIDDEN_CHANNELS_PATH}>Hidden channels</Link>
    </p>
  );
}
