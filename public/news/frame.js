// The only script that runs in the frame of a banner (src/news-page.js lets nothing else through). The banner itself is a picture made
// of text, colours, pictures and links: this tells Rex Desk how high it is, what was pressed, and takes the colours of the look.
(() => {
  const root = document.documentElement, WAIT = 6000, DONE = 1600, busy = new WeakSet();
  const say = (kind, more = {}) => parent.postMessage({ rex: 1, kind, ...more }, '*');
  let word = 'Copied', dressed;
  const look = new Promise(resolve => { dressed = resolve; });

  // A picture that does not come leaves no broken sign behind.
  const settled = picture => new Promise(resolve => {
    const gone = () => { picture.style.setProperty('display', 'none', 'important'); resolve(); };
    if (picture.complete) { if (picture.naturalWidth) resolve(); else gone(); return; }
    picture.addEventListener('load', resolve); picture.addEventListener('error', gone);
  });
  const shows = () => Boolean(document.body.innerText.trim()) || [...document.images].some(picture => picture.naturalWidth && picture.getClientRects().length);
  const height = () => Math.ceil(document.body.getBoundingClientRect().height);

  // The code is copied out of a field, as a person would do it. Handing it over in a copy event leaves the clipboard empty in WebKit.
  function copy(code) {
    const field = document.createElement('textarea'), had = document.activeElement;
    field.value = code; field.readOnly = true; field.style.cssText = 'position:fixed;top:0;left:-9999px;font-size:16px;-webkit-user-select:text;user-select:text';
    document.body.append(field); field.focus({ preventScroll: true }); field.setSelectionRange(0, code.length);
    const done = document.execCommand('copy');
    field.remove(); had?.focus({ preventScroll: true });
    return done;
  }
  function said(button) {
    if (busy.has(button)) return;
    const was = [...button.childNodes]; busy.add(button);
    button.style.minWidth = `${button.getBoundingClientRect().width}px`; button.replaceChildren(word);
    setTimeout(() => { button.replaceChildren(...was); busy.delete(button); }, DONE);
  }
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href]'), button = event.target.closest('button');
    if (link) { event.preventDefault(); say('open', { url: link.href }); return; }
    const { copy: code, code: use } = button?.dataset || {};
    if (code && copy(code)) { said(button); say('copied'); } else if (code) say('copy', { code });
    if (use) say('use', { code: use });
  });

  addEventListener('message', ({ source, data }) => {
    if (source !== parent || data?.rex !== 1 || !data.look) return;
    for (const [name, value] of Object.entries(data.look)) root.style.setProperty(`--${name}`, value);
    root.style.colorScheme = data.dark ? 'dark' : 'light'; root.toggleAttribute('data-still', data.still === true); word = data.copied || word;
    dressed();
  });
  async function start() {
    say('here');
    const pictures = Promise.all([...document.images].map(settled)), enough = new Promise(resolve => { setTimeout(resolve, WAIT); });
    await Promise.all([look, Promise.race([pictures, enough])]);
    say('ready', { shows: shows(), height: height() });
    new ResizeObserver(() => say('height', { height: height() })).observe(document.body);
  }
  addEventListener('DOMContentLoaded', () => { void start(); });
})();
