import { useQuery } from '@tanstack/react-query';
import type { Agent } from '../lib/types';

// The classic look's pictures: an agent's drawn face, a meeting room's two faces, initials, and the Rex Agent core.
// The same markup as public/chat-rooms.js avatarHtml and public/rex-core.js, so the classic styles draw them.
const hashOf = (text: string) => [...String(text)].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7);
const pictures = new Map<number, string>();
const REX_MARK = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#3a72e8"/><g fill="#fff"><rect x="16" y="16" width="14" height="14" rx="3"/><rect x="34" y="16" width="14" height="14" rx="3"/><rect x="16" y="34" width="14" height="14" rx="3"/><rect x="34" y="34" width="14" height="14" rx="3" opacity=".55"/></g></svg>');

// The face drawings are the classic look's own file; they load once, after the page shows.
export function useFaces() {
  return useQuery({ queryKey: ['avatars'], queryFn: () => import('../../../public/avatars.js') as Promise<{ AVATARS: string[] }>, staleTime: Infinity, gcTime: Infinity });
}
export function agentPicture(agent: Partial<Agent>, faces?: string[]) {
  const value = String(agent?.avatar || '');
  if (value.startsWith('data:image/')) return value;
  if (!faces?.length) return '';
  const number = Number(/^a:(\d+)$/.exec(value)?.[1] ?? hashOf(agent?.id || agent?.name || '') % faces.length) % faces.length;
  if (!pictures.has(number)) pictures.set(number, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(faces[number])}`);
  return pictures.get(number)!;
}
export const initials = (name: string) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase() || '?';

type AvProps = { name: string; size?: string; agent?: Partial<Agent> | null; members?: string[] | null; image?: string; roomId?: string; at?: string; agents?: Partial<Agent>[] };
export function Av({ name, size = '', agent = null, members = null, image = '', roomId = '', at = '', agents = [] }: AvProps) {
  const { data } = useFaces();
  const faces = data?.AVATARS;
  if (members && !image) {
    const list = members.map(member => member === 'main' ? REX_MARK : agents.find(item => item.id === member)).filter(Boolean).slice(0, 2).map(face => typeof face === 'string' ? face : agentPicture(face as Agent, faces)).filter(Boolean);
    if (list.length === 2) return <span className={`av av-pair ${size}`} aria-hidden="true"><img src={list[0]} alt="" /><img src={list[1]} alt="" /></span>;
    if (list.length === 1) return <span className={`av av-agent ${size}`}><img src={list[0]} alt="" /></span>;
  }
  if (agent) { const src = agentPicture(agent, faces); if (src) return <span className={`av av-agent ${size}`}><img src={src} alt="" /></span>; }
  if (image && roomId) return <span className={`av ${size}`}><img src={`/api/rooms/${encodeURIComponent(roomId)}/image?v=${encodeURIComponent(at)}`} alt="" /></span>;
  return <span className={`av av${hashOf(name) % 8} ${size}`}>{initials(name)}</span>;
}

// The Rex Agent's orb with one small light per agent (up to five).
const MOONS = [[40, 5.2], [46, 4], [34, 3.6], [46, 3.4], [40, 3]];
export function RexCore({ size = 'sm', agents = 3 }: { size?: string; agents?: number }) {
  const count = Math.max(1, Math.min(5, Number(agents) || 1));
  return (
    <span className={`av rex-core ${size}`} role="img" aria-label="Rex Agent">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <defs><radialGradient id="rex-core-orb" cx="40%" cy="35%"><stop offset="0" className="rc-s0" /><stop offset=".38" className="rc-s1" /><stop offset="1" className="rc-s2" /></radialGradient></defs>
        <circle className="rc-glow" cx="50" cy="50" r="30" /><circle className="rc-ring" cx="50" cy="50" r="40" /><circle className="rc-orb" cx="50" cy="50" r="25" />
        {MOONS.slice(0, count).map(([radius, dot], index) => <g key={index} className={`rc-orbit rc-o${index}`}><circle className="rc-moon" cx="50" cy={50 - radius} r={dot} /></g>)}
      </svg>
    </span>
  );
}

export const WithDot = ({ children, dot }: { children: React.ReactNode; dot?: string }) => <span className="avwrap">{children}{dot ? <span className={`sdot ${dot}`} /> : null}</span>;
export const Raw = ({ html, className, tag = 'span' }: { html: string; className?: string; tag?: 'span' | 'i' }) => tag === 'i' ? <i className={className} dangerouslySetInnerHTML={{ __html: html }} /> : <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;

// The same pictures as HTML, for the classic helpers that take an avatar function (ctx.avatar).
export function avatarHtml({ name, agent = null, size = '' }: { name: string; agent?: Partial<Agent> | null; size?: string }, faces?: string[]) {
  const src = agent ? agentPicture(agent, faces) : '';
  if (src) return `<span class="av av-agent ${size}"><img src="${src}" alt=""></span>`;
  return `<span class="av av${hashOf(name) % 8} ${size}">${initials(name).replace(/[<>&"]/g, '')}</span>`;
}
