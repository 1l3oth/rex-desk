import { t, locale } from '../../../public/i18n.js';
import { someone, wantsIn, type Visitor } from '../features/share/words.ts';

// Notices: what each kind is called, who it is from, how long ago, and the short tones they play.
export type Notice = { id: string; key: string; kind: string; title: string; body: string; at: string; read?: boolean; alert?: boolean; label?: string; from?: string; agentId?: string; project?: string; target: { type: string; id?: string }; /** Who knocks at a shared page, the how manyth. */ visitor?: Visitor & { nth: number } };
export const KIND = (): Record<string, [string, string]> => ({ work: [t('Done'), 'reply'], ask: [t('Needs you'), 'ask'], reply: [t('Replied'), 'reply'], room: [t('Group chat'), 'room'], mention: [t('To you'), 'ask'], failed: [t('Stopped'), 'failed'], knock: [t('Shared'), 'ask'], phone: [t('Phone'), 'ask'] });
// A phone that came in is said in the person's language; every other notice holds an agent's own words.
export const noticeTitle = (item: Notice) => {
  if (item.visitor) return wantsIn(item.visitor.nth);
  return item.kind === 'phone' ? t`${item.from || ''} came in` : item.title;
};
/** Plain words: the marks around bold ones are left out. */
export function noticeBody(item: Notice) {
  const body = item.kind === 'phone' ? t(item.body) : String(item.body).replaceAll('**', '');
  return item.visitor ? `${someone(item.visitor)} · ${body}` : body;
}
export const TONES = (): [string, string][] => [['chime', t('Chime')], ['soft', t('Soft')], ['pop', t('Pop')], ['bell', t('Bell')]];
export const kindOf = (item: Notice) => { const [kindLabel, tone] = KIND()[item.kind] || [t('Update'), 'reply']; return { label: item.label ? t(item.label) : kindLabel, tone }; };

export function noticeKey(view?: { type?: string; id?: string } | null) {
  if (view?.type === 'main') return 'main:';
  if (view?.type === 'room' || view?.type === 'run') return `${view.type}:${view.id}`;
  if (view?.type === 'inbox') return 'inbox:';
  return '';
}
export const when = (at: string) => { const minutes = Math.round((Date.now() - Date.parse(at)) / 60000); return minutes < 1 ? t('now') : minutes < 60 ? t`${minutes} min` : minutes < 1440 ? t`${Math.round(minutes / 60)} h` : new Date(at).toLocaleDateString(locale(), { month: 'short', day: 'numeric' }); };
export const who = (item: Pick<Notice, 'from' | 'title'>) => item.from || String(item.title || '').replace(/ (replied|stopped|in .*|asked you.*)$/, '').replace(/^(Needs your (OK|answer)|Done|Failed|Stopped on a usage limit) · /, '') || t('Rex Desk');
type Sender = { id?: string; name: string; kind?: string; avatar?: string; projectSlug?: string };
// The agent a notice is from: by its id, else by a name only one agent has (older notices), so same-named agents never swap pictures.
export function noticeAgent<A extends Sender>(item: Notice, agents: A[]) {
  const name = who(item), id = item.agentId || '';
  const byId = id ? agents.find(agent => agent.id === id || (id === 'main' && agent.kind === 'main')) : undefined;
  const named = byId ? [] : agents.filter(agent => agent.name === name);
  const agent = byId || (!id && named.length === 1 ? named[0] : undefined);
  return { name: agent?.name || name, agent, project: agent?.projectSlug || item.project || '' };
}

let audio: AudioContext | null = null;
const context = () => audio ||= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
export function playTone(tone = 'chime', kind = 'reply', volume = 0.6) {
  try {
    const sound = context();
    // A sound started while the context is still suspended was lost: play only once resume() has finished.
    if (sound.state === 'suspended') { sound.resume().then(() => playNotes(sound, tone, kind, volume), () => {}); return; }
    playNotes(sound, tone, kind, volume);
  } catch { /* no sound on this device */ }
}
function playNotes(sound: AudioContext, tone: string, kind: string, volume: number) {
  try {
    const notes = kind === 'ask' || kind === 'mention' ? [[784, 0], [988, 0.11], [1319, 0.22]] : kind === 'failed' ? [[392, 0], [294, 0.16]]
      : ({ chime: [[880, 0], [1319, 0.12]], soft: [[660, 0]], pop: [[520, 0], [780, 0.06]], bell: [[1047, 0], [1568, 0.02]] } as Record<string, number[][]>)[tone] || [[880, 0]];
    const start = sound.currentTime + 0.01, master = sound.createGain(); master.gain.value = Math.max(0, Math.min(1, volume)) * 0.35; master.connect(sound.destination);
    for (const [frequency, offset] of notes) {
      const osc = sound.createOscillator(), gain = sound.createGain(), length = tone === 'bell' ? 0.9 : tone === 'pop' ? 0.12 : 0.32;
      osc.type = tone === 'pop' ? 'triangle' : 'sine'; osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + offset); gain.gain.exponentialRampToValueAtTime(1, start + offset + 0.012); gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + length);
      osc.connect(gain); gain.connect(master); osc.start(start + offset); osc.stop(start + offset + length + 0.05);
    }
  } catch { /* no sound on this device */ }
}
// Page sound stays locked until the first click or key: unlock then so a later chime is heard.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const unlock = () => { try { const sound = context(); if (sound.state === 'suspended') void sound.resume().catch(() => {}); } catch { /* no sound */ } };
  window.addEventListener('pointerdown', unlock, { once: true, capture: true });
  window.addEventListener('keydown', unlock, { once: true, capture: true });
}
