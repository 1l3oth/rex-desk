import { useEffect, useRef, useState } from 'react';
import { chatKey, detachedHere, homePath, isDetached, mainRunOf } from '../../lib/detach';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { headingBy } from '../../features/share/data';
import { ShareButton } from '../../features/share/window';
import { FileWindow, downloadUrl, fileWindowOrder, openFile, openImage, openPage, placeWindow, useFileWindow, useFiles, type Place } from '../files/window';

export { openFile, openImage, openPage, useFiles };
export type { FileInfo, FileKind, OpenOptions, Pic, Place } from '../files/window';

const Icon = ({ name }: { name: 'close' | 'prev' | 'next' | 'zoom' | 'fit' | 'file' | 'save' }) => {
  const paths = {
    close: <path d="M6 6l12 12M18 6 6 18" />, prev: <path d="M15 5l-7 7 7 7" />, next: <path d="M9 5l7 7-7 7" />,
    zoom: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.5-4.5M11 8v6M8 11h6" /></>, fit: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.5-4.5M8 11h6" /></>,
    file: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></>, save: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
  }[name];
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>;
};

// The picture lightbox: zoom with the wheel, a double tap or a pinch; drag a zoomed picture; arrows step through the chat's pictures.
const MAX_ZOOM = 8;
function ImageViewer() {
  const open = useFiles(state => state.image);
  const dialog = useRef<HTMLDialogElement>(null), img = useRef<HTMLImageElement>(null), stage = useRef<HTMLDivElement>(null);
  const view = useRef({ k: 1, x: 0, y: 0 }), pointers = useRef(new Map<number, { x: number; y: number }>()), pinch = useRef<null | { d: number; k: number; mx: number; my: number; x: number; y: number }>(null), moved = useRef(false);
  const [index, setIndex] = useState(0), [zoomed, setZoomed] = useState(false);

  useEffect(() => { setIndex(open?.index ?? 0); }, [open]);
  useEffect(() => { const box = dialog.current; if (!box) return; if (open && !box.open) box.showModal(); if (!open && box.open) box.close(); }, [open]);
  const apply = (smooth = true) => {
    const node = img.current; if (!node) return;
    const { k, x, y } = view.current; node.style.transition = smooth ? '' : 'none'; node.style.transform = `translate(${x}px, ${y}px) scale(${k})`; setZoomed(k > 1.01);
  };
  const reset = () => { view.current = { k: 1, x: 0, y: 0 }; apply(); };
  useEffect(() => { reset(); }, [index, open]);

  if (!open) return <dialog ref={dialog} id="img-viewer" className="iv" aria-label={t('Picture')} />;
  const list = open.list, item = list[index] || list[0], many = list.length > 1;
  const name = item.alt || decodeURIComponent(item.src.split('?')[0].split('/').pop() || '').replace(/^\d{10,}-/, '');
  const actual = () => { const node = img.current; const k = node?.naturalWidth && node.clientWidth ? node.naturalWidth / node.clientWidth : 0; return k > 1.01 ? k : 2; };
  const zoomAt = (k: number, px = 0, py = 0) => {
    const v = view.current, next = Math.min(Math.max(MAX_ZOOM, actual()), Math.max(1, k));
    view.current = next === 1 ? { k: 1, x: 0, y: 0 } : { k: next, x: px - (px - v.x) * next / v.k, y: py - (py - v.y) * next / v.k }; apply();
  };
  const centre = (event: { clientX: number; clientY: number }): [number, number] => { const box = stage.current?.getBoundingClientRect(); return box ? [event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2] : [0, 0]; };
  const step = (by: number) => { if (many) setIndex((index + by + list.length) % list.length); };
  const close = () => useFiles.setState({ image: null });
  const toWindow = () => { close(); void openFile(item.src, { view: 'preview' }); };

  return (
    <dialog ref={dialog} data-feature="viewer" id="img-viewer" className="iv" aria-label={t('Picture')} onClose={close} onCancel={close}
      onClick={event => { if (event.target === dialog.current) close(); }}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1); } else if (event.key === 'ArrowRight') { event.preventDefault(); step(1); }
        else if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomAt(view.current.k * 1.25); } else if (event.key === '-' || event.key === '_') { event.preventDefault(); zoomAt(view.current.k / 1.25); }
        else if (event.key === '0') { event.preventDefault(); zoomAt(1); }
      }}>
      <div className="iv-head">
        <strong title={name}>{name}</strong>{many ? <span className="iv-count">{index + 1} / {list.length}</span> : null}<span className="iv-sp" />
        <button type="button" className="iv-btn" onClick={() => zoomAt(zoomed ? 1 : actual())} title={zoomed ? t('Fit to the window') : t('Actual size')} aria-label={zoomed ? t('Fit to the window') : t('Actual size')}><Icon name={zoomed ? 'fit' : 'zoom'} /></button>
        <button type="button" className="iv-btn" onClick={toWindow} title={t('Open in the file window')} aria-label={t('Open in the file window')}><Icon name="file" /></button>
        <a className="iv-btn" href={item.src} download title={t('Save')} aria-label={t('Save')}><Icon name="save" /></a>
        <button type="button" className="iv-btn" onClick={close} title={t('Close (Esc)')} aria-label={t('Close')}><Icon name="close" /></button>
      </div>
      <div ref={stage} className="iv-stage"
        onClick={event => { if (moved.current) { moved.current = false; return; } if (event.target === event.currentTarget) close(); }}
        onDoubleClick={event => { const [px, py] = centre(event); zoomAt(view.current.k > 1.01 ? 1 : actual(), px, py); }}
        onWheel={event => { const [px, py] = centre(event); zoomAt(view.current.k * Math.exp(-event.deltaY * 0.0018), px, py); }}
        onPointerDown={event => {
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY }); moved.current = false;
          if (pointers.current.size === 2) { const [a, b] = [...pointers.current.values()]; pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), k: view.current.k, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, x: view.current.x, y: view.current.y }; }
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={event => {
          const last = pointers.current.get(event.pointerId); if (!last) return;
          const dx = event.clientX - last.x, dy = event.clientY - last.y; pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          if (Math.abs(dx) + Math.abs(dy) > 1) moved.current = true;
          if (pointers.current.size >= 2 && pinch.current) {
            const [a, b] = [...pointers.current.values()], p = pinch.current, d = Math.hypot(a.x - b.x, a.y - b.y) || 1, box = stage.current!.getBoundingClientRect();
            const mx = (a.x + b.x) / 2 - box.left - box.width / 2, my = (a.y + b.y) / 2 - box.top - box.height / 2, k = Math.min(MAX_ZOOM, Math.max(1, p.k * d / p.d));
            const ox = p.mx - box.left - box.width / 2, oy = p.my - box.top - box.height / 2;
            view.current = k === 1 ? { k: 1, x: 0, y: 0 } : { k, x: mx - (ox - p.x) * k / p.k, y: my - (oy - p.y) * k / p.k }; apply(false);
          } else if (view.current.k > 1) { view.current = { ...view.current, x: view.current.x + dx, y: view.current.y + dy }; apply(false); }
        }}
        onPointerUp={event => { pointers.current.delete(event.pointerId); if (pointers.current.size < 2) pinch.current = null; }}
        onPointerCancel={event => { pointers.current.delete(event.pointerId); if (pointers.current.size < 2) pinch.current = null; }}>
        <img key={item.src} ref={img} className={zoomed ? 'zoomed' : ''} src={item.src} alt={name} draggable={false} />
      </div>
      {many ? <><button type="button" className="iv-nav prev" onClick={() => step(-1)} aria-label={t('Previous picture')}><Icon name="prev" /></button><button type="button" className="iv-nav next" onClick={() => step(1)} aria-label={t('Next picture')}><Icon name="next" /></button></> : null}
    </dialog>
  );
}

