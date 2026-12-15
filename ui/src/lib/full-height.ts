// An installed iPhone app (home screen, black-translucent status bar) sizes 100dvh as the screen minus the top inset, which leaves a black band under the bars.
type Win = Pick<Window, 'innerHeight' | 'screen' | 'matchMedia' | 'navigator' | 'document'>;

export function fullHeight(win: Win = window): number {
  const root = win.document.documentElement, nav = win.navigator as Navigator & { standalone?: boolean };
  const standalone = win.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
  const portrait = win.matchMedia('(orientation: portrait)').matches;
  const tall = portrait ? Math.max(win.screen.width, win.screen.height) : Math.min(win.screen.width, win.screen.height);
  const height = standalone && /iPhone|iPod/.test(nav.userAgent) && tall > win.innerHeight ? tall : 0;
  root.classList.toggle('app-h', Boolean(height));
  if (height) root.style.setProperty('--app-h', `${height}px`); else root.style.removeProperty('--app-h');
  return height;
}

export function wireFullHeight() {
  const fit = () => fullHeight();
  fit();
  for (const kind of ['resize', 'orientationchange', 'pageshow']) addEventListener(kind, fit);
  matchMedia('(display-mode: standalone)').addEventListener?.('change', fit);
}
