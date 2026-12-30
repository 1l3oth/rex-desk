import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { queryClient } from '../lib/query';
import { useNear } from './made-frame';
import { sayNo } from './tell-agent';
import { usePageLook } from './page-look';
import type { Colour, LivePage, Size } from './types';

// A running web page of this computer at work on the board (src/live-pages.js): the question first, then the page itself, in a
// frame inside an empty page of ours. It runs only while it is in sight, and comes back by itself when it was stopped.
type State = 'away' | 'ask' | 'no' | 'off' | 'desk' | 'refuses' | 'on';
const EVERY = 3000, BLINK = 500, HIGH = { s: 170, m: 340 }, TALL = { least: 420, most: 1200, around: 74 };
const BOX = 'allow-scripts allow-same-origin allow-forms';
const WHY: Record<'away' | 'off' | 'desk' | 'refuses', () => string> = {
  away: () => t('This page runs on another computer. Open Rex Desk there to see it.'),
  off: () => t('This page is not running right now. It comes back by itself.'),
  desk: () => t('This address is Rex Desk itself, so it does not show here.'),
  refuses: () => t('This page does not let itself be shown here.'),
};

/** How high the page stands. The largest size takes the room of the panel, so with its block it is in sight as a whole. */
function useHigh(box: RefObject<HTMLElement | null>, size: Size) {
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const panel = box.current?.closest('.b-scroll'); if (!panel) return;
    const look = new ResizeObserver(() => setRoom(panel.clientHeight));
    look.observe(panel); return () => look.disconnect();
  }, [box]);
  return size === 'l' ? Math.max(TALL.least, Math.min(TALL.most, room - TALL.around)) : HIGH[size];
}

/** The person's answer for the address they saw; null takes the answer back. */
export async function answerPage({ id, address }: LivePage, yes: boolean | null) {
  try { await api(`/pages/${id}/allow`, { method: 'POST', data: { yes, address } }); } catch (error) { sayNo(error); }
  await Promise.all([queryClient.refetchQueries({ queryKey: ['state'] }), queryClient.refetchQueries({ queryKey: ['live-page', id] })]);
}

function Ask({ page, name, no }: { page: LivePage; name: string; no: boolean }) {
  const [busy, setBusy] = useState(false), since = useRef(0);
  useEffect(() => { since.current = performance.now(); }, []);
  // Only a press of the person, and not the second half of a double click on what stood here before.
  const press = (event: React.MouseEvent, yes: boolean) => {
    if (!event.isTrusted || busy || performance.now() - since.current < BLINK) return;
    setBusy(true); void answerPage(page, yes).finally(() => setBusy(false));
  };
  const words = no ? t('You said no to this page.') : t`${name} wants to show you a page on this computer.`;
  return (
    <div className="b-ask" role="group" aria-label={words} data-page-ask>
      <p><b title={page.address}>{words}</b></p>
      <div><button type="button" className={`wk-word${no ? '' : ' main'}`} data-page-yes disabled={busy} onClick={event => press(event, true)}>{t('Allow')}</button>
        {no ? null : <button type="button" className="wk-word" data-page-no disabled={busy} onClick={event => press(event, false)}>{t('No')}</button>}</div>
    </div>
  );
}

/**
 * Lifts the page over the whole window and back. It stays the same element, so a video plays on. The browser's own top layer is
 * used: the panel cuts off whatever would grow out of it.
 */
function useBig() {
  const box = useRef<HTMLDivElement>(null), [big, setBig] = useState(false);
  useLayoutEffect(() => {
    const node = box.current; if (!node || !big) return;
    node.setAttribute('popover', 'manual'); node.showPopover();
    const key = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setBig(false); } };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); if (node.matches(':popover-open')) node.hidePopover(); node.removeAttribute('popover'); };
  }, [big]);
  return { box, big, setBig };
}
/** While it is big, Tab stays in it: what lies behind cannot be seen. */
function keepIn(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'Tab') return;
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>('button, iframe')], at = all.findIndex(one => one === document.activeElement);
  if (event.shiftKey ? at > 0 : at < all.length - 1) return;
  event.preventDefault(); all[event.shiftKey ? all.length - 1 : 0]?.focus();
}

type Stands = { page: LivePage; high: number; size: Size; colour: Colour };
function Runs({ page, high, size, colour }: Stands) {
  const { box, big, setBig } = useBig(), [turn, setTurn] = useState(0), { frame, loaded } = usePageLook(size, colour);
  const asDialog = big ? { role: 'dialog', 'aria-modal': true, 'aria-label': page.title, onKeyDown: keepIn } : {};
  return (
    <div className="b-page-place" style={{ height: high }}>
      <div ref={box} className={`b-page${big ? ' big' : ''}`} {...asDialog}>
        <div className="b-page-bar">{big ? <b>{page.title}</b> : null}
          <button type="button" className="b-open" data-page-reload onClick={() => setTurn(count => count + 1)}>{t('Reload')}</button>
          <button type="button" className="b-open" data-page-big onClick={() => setBig(!big)}>{big ? t('Close') : t('Make it bigger')}</button>
        </div>
        <iframe key={turn} ref={frame} onLoad={loaded} sandbox={BOX} allow="autoplay; fullscreen" referrerPolicy="no-referrer" title={page.title}
          src={`/api/pages/${page.id}/frame?v=${encodeURIComponent(page.address)}`} />
      </div>
    </div>
  );
}

function Shown({ page, name, ...rest }: Stands & { name: string }) {
  const { data, isPlaceholderData: before } = useQuery({
    queryKey: ['live-page', page.id, page.address, page.answer], queryFn: () => api<{ state: State; address?: string }>(`/pages/${page.id}/state`, { timeout: 10_000 }),
    staleTime: 0, refetchInterval: EVERY, refetchIntervalInBackground: false,
    // The page can be here before the yes for it is: loaded a second time it would start over and lose a press.
    placeholderData: keepPreviousData,
  });
  const lostItsYes = before && page.answer !== 'yes' && data?.state === 'on';
  // The desk can already have a newer address than this page: its question must not stand here under the old one.
  if (!data || lostItsYes || (data.address && data.address !== page.address)) return <p className="b-none b-late">{t('Loading…')}</p>;
  if (data.state === 'on') return <Runs key={page.address} page={page} {...rest} />;
  if (data.state === 'ask' || data.state === 'no') return <Ask key={`${page.address} ${data.state}`} page={page} name={name} no={data.state === 'no'} />;
  return <p className="b-none" role="status" data-page-why={data.state}>{WHY[data.state]()}</p>;
}
export function LivePageFrame({ page, name, size, colour }: { page: LivePage | null; name: string; size: Size; colour: Colour }) {
  const box = useRef<HTMLDivElement>(null), near = useNear(box), high = useHigh(box, size);
  // The place keeps its height while the page rests out of sight, so the board does not jump.
  if (!page) return <p className="b-none">{WHY.away()}</p>;
  const rests = near || page.answer !== 'yes' ? undefined : { minHeight: high };
  return <div ref={box} className="b-live" style={rests}>{near ? <Shown page={page} name={name} high={high} size={size} colour={colour} /> : null}</div>;
}
