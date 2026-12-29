import '../styles/edge.css';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { t } from '../lib/i18n';

// The edges between the list, the chat and the side panel: drag one, or use the arrow keys; a double click puts it back.
// public/glass.css turns the picked width into the shown one: in a smaller window it gives way and the pick stays.
type Edge = { key: string; pick: string; panel: string; min: number; max: number; /** Which way makes the panel wider. */ way: 1 | -1 };
const LIST: Edge = { key: 'rex-list-width', pick: '--left-pick', panel: 'rail', min: 272, max: 480, way: 1 };
const SIDE: Edge = { key: 'rex-side-width', pick: '--side-pick', panel: 'side', min: 312, max: Infinity, way: -1 };
const CHAT = 400, root = document.documentElement;
const saved = ({ key }: Edge) => { try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; } };
const keep = ({ key }: Edge, width: number) => { try { if (width) localStorage.setItem(key, String(width)); else localStorage.removeItem(key); } catch { /* private window */ } };
const show = ({ pick }: Edge, width: number) => { if (width) root.style.setProperty(pick, `${width}px`); else root.style.removeProperty(pick); };
for (const edge of [LIST, SIDE]) show(edge, saved(edge));

function measure({ panel, min, max }: Edge) {
  const box = document.getElementById(panel), chat = document.querySelector<HTMLElement>('.stage-main') || document.getElementById('stage');
  const width = box?.offsetWidth || min, room = Math.max(0, (chat?.offsetWidth || 0) - CHAT);
  // The page can be drawn smaller or larger (text size), the pointer cannot.
  return { width, scale: (box?.getBoundingClientRect().width || width) / width, most: Math.max(min, Math.min(max, width + room)) };
}

function Handle({ edge, name }: { edge: Edge; name: string }) {
  const from = useRef<{ x: number; width: number; scale: number; most: number } | null>(null), [now, setNow] = useState({ width: 0, most: 0 }), [drags, setDrags] = useState(false);
  useEffect(() => {
    const box = document.getElementById(edge.panel), stage = document.getElementById('stage'); if (!box) return;
    const watch = new ResizeObserver(() => { const { width, most } = measure(edge); setNow({ width, most }); }); watch.observe(box); if (stage) watch.observe(stage);
    return () => watch.disconnect();
  }, [edge]);
  useEffect(() => { if (!drags) return; root.classList.add('edge-drag'); return () => root.classList.remove('edge-drag'); }, [drags]);
  const set = (next: number, most: number) => { const to = Math.round(Math.min(most, Math.max(edge.min, next))); show(edge, to); return to; };
  const end = () => { from.current = null; setDrags(false); };
  const lost = () => { if (from.current) { end(); show(edge, saved(edge)); } };
  const back = () => { keep(edge, 0); show(edge, 0); };
  const at = (event: PointerEvent, start: NonNullable<typeof from.current>) => set(start.width + edge.way * (event.clientX - start.x) / start.scale, start.most);
  const down = (event: PointerEvent<HTMLElement>) => {
    if (event.button) return;
    event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
    from.current = { x: event.clientX, ...measure(edge) }; setDrags(true);
  };
  const move = (event: PointerEvent<HTMLElement>) => { if (from.current) at(event, from.current); };
  const up = (event: PointerEvent<HTMLElement>) => {
    const start = from.current; if (!start) return;
    end(); if (Math.abs(event.clientX - start.x) > 2) keep(edge, at(event, start)); else show(edge, saved(edge));
  };
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Enter') { event.preventDefault(); back(); return; }
    const { width, most } = measure(edge), step = 16 * edge.way, to = ({ ArrowRight: width + step, ArrowLeft: width - step, Home: edge.min, End: most } as Record<string, number>)[event.key];
    if (to !== undefined) { event.preventDefault(); keep(edge, set(to, most)); }
  };
  return <span className={`edge of-${edge.panel}${drags ? ' on' : ''}`} role="slider" tabIndex={0} aria-orientation="horizontal"
    aria-controls={edge.panel} aria-label={name} title={t('Drag to make it wider. Double-click puts it back.')}
    aria-valuenow={now.width} aria-valuemin={edge.min} aria-valuemax={now.most}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={lost} onLostPointerCapture={lost} onDoubleClick={back} onKeyDown={keys} />;
}

export const ListEdge = () => <Handle edge={LIST} name={t('Width of the list')} />;
export const SideEdge = () => <Handle edge={SIDE} name={t('Width of the side panel')} />;
