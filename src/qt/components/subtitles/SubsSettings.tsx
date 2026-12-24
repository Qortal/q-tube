import { Captions } from 'lucide-react';
import type { ReactNode } from 'react';
import { forgetVideoChoices, setSubsPrefs, useSubsPrefs, type SubsBg, type SubsColor, type SubsSize } from '../../lib/subtitles/prefs';
import { confirmDialog, toast } from '../../lib/store';
import { Button, Segmented, Switch } from '../ui';
import { SubsSample } from './SubsMenu';

function Row({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="settings-row">
      <div className="grow">
        <div className="settings-title">{title}</div>
        {hint && <div className="faint settings-hint">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

/** Settings → Subtitles: what comes on by itself, and how the lines look. */
export default function SubsSettings() {
  const p = useSubsPrefs();
  return (
    <section className="card settings-card">
      <h3>
        <Captions /> Subtitles
      </h3>
      <Row title="Turn on subtitles I chose before" hint="The next video starts with subtitles in the same language when it has them. Press c in the player to turn them on or off.">
        <Switch checked={p.on} onChange={(on) => setSubsPrefs({ on })} label="Turn on subtitles I chose before" />
      </Row>
      <Row title="Prefer subtitles for deaf and hard of hearing (CC)" hint="With sounds and who is speaking, when a video has them.">
        <Switch checked={p.preferCC} onChange={(preferCC) => setSubsPrefs({ preferCC })} label="Prefer subtitles for deaf and hard of hearing" />
      </Row>
      <Row title="Show forced subtitles when subtitles are off" hint="Signs and lines in other languages, in your language.">
        <Switch checked={p.showForced} onChange={(showForced) => setSubsPrefs({ showForced })} label="Show forced subtitles when subtitles are off" />
      </Row>
      <Row title="Size">
        <Segmented<SubsSize> value={p.size} onChange={(size) => setSubsPrefs({ size })} options={(['S', 'M', 'L', 'XL'] as const).map((v) => ({ value: v, label: v }))} />
      </Row>
      <Row title="Background">
        <Segmented<SubsBg>
          value={p.bg}
          onChange={(bg) => setSubsPrefs({ bg })}
          options={[
            { value: 'box', label: 'Box' },
            { value: 'outline', label: 'Outline' },
            { value: 'solid', label: 'Solid' },
          ]}
        />
      </Row>
      <Row title="Colour">
        <Segmented<SubsColor>
          value={p.color}
          onChange={(color) => setSubsPrefs({ color })}
          options={[
            { value: 'white', label: 'White' },
            { value: 'yellow', label: 'Yellow' },
          ]}
        />
      </Row>
      <div className="subs-settings-sample">
        <SubsSample prefs={p} />
      </div>
      <Row title="Forget subtitle choices for every video" hint="The language, timing and Off chosen for each video on this device.">
        <Button
          size="sm"
          onClick={async () => {
            const { ok } = await confirmDialog({ title: 'Forget subtitle choices?', body: 'The choices made for each video on this device are removed. Your language and style stay.', confirmLabel: 'Forget', tone: 'danger' });
            if (!ok) return;
            forgetVideoChoices();
            toast.success('Subtitle choices forgotten');
          }}
        >
          Forget
        </Button>
      </Row>
    </section>
  );
}
