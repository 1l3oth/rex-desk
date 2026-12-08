import { useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { showOverlay } from '../overlay';
import { Picker } from '../picker';

// Away mode: the agents of a group chat find unfinished work and carry on together while the person is away.
type Room = { id: string; name: string; members: { id: string; name?: string }[] };
function Away({ room, close }: { room: Room; close: () => void }) {
  const [goal, setGoal] = useState(''), [hours, setHours] = useState('8'), [every, setEvery] = useState('auto'), box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  const lead = room.members.some(member => member.id === 'main') ? t('Rex Agent') : room.members[0]?.name || t('The first agent');
  const start = async (event: React.FormEvent) => {
    event.preventDefault();
    try { await api(`/rooms/${room.id}/away`, { method: 'PUT', data: { on: true, goal, hours: Number(hours), every: every === 'auto' ? 'auto' : Number(every) } }); close(); useUi.getState().say(t('Away mode is on. See you later.')); await queryClient.refetchQueries({ queryKey: ['state'] }); }
    catch (error) { useUi.getState().say((error as Error).message, true); }
  };
  return (
    <div className="dialog-back" onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <form className="dialog away-dialog" onSubmit={event => void start(event)}><h2>{t`Away mode`}</h2>
        <p className="muted">{t`The agents in ${room.name} find unfinished tasks, try to finish them, and work together with each other while you are away. ${lead} leads: it checks in on a schedule and hands out the next step. Risky things (push, merge, deleting data, production, messages to other people) wait for you. Writing in the room ends it, and you get a "While you were away" summary.`}</p>
        <label>{t`What should they work on? (optional)`}<textarea ref={box} name="goal" rows={2} maxLength={600} value={goal} onChange={event => setGoal(event.target.value)} placeholder={t`Leave empty to let them find unfinished tasks. Or: finish the database move, then test the login`} /></label>
        <div className="away-row">
          <label>{t`For`}<Picker id="away-hours" label={t`For`} value={hours} onChange={setHours} items={[['0', t`Until I am back`], ['1', t`1 hour`], ['3', t`3 hours`], ['8', t`8 hours`], ['24', t`24 hours`]].map(([value, label]) => ({ value, label }))} /></label>
          <label>{t`Check in every`}<Picker id="away-every" label={t`Check in every`} value={every} onChange={setEvery} items={[['auto', t`Auto: the lead decides`], ['10', t`10 minutes`], ['30', t`30 minutes`], ['60', t`1 hour`], ['120', t`2 hours`]].map(([value, label]) => ({ value, label }))} /></label>
        </div>
        <div className="row"><button className="btn primary">{t`Start away mode`}</button><button type="button" className="btn" onClick={close}>{t`Cancel`}</button></div>
      </form>
    </div>
  );
}
export const openAway = (room: Room) => showOverlay(close => <Away room={room} close={close} />);
