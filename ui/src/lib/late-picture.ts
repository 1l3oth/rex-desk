const FIRST = 5_000, MOST = 60_000;
/**
 * Looks again for a picture that is still on its way to this computer: soon at first, then once a minute, and only while the page is seen.
 * Tells the address it was found at. wanted: does it still have a place? Gives the way to stop.
 */
export function whenHere(url: string, found: (url: string) => void, wanted = () => true) {
  let timer = 0, wait = FIRST, tries = 0, over = false;
  const later = () => { timer = window.setTimeout(look, wait); wait = Math.min(wait * 2, MOST); };
  function look() {
    if (over || !wanted()) return;
    if (document.hidden) { timer = window.setTimeout(look, FIRST); return; }
    // A new address each time: the browser remembers that the last one had no picture.
    tries += 1; const address = `${url}${url.includes('?') ? '&' : '?'}look=${tries}`, picture = new Image();
    picture.onload = () => { if (!over) found(address); }; picture.onerror = () => { if (!over) later(); }; picture.src = address;
  }
  later();
  return () => { over = true; clearTimeout(timer); };
}
