import { useState } from 'react';
import { motion } from 'motion/react';
import { locale, t } from '../../lib/i18n';
import type { AiId } from '../../lib/ai-levels';
import { ICONS } from '../../components/controls';
import { ModelPick } from '../../components/model-pick';
import { serviceOf, toolOf, type Desk, type HiddenSignIn } from './acts';
import { EASE, Face, SOFT, crewText } from './bits';
import { planOf, roundMoney, when, type Limit, type Profile, type Seat } from './data';

// The card under the glasses: everything about one account, and what can be done with it.
const folderText = (item: Profile) => { const label = String(item.label || ''), folder = label.match(/\.(?:claude|codex|gemini)(?:-([\w-]+?))?(?:-profile)?$/i); return /^Orca profile/i.test(label) ? t('Orca profile') : folder ? (folder[1] ? t`${folder[1][0].toUpperCase() + folder[1].slice(1)} profile` : t('Main profile')) : label; };
const clock = (at: number) => new Date(at).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });

const Bar = ({ left }: { left: number }) => <i><motion.b initial={false} animate={{ width: `${left}%` }} transition={SOFT} /></i>;
const Limits = ({ limits }: { limits: Limit[] }) => <div className="ais-limits">{limits.map(({ key, name, level }) => <div key={key}><span>{name}</span><Bar left={level.left} /><strong>{level.left}%</strong><small>{level.back ? t`full again ${when(level.back)}` : ''}</small></div>)}</div>;

export const KEY_FIELD = 'ais-key';
// OpenRouter has no accounts: one key (checked, kept encrypted, never shown again) and the model its agents use.
export function KeyForm({ desk, had, done }: { desk: Desk; had: boolean; done?: () => void }) {
  const [key, setKey] = useState('');
  const save = async () => { const value = key.trim(); setKey(''); if (await desk.saveKey(value)) done?.(); };
  return <form className="ais-form" onSubmit={event => { event.preventDefault(); void save(); }}>
    <label><span>{t('API key')}</span><input id={KEY_FIELD} className="ctl-field" type="password" autoComplete="off" spellCheck={false} value={key} onChange={event => setKey(event.target.value)} placeholder={had ? t('Paste a new key') : 'sk-or-v1-…'} /></label>
    <span className="ais-form-end"><button type="submit" className="ctl main" disabled={desk.keyBusy}>{desk.keyBusy ? t('Checking…') : t('Check and save')}</button>
      {done ? <button type="button" className="ctl text" onClick={done}>{t('Cancel')}</button> : null}<a href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener">{t('Get a key')}</a></span>
    <p className="ais-fine">{t('The key stays encrypted on this computer and is never shown in a chat.')}</p>
  </form>;
}
const RouterIntro = () => <p className="ais-fine">{t('Agents on OpenRouter run through Claude Code with your OpenRouter key. You pay OpenRouter for what they use.')}</p>;

export function NoKey({ desk }: { desk: Desk }) {
  return <motion.section className="ais-card ais-detail" data-ai="openrouter" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease: EASE }}>
    <header><b>{t('Add your key')}</b><small>{t('No key yet.')}</small></header><RouterIntro /><KeyForm desk={desk} had={false} />
  </motion.section>;
}

function Router({ desk, seat }: { desk: Desk; seat: Seat }) {
  const { item, level } = seat, models = desk.snap?.choices?.providers?.openrouter, [asked, setAgain] = useState(false), again = asked || !item.loggedIn && !item.checking;
  return <>
    <div className="ais-limits">
      {item.credit && level ? <div><span>{t('Credit')}</span><Bar left={level.left} /><strong>{level.left}%</strong><small>{t`of ${roundMoney(item.credit.of)} added`}</small></div> : null}
      <div className="wide"><span>{t('Key')}</span><span className="ais-key">{item.account ? <code>{item.account}</code> : null}{item.loggedIn ? <em className="ais-using">{t('Key works')}</em> : item.checking ? <small>{t('Checking…')}</small> : <em className="ais-bad">{item.error || t('OpenRouter did not accept the saved key.')}</em>}</span></div>
      {item.loggedIn ? <div className="wide"><span id="ais-model">{t('Model')}</span><ModelPick id="ais-ormodel" labelId="ais-model" ai="openrouter" aiLabel={t('OpenRouter')} field value={desk.snap?.config?.models?.openrouter || ''} models={models?.models || []} error={models?.modelsError} lead={[{ value: '', label: t('Claude Sonnet, latest') }]} onChange={desk.routerModel} /></div> : null}
    </div>
    {again ? <KeyForm desk={desk} had done={item.loggedIn ? () => setAgain(false) : undefined} /> : null}
    <footer><Crew seat={seat} />{again ? null : <button type="button" className="ctl text" onClick={() => setAgain(true)}>{t('New key')}</button>}<button type="button" className="ctl text" onClick={desk.dropKey}>{t('Remove key')}</button></footer>
  </>;
}

