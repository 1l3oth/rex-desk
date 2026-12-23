import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { answerNow } from '../../lib/answer';
import { t } from '../../lib/i18n';
import { rewriteStart } from '../../lib/memory-check';
import type { Interaction, MemoryCheckItem } from '../../lib/chat';
import '../../styles/memory-check.css';

type Verdict = { kind: 'keep' } | { kind: 'drop' } | { kind: 'fix'; text: string } | { kind: 'pick'; text: string };
type Done = Record<string, Verdict>;
const FLING = 110, RING = 2 * Math.PI * 12;
const saveKey = (id: string) => `rex-desk-memcheck:${id}`;
const load = (id: string): Done => { try { return JSON.parse(localStorage.getItem(saveKey(id)) || '{}') || {}; } catch { return {}; } };
const save = (id: string, done: Done) => { try { localStorage.setItem(saveKey(id), JSON.stringify(done)); } catch { /* storage full: answers still count until a reload */ } };
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const answerOf = (verdict: Verdict) => (verdict.kind === 'keep' ? 'Yes' : verdict.kind === 'drop' ? 'No' : verdict.text);
const topicOf = (item: MemoryCheckItem) => (item.kind === 'merge' || item.kind === 'conflict' ? item.name || '' : '');

function kindLabel(item: MemoryCheckItem) {
  if (item.kind === 'merge') return t('Merged from two computers');
  if (item.kind === 'conflict') return t('Two notes disagree');
  if (item.kind === 'suggestion') return t`${item.who || t('An agent')} suggests`;
  if (item.kind === 'teammate') return t("From a teammate's review");
  return t`${item.who || t('An agent')} is trying this`;
}

