/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState } from 'react';
import { SOCIAL } from '../../../../public/social-icons.js';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { useUi } from '../../lib/ui-store';

// Two short questions about the person, asked when the server wants them and never during the welcome.
const AGES = [['Under 18', t('Under 18')], ['18 to 24', t('18 to 24')], ['25 to 34', t('25 to 34')], ['35 to 44', t('35 to 44')], ['45 to 54', t('45 to 54')], ['55 or older', t('55 or older')], ['Prefer not to say', t('Prefer not to say')]];
const HEARD = ['tiktok', 'youtube', 'facebook', 'instagram', 'x', 'linkedin', 'reddit', 'github', 'telegram', 'discord', 'threads', 'friend', 'search', 'other'];
const OTHER_ICON: Record<string, React.ReactNode> = {
  friend: <><path d="M8 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2 20a6 6 0 0 1 12 0M16.5 11a3 3 0 1 0 0-6M18 20a5 5 0 0 0-3-4.6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" /><path d="m20 20-4.8-4.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></>,
  other: <><circle cx="5" cy="12" r="1.8" fill="currentColor" /><circle cx="12" cy="12" r="1.8" fill="currentColor" /><circle cx="19" cy="12" r="1.8" fill="currentColor" /></>,
};
const HEARD_NAME: Record<string, string> = { friend: t('A friend or colleague'), search: t('A search engine'), other: t('Somewhere else') };

type Survey = { age: string; heard: string[]; other: string };
const answered = (survey: Survey) => Boolean(survey.age || survey.heard.length);
const LINKEDIN = <><rect x="1" y="1" width="22" height="22" rx="4" fill="#0A66C2" /><text x="12" y="17" textAnchor="middle" fontFamily="Arial,Helvetica,sans-serif" fontWeight="700" fontSize="13" fill="#fff">in</text></>;
const HeardIcon = ({ id }: { id: string }) => { const brand = (SOCIAL as unknown as Record<string, { path?: string; color: string } | undefined>)[id]; return <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">{id === 'linkedin' ? LINKEDIN : brand?.path ? <path d={brand.path} fill={brand.color} /> : OTHER_ICON[id]}</svg>; };

function About({ survey, change }: { survey: Survey; change: (next: Survey) => void }) {
  const other = useRef<HTMLInputElement>(null);
  const toggle = (id: string, on: boolean) => {
    change({ ...survey, heard: on ? [...survey.heard, id] : survey.heard.filter(item => item !== id) });
    if (id === 'other' && on) setTimeout(() => other.current?.focus());
  };
  return <>
    <h2>{t`A little about you`}</h2><p>{t`Two quick questions so we can make Rex Desk better for people like you. Skip them if you like.`}</p>
    <fieldset className="tour-q"><legend>{t`Your age`}</legend><div className="tour-chips">{AGES.map(([age, shown]) => <label key={age} className="tour-chip"><input type="radio" name="tour-age" value={age} checked={survey.age === age} onChange={() => change({ ...survey, age })} /><span>{shown}</span></label>)}</div></fieldset>
    <fieldset className="tour-q"><legend>{t`Where did you hear about Rex Desk? Pick any that apply.`}</legend>
      <div className="tour-chips tour-heard">{HEARD.map(id => <label key={id} className="tour-chip"><input type="checkbox" name="tour-heard" value={id} checked={survey.heard.includes(id)} onChange={event => toggle(id, event.target.checked)} /><HeardIcon id={id} /><span>{(SOCIAL as any)[id]?.name || HEARD_NAME[id]}</span></label>)}</div>
      <input ref={other} className="tour-other" data-tour-other maxLength={120} placeholder={t`Where? (optional)`} value={survey.other} onChange={event => change({ ...survey, other: event.target.value })} hidden={!survey.heard.includes('other')} aria-label={t`Where you heard about Rex Desk`} />
    </fieldset>
  </>;
}

function SurveyPopup({ round, close }: { round: number; close: () => void }) {
  const say = useUi(state => state.say);
  const [survey, setSurvey] = useState<Survey>({ age: '', heard: [], other: '' });
  const [sending, setSending] = useState(false);
  const reply = async (send: boolean) => {
    try {
      if (send) { setSending(true); await api('/survey', { method: 'POST', data: { ...survey, round } }); say(t`Thank you.`); }
      else await api('/survey/skip', { method: 'POST', data: { round } });
      close();
    } catch (error) { setSending(false); say((error as Error).message, true); }
  };
  return (
    <div className="dialog-back survey-back">
      <div className="tour-card survey-card" role="dialog" aria-modal="true" aria-label={t`A little about you`}>
        <div className="tour-body"><About survey={survey} change={setSurvey} /></div>
        <div className="tour-foot"><span className="spacer" /><button type="button" className="btn quiet" onClick={() => void reply(false)}>{t`Skip`}</button><button type="button" className="btn primary" disabled={sending || !answered(survey)} onClick={() => void reply(true)}>{t`Send`}</button></div>
      </div>
    </div>
  );
}

export function SurveyGate() {
  const snap = useSnapshot().data as any, asked = useRef<unknown>(null), [round, setRound] = useState<number | null>(null), stamp = snap?.surveyStamp;
  useEffect(() => {
    if (stamp === undefined || stamp === asked.current || snap.lockFirst || document.documentElement.classList.contains('embed')) return;
    asked.current = stamp;
    void api<any>('/survey/status').catch(() => null).then(found => { if (found?.needed) setRound(found.round); });
  }, [stamp, snap?.lockFirst]);
  return round === null ? null : <SurveyPopup round={round} close={() => setRound(null)} />;
}
