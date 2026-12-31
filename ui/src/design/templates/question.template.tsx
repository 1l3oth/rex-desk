import { Button, ask, t } from '..';

// A QUESTION to the person: one short sentence, and only what the person cannot know under it. Never ask what can be undone: do it, and offer "Undo".
export function ExampleQuestion({ name, onDelete }: { name: string; onDelete: () => void }) {
  const press = async () => {
    // danger: something is gone afterwards. "Go back" then stands first and is the main button.
    if (await ask({ title: t`Delete the group ${name}?`, why: t('Its agents stay. They go back to the agent list.'), yes: t('Delete'), danger: true })) onDelete();
  };
  return <Button kind="danger" onClick={() => void press()}>{t('Delete group')}</Button>;
}

// What `npm run look` draws. It presses the button itself.
export const place = 'over';
export const examples = {
  full: <ExampleQuestion name="Notes app" onDelete={() => undefined} />,
  long: <ExampleQuestion name="Everything that has to be ready before the first of March" onDelete={() => undefined} />,
};
