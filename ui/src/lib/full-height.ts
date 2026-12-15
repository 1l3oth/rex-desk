// An installed iPhone app (home screen, black-translucent status bar) can size 100dvh as the screen minus the top inset even
// when innerHeight is the full screen, which leaves a black band under the bars: it always takes the screen height.
type Win = Pick<Window, 'innerHeight' | 'screen' | 'matchMedia' | 'navigator' | 'document'>;

export function fullHeight(win: Win = window): number {
  const root = win.document.documentElement, nav = win.navigator as Navigator & { standalone?: boolean };
  const standalone = win.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
  const portrait = win.matchMedia('(orientation: portrait)').matches;
  const tall = portrait ? Math.max(win.screen.width, win.screen.height) : Math.min(win.screen.width, win.screen.height);
  const height = standalone && /iPhone|iPod/.test(nav.userAgent) ? Math.max(tall, win.innerHeight) : 0;
  root.classList.toggle('app-h', Boolean(height));
  if (height) root.style.setProperty('--app-h', `${height}px`); else root.style.removeProperty('--app-h');
  return height;
}

type KeyWin = Pick<Window, 'matchMedia' | 'document' | 'innerHeight'> & { visualViewport?: Pick<VisualViewport, 'height'> | null };
const TYPED = /^(?:text|search|email|url|tel|password|number)$/;
const typing = (el: Element | null) => Boolean(el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && TYPED.test((el as HTMLInputElement).type || 'text')) || (el as HTMLElement).isContentEditable));

// The on-screen keyboard covers the home bar, so the message box and tab bar keep only a small gap while it is up;
// with a hardware keyboard (the visual viewport keeps its height) the safe-area gap stays.
export function keyboardGap(win: KeyWin = window): boolean {
  const view = win.visualViewport, touch = win.matchMedia('(pointer: coarse)').matches;
  const shrunk = !view || view.height < win.innerHeight - 120 || view.height < win.document.documentElement.clientHeight - 120;
  const open = touch && typing(win.document.activeElement) && shrunk;
  win.document.documentElement.classList.toggle('kb-open', open);
  return open;
}

export function wireFullHeight() {
  const fit = () => fullHeight();
  fit();
  for (const kind of ['resize', 'orientationchange', 'pageshow']) addEventListener(kind, fit);
  matchMedia('(display-mode: standalone)').addEventListener?.('change', fit);
  const gap = () => { keyboardGap(); };
  for (const kind of ['focusin', 'focusout']) document.addEventListener(kind, () => setTimeout(gap, 0));
  visualViewport?.addEventListener('resize', gap);
}
