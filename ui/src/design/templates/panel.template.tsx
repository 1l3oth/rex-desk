import { useState } from 'react';
import { Block, Button, Buttons, Choice, Loading, Problem, SwitchLine, TextField, t } from '..';

// A PANEL: things that belong together, set by the person. It stands in a Page or in Blocks.
type Kept = { name: string; sound: boolean; size: string };
type Props = { /** undefined: still loading. */ kept?: Kept; failed?: boolean; onAgain: () => void; onSave: (next: Kept) => void };

function Fields({ kept, onSave }: { kept: Kept; onSave: Props['onSave'] }) {
  const [now, setNow] = useState(kept), set = (part: Partial<Kept>) => setNow({ ...now, ...part });
  return (
    <>
      <TextField label={t('Name')} value={now.name} onChange={name => set({ name })} wrong={now.name.trim() ? '' : t('Write a name first')} />
      <Choice whole label={t('Size')} value={now.size} onChange={size => set({ size })} items={[['small', t('Small')], ['medium', t('Medium')], ['large', t('Large')]]} />
      <SwitchLine label={t('Sound')} on={now.sound} onChange={sound => set({ sound })} />
      <Buttons><Button kind="main" off={!now.name.trim()} onClick={() => onSave(now)}>{t('Save')}</Button></Buttons>
    </>
  );
}
export function ExamplePanel({ kept, failed, onAgain, onSave }: Props) {
  return (
    <Block title={t('Appearance')}>
      {failed ? <Problem title={t('Could not load this.')} onRetry={onAgain} /> : null}
      {!failed && !kept ? <Loading rows={2} /> : null}
      {kept ? <Fields kept={kept} onSave={onSave} /> : null}
    </Block>
  );
}

// What `npm run look` draws. Keep all five.
const no = () => undefined, acts = { onAgain: no, onSave: no }, KEPT = { name: 'App Agent', sound: true, size: 'medium' };
export const place = 'panel';
export const examples = {
  full: <ExamplePanel kept={KEPT} {...acts} />,
  empty: <ExamplePanel kept={{ ...KEPT, name: '' }} {...acts} />,
  loading: <ExamplePanel {...acts} />,
  problem: <ExamplePanel failed {...acts} />,
  long: <ExamplePanel kept={{ ...KEPT, name: 'The agent that writes the weekly report for everyone' }} {...acts} />,
};
