import { useQuery } from '@tanstack/react-query';
import type { BlockKind, BodyProps } from '../types';
import { modelOf, placeOf } from '../../classic/side';
import { EFFORT_LABEL } from '../../components/chat/options';
import { AIS, levelOf, usageOf } from '../../lib/ai-levels';
import { api } from '../../lib/api';
import { provider } from '../../lib/chat';
import { t } from '../../lib/i18n';
import { useWide } from '../alive';

// About: which AI it is, how hard it thinks and where it works. "Open" shows everything about it, with the settings.
type Data = { id: string; ai: string; model: string; effort: string; place: string; left: number | null; lessons: number };
type Tools = { servers?: { name: string; error?: string }[]; skills?: unknown[] };
type Fact = [label: string, value: string];

function Used({ left }: { left: number | null }) {
  const wide = useWide(); if (left === null) return null;
  const words = t`${100 - left}% of its limit used`;
  if (wide) return (
    <div className="b-limit"><span>{words}</span>
      <span className="trk" role="progressbar" aria-label={words} aria-valuenow={100 - left}><i style={{ transform: `translateX(${-left}%)` }} /></span>
    </div>
  );
  return <div className="b-step"><span>{words}</span><progress max={100} value={100 - left} aria-label={words} /></div>;
}
const Facts = ({ list }: { list: Fact[] }) => <ul className="b-list">{list.map(([label, value]) => <li key={label}><span className="low">{label}</span><em>{value}</em></li>)}</ul>;

function More({ data, facts }: { data: Data; facts: Fact[] }) {
  const { data: tools } = useQuery({ queryKey: ['agent-tools', data.id], queryFn: () => api<Tools>(`/agents/tools?agent=${encodeURIComponent(data.id)}`), staleTime: Infinity });
  const linked = (tools?.servers || []).filter(server => !server.error).map(server => server.name).join(', ');
  const [ai, ...rest] = facts, wait = t('Checking…');
  const known: Fact[] = [[t('Connected'), tools ? linked || t('None.') : wait], [t('Skills'), tools ? String(tools.skills?.length || 0) : wait]];
  const list: Fact[] = [ai, [t('Model'), data.model], ...rest, ...known, [t('Lessons learned'), String(data.lessons)]];
  return <><Facts list={list} /><Used left={data.left} /></>;
}
function Body({ data, block }: BodyProps<Data>) {
  const facts: Fact[] = [['AI', data.ai], [t('Effort'), data.effort], [t('Works on'), data.place]];
  if (block.size === 's') return <Facts list={facts} />;
  if (block.view === 'more' || block.size === 'l') return <More data={data} facts={facts} />;
  return <><dl className="b-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><Used left={data.left} /></>;
}

export const about: BlockKind<Data> = {
  type: 'about', page: 'about', name: () => t('About'),
  views: [{ id: 'short', name: () => t('Short') }, { id: 'more', name: () => t('More facts') }],
  data: ({ snap, agent }) => {
    const ai = AIS.find(one => one === agent.provider) || 'claude', profile = agent.profile || snap.config?.agentProfiles?.[ai] || '';
    return {
      id: agent.main ? 'main' : agent.id, ai: provider(agent.provider || 'claude'), model: modelOf(snap, agent), effort: EFFORT_LABEL[agent.effort || ''] || t('Default'),
      place: placeOf(snap, agent), left: levelOf(usageOf(snap.usage, ai, profile)?.windows)?.left ?? null, lessons: agent.lessons?.length || 0,
    };
  },
  Body,
};
