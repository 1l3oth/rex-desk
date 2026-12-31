/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { dateText, dayName, t, locale } from '../../lib/i18n';
import { momentText } from '../../lib/said-time';
import { TimeField } from '../../design/time';
import { saidTime } from '../../design/clock';
import { refresh, toast } from './actions';
import { makeRule, nextTimes, presetOf, localZone, today } from '../../../../public/schedule-rule.js';

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const nthName = (nth: number) => ({ 1: t('first'), 2: t('second'), 3: t('third'), 4: t('fourth'), [-1]: t('last') } as Record<number, string>)[nth];
const unitName = (freq: string, every: number) => ({ minutes: t`${every} min`, hours: every === 1 ? t('hour') : t`${every} hours`, days: every === 1 ? t('day') : t`${every} days`, weeks: every === 1 ? t('week') : t`${every} weeks`, months: every === 1 ? t('month') : t`${every} months` } as Record<string, string>)[freq] || '';
const shortDate = (date: string) => dateText(new Date(`${date}T12:00:00`), { month: 'short', day: 'numeric' });
const when = (at: Date, zone: string) => momentText(at, { weekday: 'short', month: 'short', day: 'numeric' }, zone);

const written = (time: string) => saidTime(time, locale());

export function ruleOfItem(item: any) {
  try { return item.rule || makeRule({ ...item, repeat: item.repeat || 'once' }); } catch { return null; }
}
// One line for the list: how often, then the end.
export function ruleText(rule: any) {
  if (!rule) return '';
  const at = (rule.times || []).map(written).join(', '), picked = rule.days || [], days = picked.join() === '1,2,3,4,5' ? t('Weekdays') : picked.length === 7 ? '' : picked.map(dayName).join(', ');
  const head = rule.freq === 'once' ? t`${shortDate(rule.date)} at ${at}`
    : rule.freq === 'minutes' || rule.freq === 'hours' ? `${t`Every ${unitName(rule.freq, rule.every)}`}, ${written(rule.window.start)}–${written(rule.window.end)}${days ? ` · ${days}` : ''}`
    : rule.freq === 'days' ? (rule.every === 1 ? t`Every day at ${at}` : t`Every ${unitName('days', rule.every)} at ${at}`)
    : rule.freq === 'weeks' ? (rule.days.join() === '1,2,3,4,5' && rule.every === 1 ? t`Weekdays at ${at}` : rule.every === 1 ? (picked.length === 7 ? t`Every day at ${at}` : t`${days} at ${at}`) : t`Every ${unitName('weeks', rule.every)} on ${days} at ${at}`)
    : `${rule.every === 1 ? t('Monthly') : t`Every ${unitName('months', rule.every)}`} ${rule.month.by === 'day' ? (rule.month.day === -1 ? t('on the last day') : t`on day ${rule.month.day}`) : t`on the ${nthName(rule.month.nth)} ${dayName(rule.month.weekday)}`} ${t`at ${at}`}`;
  const end = rule.end?.type === 'date' ? t`until ${shortDate(rule.end.date)}` : rule.end?.type === 'count' ? t`${rule.end.count} times` : '';
  const start = rule.start && rule.start > today(rule.tz) ? t`from ${shortDate(rule.start)}` : '';
  return [head, start, end].filter(Boolean).join(' · ');
}

// One id for each new message, so pressing Add again after an error makes no second one. Works without https too, as on a phone.
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
const blank = () => ({ preset: 'daily', time: '09:00', date: '', days: [new Date().getDay()], freq: 'hours', every: 1, times: ['09:00'], start: '09:00', end: '17:00', month: { by: 'day', day: new Date().getDate(), nth: 1, weekday: new Date().getDay() }, from: '', endType: 'never', endDate: '', endCount: 10, workHours: true, tz: localZone() });
function fromItem(item: any) {
  const rule = ruleOfItem(item), base = blank(); if (!rule) return base;
  const preset = presetOf(rule);
  return { ...base, preset, time: (rule.times || [])[0] || rule.window?.start || base.time, date: rule.date || '', days: rule.days?.length ? rule.days : base.days, freq: rule.freq === 'once' ? base.freq : rule.freq, every: rule.every, times: rule.times || base.times,
    start: rule.window?.start || base.start, end: rule.window?.end || base.end, month: { ...base.month, ...(rule.month || {}) }, from: rule.start || '', endType: rule.end?.type || 'never', endDate: rule.end?.date || '', endCount: rule.end?.count || base.endCount, workHours: item.workHours !== false, tz: rule.tz || base.tz };
}
function toInput(form: any) {
  const end = form.endType === 'date' ? { type: 'date', date: form.endDate } : form.endType === 'count' ? { type: 'count', count: form.endCount } : undefined;
  // One that is changed on a computer in another country keeps its own zone.
  const shared = { tz: form.tz, ...(form.from ? { start: form.from } : {}), ...(end ? { end } : {}) };
  if (form.preset !== 'custom') return { repeat: form.preset, time: form.time, date: form.preset === 'once' ? form.date : '', days: form.days, ...shared };
  const windowed = form.freq === 'minutes' || form.freq === 'hours';
  return { freq: form.freq, every: form.every, ...(windowed ? { window: { start: form.start, end: form.end } } : { times: form.times }), days: form.days, ...(form.freq === 'months' ? { month: form.month.by === 'day' ? { by: 'day', day: Number(form.month.day) } : { by: 'weekday', nth: Number(form.month.nth), weekday: Number(form.month.weekday) } } : {}), ...shared };
}

