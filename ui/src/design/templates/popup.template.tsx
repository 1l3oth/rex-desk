import { useState } from 'react';
import { Choice, ICONS, PopupButton, SwitchLine, t } from '..';

// A POPUP at a button. What is picked counts at once, so it needs no "Save". On a phone it is a sheet from the bottom by itself.
type Kept = { on: boolean; voice: string };
export function ExamplePopup({ kept, onChange }: { kept: Kept; onChange: (next: Kept) => void }) {
  return (
    <PopupButton word={t('Sound')} icon={ICONS.gear}>{() => (
      <>
        <SwitchLine label={t('On')} on={kept.on} onChange={on => onChange({ ...kept, on })} />
        <Choice whole label={t('Size')} value={kept.voice} onChange={voice => onChange({ ...kept, voice })} items={[['small', t('Small')], ['medium', t('Medium')], ['large', t('Large')]]} />
      </>
    )}</PopupButton>
  );
}

// What `npm run look` draws. It presses the button itself.
function Try({ on }: { on: boolean }) {
  const [kept, setKept] = useState<Kept>({ on, voice: 'medium' });
  return <ExamplePopup kept={kept} onChange={setKept} />;
}
export const place = 'over';
export const examples = { full: <Try on />, off: <Try on={false} /> };
