// The small pieces at the top of a chat are glass: a picture that slides under them shines through. Such a blur is worked out again for
// every drawn frame while anything in the window moves, a third of its whole work, and over plain text nobody can tell it from a solid
// piece. So on a computer they are glass only while a picture lies behind them. styles/glass.css reads that from the class see-through.
const PICTURE = 'img, video, iframe';
// Faces and small icons are too little to shine through.
const SMALL = 48;
// As far down as the pieces reach and a bit more, so the glass is there before the picture is.
const TOP = 180;
// These stand beside the pieces or above them, never behind: both sides of the window, the pieces themselves, the island, our banners, and what
// opens out of the right side.
const NEVER_BEHIND = '.rail, #side, .float-top, .chat-head, .island-dock, .bn, .b-pop';

export function wireGlass() {
  const behind = new Set<Element>();
  const tell = () => document.documentElement.classList.toggle('see-through', behind.size > 0);
  let eye: IntersectionObserver;
  const watch = (element: Element) => { if (!element.closest(NEVER_BEHIND)) eye.observe(element); };
  const look = () => {
    eye?.disconnect(); behind.clear();
    eye = new IntersectionObserver(seen => {
      for (const { target, isIntersecting, boundingClientRect: { width, height } } of seen) if (isIntersecting && Math.min(width, height) >= SMALL) behind.add(target); else behind.delete(target);
      tell();
    }, { rootMargin: `0px 0px ${Math.min(0, TOP - innerHeight)}px` });
    document.querySelectorAll(PICTURE).forEach(watch); tell();
  };
  look();
  addEventListener('resize', look);
  new MutationObserver(changes => {
    for (const { addedNodes } of changes) for (const node of addedNodes) if (node instanceof Element) { if (node.matches(PICTURE)) watch(node); node.querySelectorAll(PICTURE).forEach(watch); }
  }).observe(document.body, { childList: true, subtree: true });
  // A picture has no size before it is loaded, and growing is no news to an observer: it is looked at once more.
  document.addEventListener('load', ({ target }) => { if (target instanceof Element && target.matches(PICTURE)) { eye.unobserve(target); watch(target); } }, true);
}