const Crew = ({ seat }: { seat: Seat }) => <span className="ais-who">{seat.crew.slice(0, 6).map(rider => <Face key={rider.id} rider={rider} size={22} />)}<small title={seat.crew.map(rider => rider.name).join(', ')}>{crewText(seat.crew)}</small></span>;

export function Detail({ desk, seat }: { desk: Desk; seat: Seat }) {
  const { ai, item, state, use } = seat, router = ai === 'openrouter', here = state === 'in' || state === 'check', busy = desk.waiting === ai;
  const signIn = (text: string) => <button type="button" className="ctl main" disabled={busy} onClick={() => desk.signIn(ai, item.profile)}>{text}</button>;
  const facts = [item.account, folderText(item), item.checking ? t('Checking…') : '', here && seat.at ? t`as of ${clock(seat.at)}` : ''].filter((text, index, all) => text && all.indexOf(text) === index).join(' · ');
  const none = !desk.seats.some(other => other.ai === ai && other.state !== 'out'), site = ai === 'codex' ? 'chatgpt.com' : ai === 'gemini' ? 'google.com' : 'claude.ai';
  return <motion.section className="ais-card ais-detail" data-ai={ai} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease: EASE }}>
    <header><b>{seat.name}</b><small>{planOf(seat)}</small><span />
      {use ? <em className="ais-using">{ICONS.tick}{t('In use')}</em> : router ? null : here ? <button type="button" className="ctl main" onClick={() => desk.take(seat)}>{t('Use this one')}</button> : signIn(state === 'same' ? t('Sign in again') : t('Sign in'))}</header>
    {router ? <Router key={item.account} desk={desk} seat={seat} /> : <>
      {facts ? <p className="ais-fine one" title={`${facts}\n${item.label}`}>{facts}</p> : null}
      {here ? seat.limits.length ? <Limits limits={seat.limits} /> : <p className="ais-fine">{t('Shows after an agent works on it')}</p>
        : state === 'same' ? <p className="ais-fine">{t`Same account as ${item.sameAs?.account || item.sameAs?.label || ''}`}. {t`To add a different account here, first sign out of ${site} in your browser (or pick the other email when it asks), then press Sign in again.`} {t("Signing in with another email replaces this folder's sign-in, also for other tools that use this folder.")}</p>
          : none ? <p className="ais-fine">{t`No ${serviceOf(ai)} account is signed in yet. Press Sign in: Rex Desk installs ${toolOf(ai)} if this computer does not have it yet, and opens the sign-in in your browser.`}</p> : null}
      {here || item.removable ? <footer>{here ? <Crew seat={seat} /> : <span className="ais-who" />}{here ? <button type="button" className="ctl text" onClick={() => desk.signOut(seat)}>{t('Sign out')}</button> : null}{item.removable ? <button type="button" className="ctl text" onClick={() => desk.remove(seat)}>{t('Remove')}</button> : null}</footer> : null}
    </>}
  </motion.section>;
}

function ByCode({ job, send }: { job: HiddenSignIn; send: (code: string) => void }) {
  if (!job.url && !job.codeAsked) return null;
  const give = (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); const input = event.currentTarget.elements.namedItem('code') as HTMLInputElement; send(input.value.trim()); input.value = ''; };
  return <form className="ais-line ais-code" onSubmit={give}>
    {job.url ? <a href={job.url} target="_blank" rel="noopener">{t('Open the sign-in page')}</a> : null}
    {job.codeAsked && !job.codeSent ? <><label>{t('Paste the code here')}<input name="code" className="ctl-field" autoComplete="off" spellCheck={false} maxLength={2000} required /></label><button type="submit" className="ctl">{t('Send')}</button></> : null}
    {job.codeProblem ? <span role="alert">{t(job.codeProblem)}</span> : null}
  </form>;
}

// What a sign-in, a sign-out or a check says: beside the glasses, where the person is looking.
export function Lines({ desk }: { desk: Desk }) {
  const service = desk.waiting ? serviceOf(desk.waiting as AiId) : '', again = <button type="button" className="ctl" disabled={desk.checking} onClick={desk.check}>{desk.checking ? t('Checking…') : t('Check again')}</button>;
  return <>
    {desk.waiting ? <p className="ais-line" role="status"><i className="dot working" />{t`Finish signing in to ${service}. This list updates by itself.`}</p> : null}
    {desk.waiting && desk.hidden?.state === 'signing-in' ? <ByCode job={desk.hidden} send={desk.sendCode} /> : null}
    {desk.failed ? <p className="ais-line bad" role="alert"><span>{t('Rex Desk could not read your AI accounts from your computer. Press Check again.')}</span>{again}</p> : null}
    {desk.lost ? <p className="ais-line bad" role="status">{t("That account's folder is gone. Using the default account.")}</p> : null}
    {desk.note ? <p className={`ais-line${desk.note.bad ? ' bad' : ''}`} role={desk.note.bad ? 'alert' : 'status'}><span>{desk.note.text}</span>{desk.note.again ? again : null}<button type="button" className="ctl icon" aria-label={t('Close')} title={t('Close')} onClick={() => desk.setNote(null)}>{ICONS.cross}</button></p> : null}
  </>;
}
