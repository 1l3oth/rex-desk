import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { t } from '../lib/i18n';
import { useSnapshot } from '../lib/query';
import type { Snapshot } from '../lib/types';
import { modKey } from '../lib/keyboard';
import { nav } from '../classic/open';

// Ctrl+K (or the search box in the title bar): one box to jump to a chat, an agent, a group chat, a task, a page or a setting.
type Kind = 'chat' | 'agent' | 'room' | 'task' | 'place' | 'setting';
type Entry = { kind: Kind; label: string; hint: string; go?: [string, string]; setting?: string };
type Snap = Omit<Snapshot, 'tasks'> & { rooms?: { id: string; name: string; members?: unknown[] }[]; tasks?: { id: string; title?: string; titleEn?: string; taskNumber?: string | number; externalId?: string; statusName?: string; status?: string; demo?: boolean; active?: boolean; local?: boolean }[] };
const ICON: Record<Kind, React.ReactNode> = {
  chat: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z" />,
  agent: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  room: <><circle cx="9" cy="8" r="3.5" /><circle cx="17" cy="9" r="2.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M15 14.5a5 5 0 0 1 6.5 5" /></>,
  task: <path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" />,
  place: <path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  setting: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></>,
};
const KIND_LABEL = (): Record<Kind, string> => ({ chat: t('Chat'), agent: t('Agent'), room: t('Group chat'), task: t('Task'), place: t('Place'), setting: t('Settings') });
const PLACES = () => [['inbox', t('Needs you')], ['tasks', t('Tasks')], ['person', t('Knowledge')], ['monitor', t('Memory')], ['devices', t('Devices')], ['worktrees', t('Worktrees')], ['net', t('Agents online')]];
const SETTINGS = () => [['general', t('General, look and theme')], ['notify', t('Notifications')], ['agents', t('Agents')], ['ai', t('AI accounts and Local AI')], ['projects', t('Projects')], ['tasks', t('Task sources and schedule')], ['voice', t('Voice and control')], ['backup', t('Account, backup and devices')], ['storage', t('Storage and folders')]];

function everything(snap: Snap): Entry[] {
  const out: Entry[] = [{ kind: 'chat', label: t('Rex Agent'), hint: t('Knows every project'), go: ['main', ''] }];
  // An agent opens its chat, as in the chat list; one with no chat yet opens its page.
  for (const agent of snap.specialists || []) if (agent.kind !== 'main') out.push({ kind: 'agent', label: agent.name, hint: [agent.projectSlug, agent.status?.label].filter(Boolean).join(' · '), go: agent.runId ? ['run', agent.runId] : ['specialist', agent.id] });
  for (const room of snap.rooms || []) out.push({ kind: 'room', label: room.name, hint: t`${(room.members || []).length} agents`, go: ['room', room.id] });
  for (const [type, label] of PLACES()) out.push({ kind: 'place', label, hint: '', go: [type, ''] });
  for (const task of (snap.tasks || []).filter(item => !item.demo && (item.active || item.local)).slice(0, 400)) out.push({ kind: 'task', label: task.titleEn || task.title || t('Task'), hint: `#${task.taskNumber || task.externalId || ''} ${task.statusName || task.status || ''}`.trim(), go: ['task', task.id] });
  for (const [section, label] of SETTINGS()) out.push({ kind: 'setting', label, hint: t('Settings'), setting: section });
  return out;
}
// Words in any order; the name counts more than the hint, and a match at the start counts most.
function score(item: Entry, words: string[]) {
  const name = item.label.toLowerCase(), hint = (item.hint || '').toLowerCase();
  let total = 0;
  for (const word of words) {
    if (name.startsWith(word)) total += 6; else if (name.includes(` ${word}`) || name.includes(`_${word}`)) total += 4; else if (name.includes(word)) total += 3; else if (hint.includes(word)) total += 1; else return 0;
  }
  return total + (item.kind === 'chat' || item.kind === 'agent' ? 1 : 0);
}

const usePalette = create<{ open: boolean }>(() => ({ open: false }));
export const openPalette = () => usePalette.setState({ open: true });

function Box({ close }: { close: () => void }) {
  const snap = (useSnapshot().data || {}) as Snap;
  const [query, setQuery] = useState(''), [picked, setPicked] = useState(0), list = useRef<HTMLUListElement>(null);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean), all = everything(snap);
  const shown = words.length ? all.map(item => [item, score(item, words)] as const).filter(([, value]) => value).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([item]) => item)
    : all.filter(item => item.kind !== 'task').slice(0, 10);
  const at = Math.min(picked, Math.max(0, shown.length - 1));
  useEffect(() => { list.current?.querySelector('li.on')?.scrollIntoView({ block: 'nearest' }); }, [at, query]);
  const go = (item?: Entry) => { close(); if (!item) return; if (item.setting) nav.open?.('settings', item.setting); else if (item.go) nav.open?.(...item.go); };
  const keys = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setPicked(Math.min(shown.length - 1, at + 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setPicked(Math.max(0, at - 1)); }
    else if (event.key === 'Enter') { event.preventDefault(); go(shown[at]); }
    else if (event.key === 'Escape') { event.preventDefault(); close(); }
  };
  return (
    <div className="cp-back" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
      <div className="cp" role="dialog" aria-label={t`Jump to`}>
        <label className="cp-input"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input type="text" autoFocus placeholder={t`Search or jump to a chat, agent, task or setting`} aria-label={t`Search`} autoComplete="off" spellCheck={false} value={query} onChange={event => { setQuery(event.target.value); setPicked(0); }} onKeyDown={keys} /><kbd>Esc</kbd></label>
        <ul ref={list} className="cp-list" role="listbox">{shown.length ? shown.map((item, index) => (
          <li key={`${item.kind}:${item.go?.join(':') || item.setting}`} role="option" className={index === at ? 'on' : ''} aria-selected={index === at} onClick={() => go(item)} onMouseMove={() => { if (index !== at) setPicked(index); }}>
            <span className="cp-ic"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICON[item.kind]}</svg></span>
            <span className="cp-name">{item.label}{item.hint ? <small>{item.hint}</small> : null}</span><span className="cp-kind">{KIND_LABEL()[item.kind]}</span>
          </li>
        )) : <li className="cp-empty">{t`Nothing found`}</li>}</ul>
        <div className="cp-foot"><span><kbd>↑</kbd><kbd>↓</kbd> {t`move`}</span><span><kbd>Enter</kbd> {t`open`}</span><span className="cp-keys"><kbd>Alt+↑</kbd><kbd>Alt+↓</kbd> {t`chats`}</span><span><kbd>{modKey()}1-9</kbd> {t`chat 1 to 9`}</span><span><kbd>{modKey()}[</kbd> {t`last chat`}</span></div>
      </div>
    </div>
  );
}

export function Palette() {
  const open = usePalette(state => state.open);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') { event.preventDefault(); usePalette.setState(state => ({ open: !state.open })); } };
    const click = (event: MouseEvent) => { if ((event.target as Element).closest?.('[data-palette-open]')) openPalette(); };
    document.addEventListener('keydown', key); document.addEventListener('click', click);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('click', click); };
  }, []);
  return open ? <Box close={() => usePalette.setState({ open: false })} /> : null;
}
