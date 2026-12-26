import { useState } from 'react';
import { t } from '../../lib/i18n';
import type { Outside } from '../../lib/outside';
import { change, money } from './ai-bits';
import { Box, showBox } from './bits';
import { useOnce } from './data';

// What all other AIs together may use in a day. Less counts at once, more waits for the person's yes.
function Limits({ limit, close }: { limit: NonNullable<Outside['limit']>; close: () => void }) {
  const now = { usd: limit.usd, questions: limit.questions[1], tasks: limit.tasks[1] }, [typed, setTyped] = useState({ usd: String(now.usd), questions: String(now.questions), tasks: String(now.tasks) }), { busy, once } = useOnce();
  const next = { usd: Number(typed.usd), questions: Number(typed.questions), tasks: Number(typed.tasks) }, keys = ['usd', 'questions', 'tasks'] as const;
  const good = (key: typeof keys[number]) => typed[key].trim() !== '' && next[key] >= 0 && next[key] <= 10_000 && (key === 'usd' || Number.isInteger(next[key]));
  const whole = keys.every(good), more = whole && keys.some(key => next[key] > now[key]), same = whole && keys.every(key => next[key] === now[key]);
  const rows = { usd: [t('Money a day'), t`$${money(limit.used)} used today, of your AI accounts`], questions: [t('Questions a day'), t`${limit.questions[0]} today`], tasks: [t('Tasks a day'), t`${limit.tasks[0]} today`] };
  const save = (event: React.FormEvent) => { event.preventDefault(); if (whole && !same) void once(async () => { await change('limits', next); close(); }); };
  return (
    <Box title={t('Limits for all your AIs together')} sub={t('They start again at midnight. Your own agents are not counted.')} close={close} className="oai">
      <form onSubmit={save} noValidate>
        {keys.map(key => <label key={key} className="oai-num"><span><b>{rows[key][0]}</b><small>{rows[key][1]}</small></span><span className="ctl-field">{key === 'usd' ? <i aria-hidden="true">$</i> : null}<input inputMode="decimal" value={typed[key]} maxLength={6} autoComplete="off" aria-invalid={good(key) ? undefined : true} onChange={event => setTyped({ ...typed, [key]: event.target.value.replace(',', '.') })} /></span></label>)}
        <footer><span role="status">{!whole ? t('Type a number from 0 to 10000.') : same ? '' : more ? t('A higher limit waits for your yes.') : t('A lower limit counts at once.')}</span><button type="button" className="ctl" onClick={close}>{t('Cancel')}</button><button type="submit" className="ctl main" disabled={busy || !whole || same}>{more ? t('Next') : t('Save')}</button></footer>
      </form></Box>
  );
}
export const openLimits = (data: Outside) => { if (data.limit) showBox(close => <Limits limit={data.limit!} close={close} />); };
