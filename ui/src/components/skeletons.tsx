import { t } from '../lib/i18n';
import { Stage } from '../classic/stage';

// Loading views for the routes, kept apart from the pages so the start file does not pull a whole page in.
export function FeedSkeleton() {
  return (
    <div className="feed-skel" aria-label={t('Loading the conversation…')}>
      {[62, 38, 74, 46].map((width, index) => <div key={index} className={`skel skel-bubble${index % 2 ? ' mine' : ''}`} style={{ width: `${width}%` }} />)}
    </div>
  );
}

export function ChatSkeleton() {
  return <div className="chat"><div className="chat-head"><div className="skel skel-line" style={{ width: 180 }} /></div><div className="feed"><div className="feed-inner"><FeedSkeleton /></div></div></div>;
}

export function RoomSkeleton() {
  return <Stage title={t('Meeting room')}><div className="feed-skel" aria-label={t('Loading…')}>{[62, 38, 74, 46].map((width, index) => <div key={index} className={`skel skel-bubble${index % 2 ? ' mine' : ''}`} style={{ width: `${width}%` }} />)}</div></Stage>;
}
