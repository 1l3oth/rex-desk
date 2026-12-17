import { useQuery } from '@tanstack/react-query';
import { t, locale } from '../lib/i18n';
import { api } from '../lib/api';
import { nav } from '../classic/open';

// Getting better: an agent's scores from real results, lessons on trial, changes kept or reverted and why, skill drafts waiting for the person.
type Point = { taskId: string; number: string; title: string; quality: number; firstTry: boolean; tokens: number; minutes: number; review: string; at: string };
type Change = { id: string; at: string; kind: string; action: string; text: string; why: string };
type Draft = { id: string; name: string; status: 'waiting' | 'draft'; why: string; ask: string; at: string };
type Trial = { text: string; since: string; baseline: number; tasks: number; of: number };
type Suggestion = { kind: string; use: string; instead: string; why: string };
export type Better = { agent: { id: string; name: string; runId: string }; trend: Point[]; average: number | null; change: number | null; firstTry: number | null; trials: Trial[]; changes: Change[]; drafts: Draft[]; models: { suggestions: Suggestion[] } };

const day = (at: string) => new Date(at).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });
const ACTION: Record<string, () => string> = { trial: () => t('On trial'), kept: () => t('Kept'), reverted: () => t('Reverted'), blocked: () => t('Blocked'), drafted: () => t('Skill drafted'), held: () => t('Draft held'), accepted: () => t('Skill accepted'), rejected: () => t('Skill declined'), 'not saved': () => t('Not saved') };
const TONE: Record<string, string> = { kept: 'good', accepted: 'good', reverted: 'bad', blocked: 'bad', rejected: 'bad', trial: 'warn', drafted: 'warn', held: 'muted', 'not saved': 'muted' };

export function useBetter(agent: string) {
  return useQuery({ queryKey: ['improve', agent], queryFn: () => api<Better>(`/improve?agent=${encodeURIComponent(agent)}`), enabled: Boolean(agent), refetchInterval: 10000, staleTime: 3000 });
}

export function GettingBetter({ agent }: { agent: string }) {
  const query = useBetter(agent), data = query.data;
  if (query.isPending) return <p className="muted" aria-busy="true">{t('Loading')}</p>;
  if (query.isError || !data) return <div className="notice bad" role="alert"><p>{t('Getting better did not load.')}</p><button type="button" className="btn small" onClick={() => void query.refetch()}>{t('Try again')}</button></div>;
  const max = 100, trend = data.trend;
  return (
    <div data-feature="getting-better" className="gb">
      <section className="agp-grp" aria-labelledby="gb-score">
        <h2 id="gb-score" className="agp-gh">{t('Score from real results')}</h2>
        {trend.length ? <>
          <div className="agp-list gb-sum">
            <div className="agp-r"><span className="agp-rl"><span>{t('Average of the last 5 tasks')}</span><small>{t('Review send-backs, corrections and failed runs cost points; its own opinion never counts.')}</small></span><span className="agp-rc"><b className="gb-big">{data.average}</b>{data.change !== null ? <span className={`gb-delta ${data.change >= 0 ? 'good' : 'bad'}`}>{data.change >= 0 ? `+${data.change}` : data.change}</span> : null}</span></div>
            <div className="agp-r"><span className="agp-rl"><span>{t('Done on the first try')}</span></span><span className="agp-rc"><span className="agp-value">{data.firstTry}%</span></span></div>
          </div>
          <div className="gb-bars" role="img" aria-label={t`Scores of the last ${trend.length} tasks, from ${trend[0].quality} to ${trend[trend.length - 1].quality}`}>
            {trend.map(point => <span key={point.taskId} className={`gb-bar${point.firstTry ? ' first' : ''}`} style={{ height: `${Math.max(6, (point.quality / max) * 100)}%` }} title={`#${point.number} ${point.title}: ${point.review}`} />)}
          </div>
          <ul className="agp-list gb-tasks">{trend.slice(-5).reverse().map(point => (
            <li key={point.taskId} className="agp-r"><span className="agp-rl"><span>{point.number ? `#${point.number} ` : ''}{point.title}</span><small>{point.review}</small></span><span className="agp-rc"><span className="agp-value">{day(point.at)}</span></span></li>
          ))}</ul>
        </> : <p className="agp-note">{t('No finished tasks yet. Scores show here after its first task is done.')}</p>}
      </section>
      {data.drafts.length ? <section className="agp-grp" aria-labelledby="gb-drafts">
        <h2 id="gb-drafts" className="agp-gh">{t('Skill drafts')}</h2>
        <ul className="agp-list">{data.drafts.map(draft => (
          <li key={draft.id} className="agp-r"><span className="agp-rl"><span>{draft.name}</span><small>{draft.status === 'waiting' ? t`Waiting for your OK. ${draft.why}` : t`Kept as a draft: ${draft.why}`}</small></span>
            {draft.status === 'waiting' && draft.ask ? <span className="agp-rc"><button type="button" className="btn small primary" onClick={() => nav.open?.('inbox', draft.ask)}>{t('Review')}</button></span> : null}</li>
        ))}</ul>
      </section> : null}
      {data.trials.length ? <section className="agp-grp" aria-labelledby="gb-trials">
        <h2 id="gb-trials" className="agp-gh">{t('Lessons on trial')}</h2>
        <ul className="agp-list">{data.trials.map(trial => (
          <li key={trial.text} className="agp-r"><span className="agp-rl"><span className="agp-wrap">{trial.text}</span><small>{t`Kept only if the next ${trial.of} tasks score ${trial.baseline} or more on average. ${trial.tasks} of ${trial.of} done.`}</small></span></li>
        ))}</ul>
      </section> : null}
      {data.models.suggestions.length ? <section className="agp-grp" aria-labelledby="gb-models">
        <h2 id="gb-models" className="agp-gh">{t('Cheaper AI for the same results')}</h2>
        <ul className="agp-list">{data.models.suggestions.map(item => (
          <li key={item.kind + item.use} className="agp-r"><span className="agp-rl"><span>{t`Use ${item.use} instead of ${item.instead} for ${item.kind} work`}</span><small>{item.why} {t('Change it in Setup if you agree; nothing switches by itself.')}</small></span></li>
        ))}</ul>
      </section> : null}
      <section className="agp-grp" aria-labelledby="gb-changes">
        <h2 id="gb-changes" className="agp-gh">{t('What changed and why')}</h2>
        {data.changes.length ? <ul className="agp-list">{data.changes.slice(0, 30).map(change => (
          <li key={change.id} className="agp-r"><span className={`gb-tag ${TONE[change.action] || 'muted'}`}>{(ACTION[change.action] || ACTION.held)()}</span><span className="agp-rl"><span className="agp-wrap">{change.text}</span><small>{change.why}</small></span><span className="agp-rc"><span className="agp-value">{day(change.at)}</span></span></li>
        ))}</ul> : <p className="agp-note">{t('Nothing yet. Lessons it tries, keeps or reverts, and skills it drafts, show here with the reason.')}</p>}
        <p className="agp-note">{t('Safety rules (confirm before acting, no deleting, no pushes, secrets, money) never change by themselves.')}</p>
      </section>
    </div>
  );
}
