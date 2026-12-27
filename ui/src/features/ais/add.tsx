import { useState, type RefObject } from 'react';
import { t } from '../../lib/i18n';
import { AIS, type AiId } from '../../lib/ai-levels';
import { ICONS, Pop } from '../../components/controls';
import type { Desk } from './acts';
import { Mark } from './bits';
import { nameOf } from './data';

// Add an account: which AI, then a name for it. An AI without any account yet needs no name: its sign-in opens at once.
export function AddPanel({ desk, from, given, close, pick }: { desk: Desk; from: RefObject<HTMLElement | null>; given: AiId | ''; close: () => void; pick: (ai: AiId) => void }) {
  const [ai, setAi] = useState<AiId | ''>(given), [name, setName] = useState(''), [wrong, setWrong] = useState(false);
  const choose = (id: AiId) => {
    const main = desk.seats.find(seat => seat.ai === id && !seat.item.profile), any = desk.seats.some(seat => seat.ai === id && seat.state !== 'out');
    if (id !== 'openrouter' && any) { setAi(id); return; }
    close(); pick(id);
    if (id !== 'openrouter') desk.signIn(id, main?.item.profile || '');
  };
  const make = () => { const value = name.trim(); if (!value) { setWrong(true); return; } close(); pick(ai as AiId); desk.signIn(ai as AiId, null, value); };
  const title = ai ? t`Add a ${nameOf(ai)} account` : t('Add an account');
  return <Pop from={from} title={title} close={close} back={ai && !given ? () => setAi('') : null} end={Boolean(given)} page={ai} className="ais-add">
    {ai ? <form className="ais-form" onSubmit={event => { event.preventDefault(); make(); }}>
      <label><span>{t('Name for the new account')}</span><input className={`ctl-field${wrong ? ' missing' : ''}`} type="text" data-first maxLength={30} autoComplete="off" value={name} aria-invalid={wrong || undefined} onChange={event => { setName(event.target.value); setWrong(false); }} placeholder={t('Name for the new account, like work or personal')} /></label>
      {wrong ? <p className="ctl-wrong" role="alert">{t('Give the account a name first.')}</p> : null}
      <span className="ais-form-end"><button type="submit" className="ctl main">{t('Create and sign in')}</button></span>
    </form> : <div className="ctl-group">{AIS.map((id, index) => <button key={id} type="button" className="ctl-row" data-first={index ? undefined : true} onClick={() => choose(id)}><span className="ais-add-ai"><Mark ai={id} size={18} />{nameOf(id)}</span>{ICONS.next}</button>)}</div>}
  </Pop>;
}
