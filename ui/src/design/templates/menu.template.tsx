import { ICONS, Menu, ask, t } from '..';

// A MENU: every row does one thing at once. What takes something away stands last, after a line, and asks first.
type Props = { name: string; /** Work that runs at this moment. */ muted: boolean; onRename: () => void; onMute: (on: boolean) => void; onDelete: () => void };
export function ExampleMenu({ name, muted, onRename, onMute, onDelete }: Props) {
  const remove = async () => { if (await ask({ title: t`Delete the group ${name}?`, yes: t('Delete'), danger: true })) onDelete(); };
  return (
    <Menu word={t('More')} icon={ICONS.dots} rows={[
      { kind: 'run', label: t('Rename'), run: onRename },
      { kind: 'switch', label: t('Do not disturb'), on: muted, onChange: onMute },
      { kind: 'line' },
      { kind: 'run', label: t('Delete'), danger: true, run: () => void remove() },
    ]} />
  );
}

// What `npm run look` draws. It presses the button itself.
const no = () => undefined, acts = { onRename: no, onMute: no, onDelete: no };
export const place = 'over';
export const examples = { full: <ExampleMenu name="Notes app" muted {...acts} />, off: <ExampleMenu name="Notes app" muted={false} {...acts} /> };
