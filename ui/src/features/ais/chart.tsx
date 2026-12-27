import { memo, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { t } from '../../lib/i18n';
import { SPRING } from './bits';
import { ALL, dayText, money, nameOf, tokensText, type Day } from './data';

// One bar for a day (for three days or a week in a long time), in the colours of the AIs that did the work.
type Bar = { from: string; to: string; sums: Record<string, { tokens: number; dollars: number }> };
const barsOf = (days: Day[]): Bar[] => {
  const step = days.length > 120 ? 7 : days.length > 60 ? 3 : 1, bars: Bar[] = [];
  for (let end = days.length; end > 0; end -= step) {
    const part = days.slice(Math.max(0, end - step), end), sums: Bar['sums'] = {};
    for (const day of part) for (const [ai, sum] of Object.entries(day.by)) sums[ai] = { tokens: (sums[ai]?.tokens || 0) + sum.tokens, dollars: (sums[ai]?.dollars || 0) + sum.dollars };
    bars.unshift({ from: part[0].day, to: part.at(-1)!.day, sums });
  }
  return bars;
};
const dayOf = (bar: Bar) => bar.from === bar.to ? dayText(bar.from, true) : t`${dayText(bar.from)} to ${dayText(bar.to)}`;
const worth = (sum?: { tokens: number; dollars: number }) => !sum ? '' : sum.dollars > 0 ? money(sum.dollars) : t`${tokensText(sum.tokens)} tokens`;

const Bars = memo(function Bars({ bars, ais, unit }: { bars: Bar[]; ais: string[]; unit: 'dollars' | 'tokens' }) {
  const of = (bar: Bar) => ais.reduce((sum, ai) => sum + (bar.sums[ai]?.[unit] || 0), 0), top = Math.max(...bars.map(of)) || 1;
  return <>{bars.map((bar, index) => <span key={bar.from} className="ais-bar">{of(bar) ? <motion.span initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ ...SPRING, delay: Math.min(0.4, index * 0.012) }}>{[...ais].reverse().filter(ai => bar.sums[ai]?.[unit]).map(ai => <i key={ai} data-ai={ai} style={{ height: `${bar.sums[ai][unit] / top * 100}%` }} />)}</motion.span> : null}</span>)}</>;
});

export function Chart({ days, ai, label }: { days: Day[]; ai: string; label: string }) {
  const bars = useMemo(() => barsOf(days), [days]), ais = useMemo(() => ai ? [ai] : [...ALL], [ai]), unit = days.some(day => ais.some(id => day.by[id]?.dollars)) ? 'dollars' : 'tokens';
  const [over, setOver] = useState<number | null>(null), box = useRef<HTMLDivElement>(null), last = bars.length - 1, bar = over === null ? undefined : bars[over];
  const at = (event: React.PointerEvent) => { const rect = box.current!.getBoundingClientRect(); setOver(Math.min(last, Math.max(0, Math.floor((event.clientX - rect.left) / rect.width * bars.length)))); };
  const keys = (event: React.KeyboardEvent) => {
    const now = over ?? last, next = { ArrowLeft: now - 1, ArrowDown: now - 1, ArrowRight: now + 1, ArrowUp: now + 1, Home: 0, End: last }[event.key];
    if (event.key === 'Escape') setOver(null);
    if (next === undefined) return;
    event.preventDefault(); setOver(Math.min(last, Math.max(0, next)));
  };
  const parts = bar ? ais.filter(id => bar.sums[id]?.tokens) : [], says = (one: Bar) => `${dayOf(one)}: ${ais.filter(id => one.sums[id]?.tokens).map(id => `${nameOf(id)} ${worth(one.sums[id])}`).join(', ') || t('Nothing yet')}`;
  return <div className="ais-chart-box">
    <div ref={box} className="ais-chart" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={last} aria-valuenow={over ?? last} aria-valuetext={says(bar || bars[last])}
      onPointerMove={at} onPointerDown={at} onPointerLeave={event => { if (event.pointerType === 'mouse') setOver(null); }} onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setOver(over ?? last); }} onBlur={() => setOver(null)} onKeyDown={keys}>
      {over === null ? null : <span className="ais-over" style={{ left: `${over / bars.length * 100}%`, width: `${100 / bars.length}%` }} />}
      <Bars bars={bars} ais={ais} unit={unit} />
      <AnimatePresence>{bar && over !== null ? <motion.div className="ais-tip" aria-hidden="true" style={{ left: `${(over + 0.5) / bars.length * 100}%`, '--shift': `${over / Math.max(1, last) * -100}%` } as React.CSSProperties} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
        <b>{dayOf(bar)}</b>{parts.length ? parts.map(id => <span key={id}><i data-ai={id} />{nameOf(id)}<em>{worth(bar.sums[id])}</em></span>) : <span>{t('Nothing yet')}</span>}</motion.div> : null}</AnimatePresence>
    </div>
    <div className="ais-dates" aria-hidden="true"><span>{dayText(bars[0].from)}</span>{last > 1 ? <span>{dayText(bars[Math.floor(bars.length / 2)].from)}</span> : null}{last ? <span>{dayText(bars[last].to)}</span> : null}</div>
  </div>;
}