// Nothing is sent until the last card, so every choice can still be undone.
export function MemoryCheck({ item, onDone }: { item: Interaction; onDone: () => void }) {
  const items = item.memoryCheck?.items || [];
  const [done, setDone] = useState<Done>(() => load(item.id));
  const [editing, setEditing] = useState(false), [draft, setDraft] = useState(''), [open, setOpen] = useState(false);
  const [last, setLast] = useState(''), [said, setSaid] = useState(''), [sent, setSent] = useState(false);
  const card = useRef<HTMLDivElement>(null), orb = useRef<HTMLSpanElement>(null), drag = useRef<{ x: number; dx: number; id: number } | null>(null);
  const left = items.filter(entry => !done[entry.field]), top = left[0], count = items.length - left.length;
  const tally = { keep: 0, drop: 0, fix: 0 }; for (const verdict of Object.values(done)) tally[verdict.kind === 'pick' ? 'keep' : verdict.kind]++;
  const picks = top?.choices?.length === 2 ? top.choices : null;

  useEffect(() => { if (!last) return; const timer = setTimeout(() => setLast(''), 5000); return () => clearTimeout(timer); }, [last, count]);
  useEffect(() => { if (!items.length || left.length || sent) return; void finish(done); });

  async function finish(answers: Done) {
    setSent(true);
    if (!items.some(entry => !answers[entry.field])) await new Promise(resolve => setTimeout(resolve, still() ? 900 : 1300));
    const content: Record<string, string> = {}; for (const [field, verdict] of Object.entries(answers)) content[field] = answerOf(verdict);
    if (await answerNow(item, 'accept', content)) { try { localStorage.removeItem(saveKey(item.id)); } catch { /* nothing kept */ } onDone(); } else setSent(false);
  }
  function record(verdict: Verdict) {
    if (!top) return;
    const next = { ...done, [top.field]: verdict }; save(item.id, next); setDone(next);
    setLast(top.field); setEditing(false); setOpen(false);
    setSaid(verdict.kind === 'keep' || verdict.kind === 'pick' ? t('Kept.') : verdict.kind === 'drop' ? t('Dropped.') : t('Rewritten.'));
  }
  async function decide(verdict: Verdict, from = 0) {
    const node = card.current; if (!node || !top || sent) return;
    if (still()) { record(verdict); return; }
    const rotate = (dx: number) => `translateX(${dx}px) rotate(${dx / 30}deg)`;
    let frames: Keyframe[];
    if (verdict.kind === 'fix') {
      const box = node.getBoundingClientRect(), ring = orb.current?.getBoundingClientRect();
      const dx = ring ? ring.left + ring.width / 2 - (box.left + box.width / 2) : 0, dy = ring ? ring.top + ring.height / 2 - (box.top + box.height / 2) : -80;
      frames = [{ transform: 'none', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(.08)`, opacity: 0 }];
    } else {
      const away = (verdict.kind === 'keep' ? 1 : -1) * (node.offsetWidth + 80);
      frames = [{ transform: rotate(from), opacity: 1 }, { transform: rotate(away), opacity: 0, filter: verdict.kind === 'drop' ? 'grayscale(1)' : 'none' }];
    }
    await node.animate(frames, { duration: verdict.kind === 'fix' ? 420 : 300, easing: 'cubic-bezier(.4,0,.7,.2)', fill: 'forwards' }).finished.catch(() => {});
    record(verdict);
    node.getAnimations().forEach(animation => animation.cancel());
  }
  function undo() {
    if (!last || sent) return;
    const next = { ...done }; delete next[last]; save(item.id, next); setDone(next); setLast(''); setSaid(t('Back.'));
  }
  function rewrite() { if (!top || sent) return; setDraft(rewriteStart(top)); setEditing(true); }
  function key(event: KeyboardEvent<HTMLDivElement>) {
    if (editing) {
      if (event.key === 'Escape') { event.preventDefault(); setEditing(false); }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && draft.trim()) { event.preventDefault(); void decide({ kind: 'fix', text: draft.trim() }); }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); undo(); return; }
    if (event.ctrlKey || event.metaKey || event.altKey || (event.target as HTMLElement).closest('button')) return;
    const press = event.key.toLowerCase();
    if (picks && (press === '1' || press === '2')) { event.preventDefault(); void decide({ kind: 'pick', text: picks[Number(press) - 1] }); }
    else if (picks && press === '3') { event.preventDefault(); rewrite(); }
    else if (press === 'arrowright' || press === 'y') { event.preventDefault(); if (!picks) void decide({ kind: 'keep' }); }
    else if (press === 'arrowleft' || press === 'n') { event.preventDefault(); if (!picks) void decide({ kind: 'drop' }); }
    else if (press === 'e') { event.preventDefault(); rewrite(); }
  }
  function down(event: PointerEvent<HTMLDivElement>) {
    if (picks || editing || sent || event.button !== 0 || (event.target as HTMLElement).closest('button, textarea, a')) return;
    drag.current = { x: event.clientX, dx: 0, id: event.pointerId };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* the pointer is already gone */ }
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const hold = drag.current, node = card.current; if (!hold || !node || hold.id !== event.pointerId) return;
    hold.dx = event.clientX - hold.x;
    node.style.transition = 'none';
    node.style.transform = `translateX(${hold.dx}px) rotate(${hold.dx / 30}deg)`;
    node.style.setProperty('--pull', String(Math.max(-1, Math.min(1, hold.dx / FLING))));
  }
  function up(event: PointerEvent<HTMLDivElement>) {
    const hold = drag.current, node = card.current; drag.current = null; if (!hold || !node || hold.id !== event.pointerId) return;
    node.style.transition = ''; node.style.transform = ''; node.style.setProperty('--pull', '0');
    if (Math.abs(hold.dx) >= FLING) void decide({ kind: hold.dx > 0 ? 'keep' : 'drop' }, hold.dx);
  }

  const finished = !left.length;
  const ring = { strokeDasharray: RING, strokeDashoffset: RING * (1 - (items.length ? count / items.length : 0)) } as CSSProperties;
  return (
    <div className={`mc${finished ? ' done' : ''}`} role="group" aria-label={t('Memory check')} tabIndex={-1} onKeyDown={key}>
      <div className="mc-head">
        <span className="mc-orb" ref={orb} aria-hidden="true">
          <svg viewBox="0 0 28 28"><circle className="mc-track" cx="14" cy="14" r="12" /><circle className="mc-fill" cx="14" cy="14" r="12" transform="rotate(-90 14 14)" style={ring} /><path className="mc-tick" d="M9 14.5l3.2 3.2L19 11" /></svg>
          <b key={left.length} className="mc-left">{finished ? '' : left.length}</b>
        </span>
        <span className="mc-title"><b>{t('Memory check')}</b><small>{finished ? t`${tally.keep} kept, ${tally.fix} rewritten, ${tally.drop} dropped` : t('Is this right? Your agents are unsure.')}</small></span>
        {last && !finished ? <button key={last} type="button" className="mc-undo" onClick={undo} data-tip={t('Undo')} data-keys="Ctrl+Z">{t('Undo')}</button> : null}
        {!finished ? <button type="button" className="mc-later" onClick={() => void finish(done)} disabled={sent} data-tip={t('Send what you answered; the rest is asked another day')}>{t('Later')}</button> : null}
      </div>
      <p className="mc-live" aria-live="polite">{finished ? t('Memory is up to date.') : said}</p>
      {finished ? null : (
        <div className="mc-stack">
          {left.slice(1, 3).reverse().map((entry, index, list) => <div key={entry.field} className={`mc-card peek p${list.length - index}`} aria-hidden="true" />)}
          <div key={top.field} ref={card} className={`mc-card top${editing ? ' flip' : ''}${open ? ' open' : ''}`} data-kind={top.kind} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
            <div className="mc-face front" aria-hidden={editing}>
              <div className="mc-kind"><i />{kindLabel(top)}{topicOf(top) ? <span className="mc-topic">{topicOf(top)}</span> : null}</div>
              {picks ? (
                <div className="mc-picks" role="group" aria-label={t('Which one is right?')}>
                  <div className="mc-ask">{t('Which one is right?')}</div>
                  {picks.map((text, index) => <button key={index} type="button" className="mc-pick" onClick={() => void decide({ kind: 'pick', text })} aria-label={t`Use this one: ${text}`}><kbd className="mc-key">{index + 1}</kbd><span>{text}</span></button>)}
                  <button type="button" className="mc-pick other" onClick={rewrite}><kbd className="mc-key">3</kbd><span>{t('Neither, rewrite it')}</span></button>
                </div>
              ) : <blockquote className="mc-text" onClick={() => setOpen(value => !value)} title={open ? '' : t('Show all')}>{top.text}</blockquote>}
              {picks ? null : <div className="mc-acts">
                <button type="button" className="mc-btn drop" onClick={() => void decide({ kind: 'drop' })} data-tip={t('Drop: agents stop using this')}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 6l8 8M14 6l-8 8" /></svg><span>{t('Drop')}</span><kbd className="mc-key">N</kbd></button>
                <button type="button" className="mc-btn fix" onClick={rewrite} data-tip={t('Say it your way')}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 16l1-4 8-8 3 3-8 8zM11 6l3 3" /></svg><span>{t('Rewrite')}</span><kbd className="mc-key">E</kbd></button>
                <button type="button" className="mc-btn keep" onClick={() => void decide({ kind: 'keep' })} data-tip={t('Keep: right, stop asking')}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg><span>{t('Keep')}</span><kbd className="mc-key">Y</kbd></button>
              </div>}
            </div>
            <div className="mc-face back" aria-hidden={!editing}>
              <div className="mc-kind">{t('What should it say?')}</div>
              {editing ? <textarea className="mc-edit" aria-label={t('What should it say?')} value={draft} onChange={event => setDraft(event.currentTarget.value)} onFocus={event => { const end = event.currentTarget.value.length; event.currentTarget.setSelectionRange(end, end); }} autoFocus rows={4} /> : null}
              <div className="mc-acts">
                <button type="button" className="mc-btn" onClick={() => setEditing(false)}><span>{t('Cancel')}</span><kbd className="mc-key">Esc</kbd></button>
                <button type="button" className="mc-btn keep" disabled={!draft.trim()} onClick={() => void decide({ kind: 'fix', text: draft.trim() })}><span>{t('Save')}</span><kbd className="mc-key">Ctrl Enter</kbd></button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
