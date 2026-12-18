import { Viewer, openImage } from '../chat/viewer';
import { InboxPage } from './inbox';
import { TasksPage } from './list';
import { TaskPage } from './task';

// A picture in a question, description or comment opens in the lightbox, with the page's other pictures beside it.
function enlarge(event: React.MouseEvent<HTMLElement>) {
  const picture = (event.target as Element).closest<HTMLImageElement>('img.md-media');
  if (!picture) return;
  event.preventDefault();
  openImage(picture.src, [...event.currentTarget.querySelectorAll<HTMLImageElement>('img.md-media')].map(item => ({ src: item.src, alt: item.alt })));
}

export function TaskSection({ section, id = '' }: { section: string; id?: string }) {
  const page = section === 'inbox' ? <InboxPage linked={id} /> : section === 'task' ? <TaskPage id={id} /> : <TasksPage />;
  return <><div className="md-in" onClick={enlarge}>{page}</div><Viewer /></>;
}
