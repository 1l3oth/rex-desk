import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { t } from '../../lib/i18n';
import type { AiId } from '../../lib/ai-levels';
import { Segments } from '../../components/controls';
import { setCounting, type Desk } from './acts';
import { Face, Num, SOFT, Switch } from './bits';
import { Chart } from './chart';
import { ALL, LISTS, RANGES, daysOf, folderOf, isAi, modelText, money, nameOf, reportQuery, rowsOf, sumOf, tokensText, type ListId, type RangeId, type Report, type Sum } from './data';

// What was used: the sum, the days, each AI (or each account of the AI that is open), and where it went.
const worth = (sum: Sum, free = false) => sum.dollars > 0 ? money(sum.dollars) : !sum.tokens ? t('Nothing yet') : free || !sum.unpriced ? t('Free') : t('No price known');

function Total({ sum, ai, priced }: { sum: Sum; ai: string; priced: boolean }) {
  const paid = sum.paid || 0, plain = sum.tokens > 0 && (!priced || !sum.dollars);
  return <div className="ais-total"><strong>{plain ? <Num key="tokens" value={sum.tokens} as={tokensText} /> : <Num key="dollars" value={sum.dollars} as={value => value ? money(value) : '$0'} />}</strong>
    <span>{plain ? <><b>{t('tokens')}</b>{priced ? <small>{worth(sum)}</small> : null}</> : <><b><Num value={sum.tokens} as={value => t`${tokensText(value)} tokens`} /></b><small>{ai === 'openrouter' ? t('what you paid OpenRouter') : t('what it would cost without your plans')}</small></>}
      {!ai && !plain && paid > 0 ? <small>{t`${money(paid)} of it really paid to OpenRouter`}</small> : null}</span></div>;
}

type Line = Sum & { id: string; ai: string; name: string; press?: () => void; on?: boolean };
const Each = ({ lines, priced }: { lines: Line[]; priced: boolean }) => <div className="ais-each">{lines.map(line => {
  const body = <><i data-ai={line.ai} /><b>{line.name}</b>{line.tokens ? <><strong>{priced ? worth(line, line.ai === 'local') : ''}</strong><small>{tokensText(line.tokens)}</small></> : <em>{t('Nothing yet')}</em>}</>;
  return line.press ? <button key={line.id} type="button" className={`${line.on ? 'on' : ''}${line.tokens ? '' : ' zero'}`.trim()} aria-pressed={line.on} onClick={line.press}>{body}</button> : <div key={line.id} className={line.tokens ? '' : 'zero'}>{body}</div>;
})}</div>;