function PageView() {
  const page = useFiles(state => state.page), close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!page) return;
    close.current?.focus();
    // Escape closes it wherever the focus is in Rex Desk (keys typed inside the page itself stay with the page).
    // A small window that is open above the page (Share) closes first.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('.shp-float')) return;
      event.preventDefault(); event.stopPropagation(); useFiles.setState({ page: null });
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [page]);
  if (!page) return null;
  const done = () => useFiles.setState({ page: null });
  return (
    <div className="page-view pv" role="dialog" aria-modal="true" aria-label={page.title}>
      <div className="pv-bar">
        <b>{page.title}</b><span className="spacer" />
        <ShareButton src={page.src} title={page.title} />
        <a className="btn small" href={downloadUrl(page.src)} download>{t('Download')}</a>
        <a className="btn small pv-new" href={page.src} target="_blank" rel="noopener noreferrer">{t('Open in a new window')}</a>
        <button ref={close} type="button" className="btn small" onClick={done}>{t('Close')}</button>
      </div>
      <iframe className="pv-frame" sandbox="allow-scripts" src={page.src} title={page.title} />
    </div>
  );
}

// Mount once on the chat page: the file window, the picture lightbox and the page view, plus the agent's own orders (show a file, move or hide the window).
export function Viewer() {
  const { data } = useSnapshot();
  const snap = data as (typeof data & { shownFile?: { id?: string; path?: string; line?: number; endLine?: number; place?: Place; chat?: string }; fileWindow?: { id?: string; chat?: string; action?: string; place?: Place; file?: string } }) | undefined;
  const lastShown = useRef<string | null>(null), lastOrder = useRef<string | null>(null);
  useFileWindow();
  // An agent's file belongs to one window: the chat's own window when it has one, else the main window.
  const ours = (chat = '') => (detachedHere ? chatKey(homePath, mainRunOf(data)) === chat : !isDetached(chat));
  // A shared page button anywhere (a chat reply, the island) opens the page here, full screen; a shared file opens in the file window.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      // A shared file (an .md explainer, a log) opens in the file window: a new browser window does nothing in the desktop app.
      // Only a link in a chat reply, and only when nothing else (the task page's evidence list) took the click first.
      if (event.defaultPrevented) return;
      const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('.md > .md-in a[href^="/artifacts/"]:not(.md-media-link):not([download])');
      if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey) { event.preventDefault(); void openFile(link.getAttribute('href') || '', { view: 'preview' }); return; }
      const button = (event.target as Element | null)?.closest?.<HTMLElement>('[data-page-open]'); if (!button) return;
      event.preventDefault();
      // The bar shows the page's own title from the message ("Explanation: Weekly report"), not the button's words.
      openPage(button.dataset.pageOpen || '', headingBy(button) || undefined);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);

  // The first look only notes what was shown before this page opened.
  useEffect(() => {
    const shown = snap?.shownFile;
    if (lastShown.current === null) { lastShown.current = shown?.id || ''; if (data) return; }
    if (!shown?.id || !shown.path || shown.id === lastShown.current) return;
    lastShown.current = shown.id;
    if (!ours(shown.chat)) return;
    void openFile(shown.path, { line: shown.line, endLine: shown.endLine || 0, front: false }).then(() => { if (shown.place) requestAnimationFrame(() => placeWindow(shown.place!)); });
  }, [snap?.shownFile, data]);
  useEffect(() => {
    const order = snap?.fileWindow;
    if (lastOrder.current === null) { lastOrder.current = order?.id || ''; if (data) return; }
    if (!order?.id || order.id === lastOrder.current) return;
    lastOrder.current = order.id;
    if (ours(order.chat)) fileWindowOrder(order);
  }, [snap?.fileWindow, data]);

  return <><FileWindow /><ImageViewer /><PageView /></>;
}