function Days({ days, change, label }: { days: number[]; change: (days: number[]) => void; label: string }) {
  return <div className="agp-seg agp-days" role="group" aria-label={label}>{WEEK.map(day => <label key={day}><input type="checkbox" checked={days.includes(day)} onChange={event => change(event.target.checked ? [...days, day] : days.filter(item => item !== day))} /><span>{dayName(day)}</span></label>)}</div>;
}
const Line = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="agp-formrow agp-sline"><span className="agp-slabel">{label}</span><div className="agp-sfield">{children}</div></div>;

export function ScheduleForm({ agent, item = null, done }: { agent: any; item?: any; done?: () => void }) {
  const [form, setForm] = useState(() => item ? fromItem(item) : blank()), [text, setText] = useState(item?.text || ''), [busy, setBusy] = useState(false), [id, setId] = useState(newId);
  const field = `sched-text-${agent.id}-${item?.id || 'new'}`;
  const set = (change: Record<string, unknown>) => setForm(current => ({ ...current, ...change }));
  // The same rule code the server runs, so what this shows is what gets saved.
  const preview = useMemo(() => {
    try { const rule = makeRule(toInput(form)); return { rule, times: nextTimes(rule, Date.now(), 3, item?.sent || 0) }; } catch (error) { return { error: (error as Error).message }; }
  }, [form, item?.sent]);
  const hoursBox = <label className="agp-scheck"><input type="checkbox" checked={form.workHours} onChange={event => set({ workHours: event.target.checked })} /><span>{t`Only during ${agent.name}'s work hours`}</span></label>;
  const custom = form.preset === 'custom', windowed = custom && (form.freq === 'minutes' || form.freq === 'hours');
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); if (!preview.rule || busy) return;
    setBusy(true);
    try {
      const data = { text, repeat: 'custom', rule: preview.rule, workHours: form.workHours, ...(item ? {} : { id }) };
      await api(item ? `/schedules/${item.id}` : `/specialists/${agent.id}/schedules`, { method: item ? 'PUT' : 'POST', data });
      toast(item ? t('Saved.') : t('Scheduled.'));
      if (!item) { setText(''); setForm(blank()); setId(newId()); }
      await refresh(); done?.();
    } catch (error) { toast((error as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <form className="agp-form" onSubmit={save}>
      <label className="agp-blabel" id={`${field}-label`} htmlFor={field}>{t('Message')}</label>
      <textarea id={field} aria-labelledby={`${field}-label`} className="agp-text" name="text" rows={2} maxLength={4000} required value={text} onChange={event => setText(event.target.value)} placeholder={t('For example: check new tasks and tell me what needs me.')} />
      <div className="agp-formrow">
        {custom ? null : <TimeField label={t('Time')} value={form.time} onChange={time => set({ time })} />}
        <select value={form.preset} onChange={event => set({ preset: event.target.value })} aria-label={t('How often')}>
          <option value="once">{t('Once')}</option><option value="daily">{t('Every day')}</option><option value="weekdays">{t('Weekdays')}</option><option value="weekly">{t('Days of the week')}</option><option value="custom">{t('Custom…')}</option>
        </select>
        {form.preset === 'once' ? <input type="date" value={form.date} min={today(form.tz)} onChange={event => set({ date: event.target.value })} aria-label={t('Date')} /> : null}
      </div>
      {form.preset === 'weekly' ? <Days days={form.days} change={days => set({ days })} label={t('Days')} /> : null}
      {custom ? (
        <div className="agp-sbox">
          <Line label={t('Every')}>
            <input type="number" min={1} max={form.freq === 'minutes' ? 720 : 365} value={form.every} onChange={event => set({ every: Number(event.target.value) })} aria-label={t('How many')} />
            <select value={form.freq} onChange={event => set({ freq: event.target.value, every: event.target.value === 'minutes' ? Math.max(5, form.every) : form.every })} aria-label={t('Unit')}>
              <option value="minutes">{t('minutes')}</option><option value="hours">{t('hours')}</option><option value="days">{t('days')}</option><option value="weeks">{t('weeks')}</option><option value="months">{t('months')}</option>
            </select>
          </Line>
          {windowed ? <Line label={t('Between')}><TimeField label={t('Starts at')} value={form.start} onChange={start => set({ start })} /><span>{t('and')}</span><TimeField label={t('Ends at')} value={form.end} onChange={end => set({ end })} /></Line> : (
            <Line label={t('At')}>
              {form.times.map((time: string, index: number) => <span key={index} className="agp-stime"><TimeField label={t('Time')} value={time} onChange={next => set({ times: form.times.map((value: string, at: number) => at === index ? next : value) })} />{form.times.length > 1 ? <button type="button" className="icon-btn agp-x" aria-label={t('Remove this time')} title={t('Remove this time')} onClick={() => set({ times: form.times.filter((_: string, at: number) => at !== index) })}>×</button> : null}</span>)}
              {form.times.length < 12 ? <button type="button" className="btn small" onClick={() => set({ times: [...form.times, '13:00'] })}>{t('Add a time')}</button> : null}
            </Line>
          )}
          {form.freq === 'weeks' || windowed ? <Line label={t('On')}><Days days={form.days} change={days => set({ days })} label={t('Days')} /></Line> : null}
          {form.freq === 'months' ? (
            <Line label={t('On')}>
              <select value={form.month.by} onChange={event => set({ month: { ...form.month, by: event.target.value } })} aria-label={t('Day of the month')}><option value="day">{t('day')}</option><option value="weekday">{t('the')}</option></select>
              {form.month.by === 'day' ? <select value={form.month.day} onChange={event => set({ month: { ...form.month, day: Number(event.target.value) } })} aria-label={t('Day')}>{Array.from({ length: 31 }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}<option value={-1}>{t('last day')}</option></select> : <>
                <select value={form.month.nth} onChange={event => set({ month: { ...form.month, nth: Number(event.target.value) } })} aria-label={t('Which')}>{[1, 2, 3, 4, -1].map(nth => <option key={nth} value={nth}>{nthName(nth)}</option>)}</select>
                <select value={form.month.weekday} onChange={event => set({ month: { ...form.month, weekday: Number(event.target.value) } })} aria-label={t('Weekday')}>{WEEK.map(day => <option key={day} value={day}>{dayName(day)}</option>)}</select>
              </>}
            </Line>
          ) : null}
        </div>
      ) : null}
      {form.preset !== 'once' ? (
        <details className="agp-smore" open={Boolean(form.from || form.endType !== 'never' || !form.workHours)}>
          <summary>{t('Start, end and work hours')}</summary>
          <Line label={t('Starts')}><input type="date" value={form.from} onChange={event => set({ from: event.target.value })} aria-label={t('Start date')} />{form.from ? <button type="button" className="btn small" onClick={() => set({ from: '' })}>{t('Today')}</button> : null}</Line>
          <Line label={t('Ends')}>
            <select value={form.endType} onChange={event => set({ endType: event.target.value })} aria-label={t('Ends')}><option value="never">{t('Never')}</option><option value="date">{t('On a date')}</option><option value="count">{t('After a number of times')}</option></select>
            {form.endType === 'date' ? <input type="date" value={form.endDate} onChange={event => set({ endDate: event.target.value })} aria-label={t('End date')} /> : null}
            {form.endType === 'count' ? <><input type="number" min={1} max={1000} value={form.endCount} onChange={event => set({ endCount: Number(event.target.value) })} aria-label={t('How many times')} /><span>{t('times')}</span></> : null}
          </Line>
          {hoursBox}
        </details>
      ) : hoursBox}
      <div className="agp-formrow">
        <small className={`agp-spreview${preview.error ? ' bad' : ''}`} aria-live="polite">{preview.error ? preview.error : preview.times!.length ? t`Next: ${preview.times!.map(at => when(at, form.tz)).join(' · ')}` : t('With these settings it would never be sent.')}</small>
        <span className="agp-grow" />
        {item ? <button type="button" className="btn small" onClick={() => done?.()}>{t('Cancel')}</button> : null}
        <button className="btn small primary" disabled={busy || !preview.rule || !preview.times?.length}>{item ? t('Save') : t('Add')}</button>
      </div>
    </form>
  );
}
