// A list that could not be loaded: what failed, why, and a way to try again.
import { errorText } from '../../lib/store';
import { Banner, Button } from '../ui';

export function LoadError({ what, error, busy, retry }: { what: string; error: unknown; busy?: boolean; retry(): void }) {
  return (
    <Banner
      tone="danger"
      action={
        <Button size="sm" loading={busy} onClick={retry}>
          Try again
        </Button>
      }
    >
      {what} {errorText(error)}
    </Banner>
  );
}
