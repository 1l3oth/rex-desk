import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { ChatEvent } from '../../lib/chat';
import { t } from '../../lib/i18n';
import { useUi } from '../../lib/ui-store';
import { WORK, type Habit } from '../welcome/work';
import '../welcome/week.css';

/** Under the answer of somebody from the ready team: work that fits them, again and again by itself. Gone once anything repeats or the person says no. */
export function AgentHabit({ agent, events }: { agent: { id: string; purpose?: string }; events: ChatEvent[] }) {
  const work = WORK.find(item => item.agent.job === agent.purpose), last = events.findLast(item => item.kind === 'human-message' || item.kind === 'agent-text');
  // The answer to a hello is no work yet, and neither is one that ends with a question.
  if (!work || last?.kind !== 'agent-text' || /[?？]\s*$/.test(last.text || '') || !events.some(item => item.kind === 'human-message' && !item.greeting)) return null;
  return <Offer key={agent.id} id={agent.id} habit={work.habit} />;
}

function Offer({ id, habit }: { id: string; habit: Habit }) {
  const say = useUi(state => state.say), key = `rex-habit-no-${id}`, [no, setNo] = useState(() => localStorage.getItem(key) === '1'), [state, setState] = useState<'' | 'busy' | 'made'>('');
  const has = useQuery({ queryKey: ['agent-habit', id], queryFn: () => api<unknown[]>(`/specialists/${id}/schedules`), enabled: !no });
  if (no || !has.data || (has.data.length && state !== 'made')) return null;
  const make = () => { setState('busy'); void api(`/specialists/${id}/schedules`, { method: 'POST', data: { id: `habit-${id}`, text: `${habit.what}. Do it, then tell me it is ready.`, ...habit.plan, workHours: false } }).then(() => { localStorage.setItem(key, '1'); setState('made'); }, (error: Error) => { setState(''); say(error.message, true); }); };
  return (
    <div className="msg wlw-under"><div className="avatar" aria-hidden="true" /><div className="bubble">
      {state === 'made' ? <p className="wlw-offer wlw-set" role="status"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>{t`${habit.when}, by itself`}</p>
        : <div className="wlw-offer" data-feature="agent-habit">
          <button type="button" className="btn small" disabled={state === 'busy'} onClick={make}>{`${habit.what}, ${habit.when.charAt(0).toLocaleLowerCase()}${habit.when.slice(1)}`}</button>
          <button type="button" className="btn small quiet" onClick={() => { localStorage.setItem(key, '1'); setNo(true); }}>{t('Not now')}</button>
        </div>}
    </div></div>
  );
}
