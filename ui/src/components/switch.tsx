import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { create } from 'zustand';
import { t, statusText } from '../lib/i18n';
import { agentLink } from '../lib/links';
import { useSnapshot } from '../lib/query';
import { Avatar } from './views';
import '../styles/switch.css';

// Ctrl+K (Cmd+K on a Mac) opens one box to jump to any agent, chat or task, with each agent's live state.
const useSwitch = create<{ open: boolean; set: (open: boolean) => void }>(set => ({ open: false, set: open => set({ open }) }));
export const openSwitch = () => useSwitch.getState().set(true);

export function useSwitchKey() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') { event.preventDefault(); useSwitch.getState().set(!useSwitch.getState().open); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

const presence = (state?: string) => ({ replying: 'busy', busy: 'busy', waiting: 'waiting', offline: 'off' } as Record<string, string>)[state || ''] || '';
type Hit = { key: string; group: string; title: string; sub: string; go: () => void; agent?: { id?: string; name: string; avatar?: string; state: string }; mark?: string };

export function QuickSwitch() {
  const open = useSwitch(state => state.open);
  return open ? <SwitchBox close={() => useSwitch.getState().set(false)} /> : null;
}

function SwitchBox({ close }: { close: () => void }) {
  const { data } = useSnapshot();
  const go = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  useEffect(() => { dialog.current?.showModal(); }, []);

  const hits = useMemo<Hit[]>(() => {
    const agents = (data?.specialists || []).filter(agent => !agent.shadowOf);
    const agentRuns = new Set(agents.map(agent => agent.runId).filter(Boolean));
    const all: Hit[] = [
      { key: 'new', group: t('Start'), title: t('Main chat'), sub: t('Ask anything or hand out work'), mark: '+', go: () => void go({ to: '/chat' }) },
      ...agents.map(agent => ({
        key: `a:${agent.id}`, group: t('Agents'), title: agent.name,
        sub: agent.status?.label ? statusText(agent.status.label) : agent.kind === 'main' ? t('Main chat') : t('Idle'),
        agent: { id: agent.id, name: agent.name, avatar: agent.avatar, state: presence(agent.status?.state) },
        go: () => void go(agentLink(agent)),
      })),
      ...(data?.runs || []).filter(run => !run.main && !agentRuns.has(run.id) && run.title).slice(0, 30).map(run => ({
        key: `r:${run.id}`, group: t('Chats'), title: String(run.title), sub: t(run.state), mark: '#',
        go: () => void go({ to: '/chat/$runId', params: { runId: run.id } }),
      })),
      ...(data?.tasks || []).slice(0, 200).map(task => ({
        key: `t:${task.id}`, group: t('Tasks'), title: task.title, sub: [task.taskNumber ? `#${task.taskNumber}` : '', task.status ? t(task.status) : ''].filter(Boolean).join('  '), mark: '✓',
        go: () => void go({ to: '/$section', params: { section: 'tasks' } }),
      })),
    ];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const found = words.length ? all.filter(hit => words.every(word => `${hit.title} ${hit.sub}`.toLowerCase().includes(word))) : all.filter(hit => hit.group !== t('Tasks'));
    return found.slice(0, 40);
  }, [data, query, go]);

  useEffect(() => { setActive(0); }, [query]);
  const pick = (hit?: Hit) => { if (!hit) return; close(); hit.go(); };
  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive(index => Math.min(hits.length - 1, index + 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(index => Math.max(0, index - 1)); }
    else if (event.key === 'Enter') { event.preventDefault(); pick(hits[active]); }
  };
  useEffect(() => { dialog.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active]);

  return (
    <dialog ref={dialog} className="switch" onClose={close} onClick={event => { if (event.target === dialog.current) close(); }} aria-label={t('Find an agent, chat or task')}>
      <div className="switch-box">
        <input autoFocus value={query} onChange={event => setQuery(event.target.value)} onKeyDown={onKey} placeholder={t('Find an agent, chat or task')} aria-label={t('Find an agent, chat or task')} role="combobox" aria-expanded="true" aria-controls="switch-list" aria-activedescendant={hits[active] ? `sw-${active}` : undefined} />
        <ul id="switch-list" role="listbox" className="switch-list">
          {hits.map((hit, index) => (
            <li key={hit.key}>
              {index === 0 || hits[index - 1].group !== hit.group ? <p className="switch-group">{hit.group}</p> : null}
              <button type="button" id={`sw-${index}`} data-index={index} role="option" aria-selected={index === active} className="switch-row" onMouseMove={() => setActive(index)} onClick={() => pick(hit)}>
                {hit.agent ? <Avatar agent={hit.agent} size="sm" state={hit.agent.state} /> : <span className="switch-mark" aria-hidden="true">{hit.mark}</span>}
                <span className="switch-title">{hit.title}</span>
                <span className="switch-sub">{hit.agent?.state ? <i className={`presence-dot ${hit.agent.state}`} aria-hidden="true" /> : null}{hit.sub}</span>
              </button>
            </li>
          ))}
          {hits.length ? null : <li className="switch-none">{t('Nothing matches.')}</li>}
        </ul>
        <p className="switch-foot"><span><kbd>↑</kbd><kbd>↓</kbd> {t('to move')}</span><span><kbd>Enter</kbd> {t('to open')}</span><span><kbd>Esc</kbd> {t('to close')}</span></p>
      </div>
    </dialog>
  );
}
