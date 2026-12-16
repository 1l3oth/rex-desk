import { useQuery } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { api } from '../../lib/api';
import type { Plan } from '../../lib/chat-head';

// A chat with no copy on this computer yet: while its messages come, show what the agent is doing now
// (its plan step, its action in plain words, the files it touched) over glass placeholder bubbles, never a blank page.
type Live = { clone: string; step?: string; stepOf?: string; changedFiles?: string[]; lastAction?: string };
const base = (file: string) => file.split(/[\\/]/).filter(Boolean).pop() || file;
// The clones view keeps the last action raw, like Edit {"file_path": ...}: say it as the tool and the file or command it used.
const plain = (text = '') => { const [, tool, rest] = /^(\w+) (\{.*)$/.exec(text) || []; if (!tool) return text; const on = /"(?:file_path|path|pattern|command|description)":"([^"]+)/.exec(rest)?.[1] || ''; return on ? `${tool} ${base(on)}` : tool; };

export function LiveWait({ plan, doing, idle, parentId, cloneId }: { plan: Plan | null; doing: string; idle: string; parentId?: string; cloneId?: string }) {
  const view = useQuery({ queryKey: ['shadow-view', parentId || ''], queryFn: () => api<{ clones?: Live[] }>(`/shadow/view?agent=${encodeURIComponent(parentId || '')}`), enabled: Boolean(parentId), refetchInterval: 3000 });
  const live = (view.data?.clones || []).find(item => item.clone === cloneId);
  const name = plan?.steps[plan.at - 1]?.name || '';
  const step = plan ? t`Step ${plan.at} of ${plan.of}${name ? `: ${name}` : ''}` : live?.step ? `${live.step}${live.stepOf ? ` (${live.stepOf})` : ''}` : '';
  // Its own action now when the chat knows it, else the clone's last action from the clones view, else just "Thinking".
  const action = doing || plain(live?.lastAction) || idle;
  const files = (live?.changedFiles || []).slice(0, 5);
  return (
    <div data-feature="chat-live" className="live-wait" aria-busy="true" aria-label={t('Loading the conversation…')}>
      {step || action || files.length ? (
        <div className="lw-card" role="status">
          {step ? <div className="lw-step">{plan ? <span className="lw-segs" aria-hidden="true">{plan.steps.map((item, index) => <i key={index} className={item.phase} />)}</span> : null}<span>{step}</span></div> : null}
          {action ? <div className="lw-now"><span className="lw-dot" aria-hidden="true" />{action}</div> : null}
          {files.length ? <div className="lw-files"><span className="lw-label">{t('Files it touched')}</span>{files.map(file => <code key={file} title={file}>{base(file)}</code>)}</div> : null}
        </div>
      ) : null}
      <div className="feed-skel lw-skel" aria-hidden="true">
        {[58, 34, 70].map((width, index) => <div key={index} className={`skel skel-bubble glass-skel${index % 2 ? ' mine' : ''}`} style={{ width: `${width}%` }} />)}
      </div>
    </div>
  );
}
