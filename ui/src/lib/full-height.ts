// iOS 26+ home-screen apps installed with the black-translucent status bar (WebKit 301108/301994): the web view stops a top
// inset above the screen bottom and iOS draws its own strip there. Such an old install drops the bottom inset until it is added
// to the home screen again with the "default" status bar, which has no strip.
type Win = Pick<Window, 'innerHeight' | 'screen' | 'matchMedia' | 'navigator' | 'document' | 'getComputedStyle'>;

export function shortView(win: Win = window): number {
  const nav = win.navigator as Navigator & { standalone?: boolean };
  const standalone = win.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
  const portrait = win.matchMedia('(orientation: portrait)').matches;
  const tall = portrait ? Math.max(win.screen.width, win.screen.height) : Math.min(win.screen.width, win.screen.height);
  const missing = standalone && /iPhone|iPod/.test(nav.userAgent) ? tall - win.innerHeight : 0;
  const top = parseFloat(win.getComputedStyle(win.document.documentElement).getPropertyValue('--sat')) || 0;
  const short = top > 20 && missing > 20 && missing < 140;
  win.document.documentElement.classList.toggle('ios-short', short);
  return short ? missing : 0;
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
  const fit = () => shortView();
  fit();
  for (const kind of ['resize', 'orientationchange', 'pageshow']) addEventListener(kind, fit);
  matchMedia('(display-mode: standalone)').addEventListener?.('change', fit);
  const gap = () => { keyboardGap(); };
  for (const kind of ['focusin', 'focusout']) document.addEventListener(kind, () => setTimeout(gap, 0));
  visualViewport?.addEventListener('resize', gap);
}
