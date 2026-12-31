// A page shown in a chat is a live one, in a frame of its own. Once loaded it stayed loaded and went on working wherever the person was
// in the chat: a hundred of them took 800 MB. One that is more than two screens away is emptied, and loads again before it is seen.
const NEAR = '1800px 0px';
const emptied = new WeakSet<HTMLIFrameElement>(), watchers = new WeakMap<Element, IntersectionObserver>();

// By replace: the Back button must not go through every page that came and went.
const show = (frame: HTMLIFrameElement, address: string) => frame.contentWindow?.location.replace(address);

function look(entries: IntersectionObserverEntry[]) {
  for (const { target, isIntersecting: near } of entries) {
    const frame = target as HTMLIFrameElement;
    if (near && emptied.has(frame)) { emptied.delete(frame); show(frame, frame.src); }
    // The one the person works in stays as it is.
    else if (!near && !emptied.has(frame) && document.activeElement !== frame) { emptied.add(frame); show(frame, 'about:blank'); }
  }
}

function watch(event: Event) {
  const frame = event.target;
  if (!(frame instanceof HTMLIFrameElement) || !frame.matches('.md-page-frame')) return;
  const feed = frame.closest('.feed'); if (!feed) return;
  const watcher = watchers.get(feed) || new IntersectionObserver(look, { root: feed, rootMargin: NEAR });
  watchers.set(feed, watcher); watcher.observe(frame);
}

/** Once per window. A frame says only itself that it has loaded, so this listens on the way down. */
export const restPageCards = () => document.addEventListener('load', watch, true);
