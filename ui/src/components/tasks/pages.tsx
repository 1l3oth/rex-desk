import { InboxPage } from './inbox';
import { TasksPage } from './list';
import { TaskPage } from './task';

export function TaskSection({ section, id = '' }: { section: string; id?: string }) {
  if (section === 'inbox') return <InboxPage />;
  if (section === 'task') return <TaskPage id={id} />;
  return <TasksPage />;
}
