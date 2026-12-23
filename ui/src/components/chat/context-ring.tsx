import { useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import type { Run } from '../../lib/types';
import { FloatPop } from './float-pop';

// How full the agent's memory of this chat is, as a ring with the percent inside.
export function ContextRing({ run, working }: { run: Run; working: boolean }) {
  const used = Number((run as { contextUsed?: number }).contextUsed || 0), size = Number((run as { contextWindow?: number }).contextWindow || 200000), share = Math.min(1, used / size), round = 2 * Math.PI * 9, pct = Math.round(share * 100);
  const kilo = (value: number) => value >= 1000000 ? `${(value / 1000000).toFixed(1)}M` : value >= 1000 ? `${Math.round(value / 1000)}k` : String(value);
  const title = used ? t`Context: ${kilo(used)} of ${kilo(size)} (${Math.round(share * 100)}%). Click for details.${share > 0.7 ? ' Getting full: /clear starts fresh with a summary.' : ''}` : t('Context: empty. It fills as you talk. Click for details.');
  // Click for details (public/chat-composer.js contextDetailHtml): the window, the last reply and the whole chat.
  const [open, setOpen] = useState(false), panel = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!open) return; const away = (event: PointerEvent) => { if (!panel.current?.contains(event.target as Node) && !(event.target as Element).closest?.('.ring.ctx')) setOpen(false); }; const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); button.current?.focus(); } }; document.addEventListener('pointerdown', away); document.addEventListener('keydown', escape); return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape); }; }, [open]);
  return <span className="ring-host"><button ref={button} type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={`ring ctx ${share > 0.85 ? 'full' : share > 0.6 ? 'mid' : ''} ${working ? 'busy' : ''}`} title={title} aria-label={title}><svg viewBox="0 0 22 22" width="24" height="24" aria-hidden="true"><circle cx="11" cy="11" r="9" className="ring-bg" /><circle cx="11" cy="11" r="9" className="ring-fill" strokeDasharray={`${(share * round).toFixed(2)} ${round.toFixed(2)}`} transform="rotate(-90 11 11)" /></svg><span className="ring-pct">{pct}</span></button>{open ? <FloatPop ref={panel} anchor={button} className="ctx-panel" id="ctx-panel"><ContextDetail run={run} /></FloatPop> : null}</span>;
}

function ContextDetail({ run }: { run: Run }) {
  const r = run as Run & { contextUsed?: number; contextWindow?: number; lastTokens?: Record<string, number>; tokensTotal?: Record<string, number> };
  const kilo = (value: number) => value >= 1e9 ? `${(value / 1e9).toFixed(2)}B` : value >= 1e6 ? `${(value / 1e6).toFixed(2)}M` : value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(Math.round(value || 0));
  const used = Number(r.contextUsed || 0), size = Number(r.contextWindow || 200000), share = size ? Math.min(1, used / size) : 0;
  const last = r.lastTokens || {}, total = r.tokensTotal || {};
  const row = (label: string, value: string) => <div className="ctxd-row" key={label}><span>{label}</span><b>{value}</b></div>;
  return (
    <div className="ctxd">
      <div className="ctxd-head"><strong>{t('Context in this chat')}</strong><span className="muted">{kilo(used)} / {kilo(size)} · {Math.round(share * 100)}%</span></div>
      <div className="ctxd-bar"><i style={{ width: `${Math.round(share * 100)}%` }} className={share > 0.85 ? 'full' : share > 0.6 ? 'mid' : ''} /></div>
      {share > 0.7 ? <p className="ctxd-warn">{t('Getting full. Type /clear to start fresh with a short summary.')}</p> : null}
      <div className="ctxd-sec">{t('Right now in the window')}</div>
      {row(t("In the agent's mind"), kilo(used))}
      {row(t('Room left'), kilo(Math.max(0, size - used)))}
      <div className="ctxd-sec">{t('Last reply')}</div>
      {row(t('Fresh input (billed)'), kilo(last.input || 0))}
      {row(t('Reused from cache (cheap)'), kilo(last.cacheRead || 0))}
      {row(t('Written to cache'), kilo(last.cacheWrite || 0))}
      {row(t("The agent's output"), kilo(last.output || 0))}
      {last.steps ? row(t('Tool steps'), String(last.steps)) : null}
      <div className="ctxd-sec">{t('This whole chat')}</div>
      {row(t('Total input'), kilo(total.input || 0))}
      {row(t('Total from cache'), kilo(total.cacheRead || 0))}
      {row(t('Total output'), kilo(total.output || 0))}
      <p className="ctxd-foot muted">{t('A per-part split (system, tools, messages) is not shown: the AI engine reports only these totals.')}</p>
    </div>
  );
}