const Outside = () => <span className="ais-face none"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 8 4 4-4 4M13 16h5" /></svg></span>;
function Where({ desk, report, range, ai }: { desk: Desk; report: Report; range: RangeId; ai: string }) {
  const [tab, setTab] = useState<ListId>('agents'), [more, setMore] = useState(false), part = report.ranges[range], list = useMemo(() => rowsOf(part[tab], ai), [part, tab, ai]);
  const unit = list.some(row => row.dollars) ? 'dollars' : 'tokens', top = list[0]?.[unit] || 1, whole = (part.counts[tab] || 0) <= part[tab].length;
  const named = (id: string) => {
    if (tab === 'tasks') { const task = report.names.tasks[id]; return { name: !id ? t('Talking, no task') : task?.title || t('A task that is gone'), note: task?.number }; }
    if (tab === 'projects') return { name: id || t('No project') };
    if (tab === 'models') { const model = id.slice(id.indexOf('|') + 1); return { name: model ? modelText(model) : t('Model not known') }; }
    const agent = id === 'main' ? desk.snap?.mainAgent : desk.snap?.specialists?.find(item => item.id === id), name = !id ? t('Outside Rex Desk') : agent?.name || report.names.agents[id] || (id === 'main' ? t('Rex Agent') : t('An agent that is gone'));
    return { name, face: id ? <Face rider={{ id, name, agent: agent || { id, name } }} size={26} /> : <Outside /> };
  };
  const tabs = LISTS.map((id): [ListId, string] => [id, { agents: t('Agents'), tasks: t('Tasks'), projects: t('Projects'), models: t('Models') }[id]]);
  return <section className="ais-where" aria-label={t('Where it went')}><header className="ais-half"><h3>{t('Where it went')}</h3><Segments label={t('Where it went')} value={tab} items={tabs} onChange={id => { setTab(id); setMore(false); }} /></header>
    <div className="ais-rows">{list.slice(0, more ? list.length : 5).map((row, index) => { const { name, note, face } = named(row.id) as { name: string; note?: string; face?: React.ReactNode }; return <motion.div key={`${tab}-${row.id}`} className={`ais-row${face ? ' faced' : ''}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(8, index) * 0.03, duration: 0.2 }}>
      {face}<b title={name}>{name}{note ? <small>{note}</small> : null}</b><i><motion.b initial={{ width: 0 }} animate={{ width: `${row[unit] / top * 100}%` }} transition={{ ...SOFT, delay: Math.min(8, index) * 0.04 }} /></i><strong>{report.prices ? worth(row) : ''}</strong><small>{tokensText(row.tokens)}</small></motion.div>; })}</div>
    {list.length > 5 ? <button type="button" className="ctl text ais-more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? t('Show fewer') : whole ? t`Show all ${list.length}` : t`Show the top ${list.length}`}</button> : null}</section>;
}

// The numbers come from files that other programs write, so the person decides whether they are read at all.
const Counting = ({ on }: { on: boolean }) => <div className="ais-counting"><Switch on={on} set={setCounting}>{t('Count tokens on this computer')}</Switch>
  <small>{on ? t('Rex Desk reads the chat files of your AIs only while you look at these numbers.') : t('Rex Desk opens no chat files of your AIs. What was counted before stays.')}</small></div>;

type Props = { desk: Desk; ai: AiId | ''; row: string; setRow: (id: string) => void; pick: (ai: AiId) => void; range: RangeId; setRange: (range: RangeId) => void };
export function Used({ desk, ai, row, setRow, pick, range, setRange }: Props) {
  const query = useQuery(reportQuery), report = query.data;
  const days = useMemo(() => report ? daysOf(report, range) : [], [report, range]), title = ai ? t`Used by ${nameOf(ai)}` : t('What was used');
  const ranges = RANGES.map((id): [RangeId, string] => [id, { today: t('Today'), 7: t('7 days'), 30: t('30 days'), 90: t('90 days'), all: t('All') }[id]]);
  const head = <header className="ais-half"><h2>{title}</h2><Segments label={t('What was used')} value={range} items={ranges} onChange={setRange} /></header>;
  if (!report) return <section className="ais-used" aria-label={title}>{head}{query.isError ? <div className="ais-nothing" role="alert"><p>{t('Could not load this.')}</p><button type="button" className="ctl" disabled={query.isFetching} onClick={() => void query.refetch()}>{t('Try again')}</button></div> : <div className="ais-ghost" role="status" aria-label={t('Loading…')}><i /><i /><i /></div>}</section>;
  const part = report.ranges[range], sum = sumOf(part, ai), priced = Boolean(report.prices), ever = report.ranges.all.total.tokens > 0, lines: Line[] = [];
  if (!ai) lines.push(...ALL.map(id => ({ ...sumOf(part, id), id, ai: id, name: nameOf(id), press: isAi(id) ? () => pick(id) : undefined })));
  else for (const found of rowsOf(part.accounts, ai)) {
    // An account of another computer, or one that was taken off, has no glass here: all of those are one line.
    const folders = (report.accounts[found.id] || []).map(folderOf), seat = desk.seats.find(item => item.ai === ai && folders.includes(folderOf(item.item.profile)));
    const id = seat?.id || (found.id.endsWith('|') ? 'unknown' : 'other'), known = lines.find(line => line.id === id);
    if (known) { known.tokens += found.tokens; known.dollars += found.dollars; known.unpriced = (known.unpriced || 0) + (found.unpriced || 0); }
    else lines.push({ ...found, id, ai, name: seat?.name || (id === 'unknown' ? t('Account not known') : t('Another account')), on: seat ? seat.id === row : undefined, press: seat ? () => setRow(seat.id) : undefined });
  }
  const first = report.state.on ? t('Give an agent something to do. Here you see at once what it used, for each AI and in total.') : t('Counting is off, so nothing was counted yet.');
  const never = ever ? t('Nothing was used in this time.') : first, nothing = ai ? t`Nothing went to ${nameOf(ai)} in this time.` : never;
  return <section className="ais-used" aria-label={title}>{head}
    <Total sum={sum} ai={ai} priced={priced} />
    {report.state.running && report.state.left > 0 ? <p className="ais-line" role="status"><i className="dot working" />{t('Still counting your older chats. These numbers still grow.')}</p> : null}
    {sum.tokens ? <><Chart key={`${range}-${ai}`} days={days} ai={ai} label={title} /><Each lines={lines} priced={priced} /><Where desk={desk} report={report} range={range} ai={ai} /></>
      : <><p className="ais-nothing">{nothing}</p>{ai ? null : <Each lines={lines} priced={priced} />}</>}
    <Counting on={report.state.on} />
  </section>;
}
