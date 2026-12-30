import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

// What Rex Desk itself says to the person: banners that pop up, and small notes. It comes with the answer about the features
// (src/feature-flags.js) and stays in a file, so it is there offline too. No agent ever reads it: it is in no desk snapshot, no
// prompt and no tool, only in /api/news (src/news-routes.js).
// What the person did with one is a shared record. Each fact ("read", "closed") is a record of its own that is made once and never
// changed, so two computers that differ never have to be merged: a yes of either stays a yes.
const MOST = 8, KIND = 'news', OFFERS = 'offers', HTML_MOST = 60_000;
const KINDS = ['update', 'news', 'guide', 'offer'], LANGS = ['en', 'km', 'ko'], SIZES = ['s', 'm', 'l'], PLACES = ['middle', 'corner'];
const NAME = /^[A-Za-z0-9][\w-]{0,39}$/;
const oneOf = (list, value, first) => (list.includes(value) ? value : first);
const count = value => (Number.isSafeInteger(value) && value > 0 ? value : 0);
const day = value => { const at = Date.parse(value ?? ''); return Number.isFinite(at) ? new Date(at).toISOString() : null; };
const text = (value, most) => (typeof value === 'string' ? value.slice(0, most) : '');
const byLanguage = (given, read) => Object.fromEntries(LANGS.map(lang => [lang, read(given?.[lang])]).filter(([, value]) => value));

function bannerOf(given) {
  const html = byLanguage(given?.html, page => (typeof page === 'string' && page.trim() && page.length <= HTML_MOST ? page : ''));
  return html.en ? { html, size: oneOf(SIZES, given.size, 'm'), place: oneOf(PLACES, given.place, 'middle') } : null;
}
// One notice as it is kept: only what we know, in the shape we expect. null: nothing to show.
function noticeOf(given) {
  const words = byLanguage(given?.words, each => (text(each?.title, 200).trim() ? { title: text(each.title, 200), text: text(each.text, 8000) } : null));
  if (!NAME.test(given?.id || '') || !words.en) return null;
  const banner = bannerOf(given.banner);
  return {
    id: given.id, rev: count(given.rev), kind: oneOf(KINDS, given.kind, 'news'), sent: day(given.sent) || new Date().toISOString(), from: day(given.from), until: day(given.until),
    again: count(given.again), words, ...(banner ? { banner } : {}), ...(given.trying === true ? { trying: true } : {}),
  };
}
// Title, text and banner always come in one language: the person's own, or English when any of them is missing in it.
const languageOf = ({ words, banner }, lang) => (words[lang] && (!banner || banner.html[lang]) ? lang : 'en');
// Whose notices they are, without keeping the key itself in the file.
const markOf = token => createHash('sha256').update(token || '').digest('hex').slice(0, 16);

export class News {
  /** store: the desk that is open, or nothing. tokenOf: the account that is signed in, '' for nobody. */
  constructor({ file, storeOf = () => null, tokenOf = () => '' }) {
    Object.assign(this, { file, storeOf, tokenOf });
    this.kept = { who: '', soon: false, list: [] }; this.listeners = new Set();
    try {
      const read = JSON.parse(readFileSync(file, 'utf8'));
      if (Array.isArray(read?.list)) this.kept = { who: String(read.who || ''), soon: read.soon === true, list: read.list.map(noticeOf).filter(Boolean) };
    } catch { /* first start, or a broken file: they come with the next answer */ }
  }
  onChange(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  #of(token) { return this.kept.who === markOf(token) ? this.kept.list : []; }
  /** Those the app has for this account, as the question names them. */
  held(token) { return this.#of(token).slice(0, MOST).map(item => `${item.id}.${item.rev}`).join(','); }
  get soon() { return this.kept.soon && this.kept.who === markOf(this.tokenOf()); }

  /** The part of an answer that is about notices. Without it nothing changes; what is not named as out any more goes. */
  heard(token, given) {
    if (!Array.isArray(given?.out)) return;
    const had = new Map(this.#of(token).map(item => [item.id, item]));
    const came = new Map((Array.isArray(given.new) ? given.new : []).map(noticeOf).filter(Boolean).map(item => [item.id, item]));
    const list = [...new Set(given.out)].slice(0, MOST).map(id => came.get(id) || had.get(id)).filter(Boolean);
    const kept = { who: markOf(token), soon: given.soon === true, list };
    if (JSON.stringify(kept) === JSON.stringify(this.kept)) return;
    this.kept = kept;
    for (const listener of this.listeners) listener();
    try { writeFileSync(`${this.file}.tmp`, JSON.stringify(kept), { mode: 0o600 }); renameSync(`${this.file}.tmp`, this.file); }
    catch (error) { console.error(`The notices of Rex Desk could not be kept: ${error.code || error.message}`); }
  }

  get offers() { return this.storeOf()?.get(KIND, OFFERS)?.off !== true; }
  setOffers(on) { this.storeOf()?.put(KIND, OFFERS, { id: OFFERS, off: !on }); return { offers: this.offers }; }
  #here() { const { offers } = this; return this.#of(this.tokenOf()).filter(item => offers || item.trying || item.kind !== 'offer'); }
  #marks() {
    const marks = new Map();
    for (const { notice, closed, read } of this.storeOf()?.list(KIND) || []) {
      if (!notice) continue;
      const mark = marks.get(notice) || { read: false, closedAt: null };
      marks.set(notice, { read: mark.read || read === true, closedAt: Number.isSafeInteger(closed) ? Math.max(closed, mark.closedAt ?? 0) : mark.closedAt });
    }
    return marks;
  }
  /** For the page, newest first. closedAt: the number `again` had when it was closed, null for not closed. */
  list(lang) {
    const marks = this.#marks();
    return this.#here().map(({ words, banner, ...item }) => {
      const spoken = languageOf({ words, banner }, lang);
      return { ...item, ...words[spoken], lang: spoken, banner: banner ? { size: banner.size, place: banner.place } : null, read: false, closedAt: null, ...marks.get(item.id) };
    }).sort((left, right) => right.sent.localeCompare(left.sent));
  }
  /** The HTML of a banner and its language, or null. */
  banner(id, lang) {
    const item = this.#here().find(each => each.id === id); if (!item?.banner) return null;
    const spoken = languageOf(item, lang); return { html: item.banner.html[spoken], lang: spoken };
  }
  /** What the person did: { read: true }, { closed: the `again` of the one they saw }. */
  mark(id, { read, closed } = {}) {
    const store = this.storeOf(), item = this.#here().find(each => each.id === id);
    if (!store || !item) return { marked: false };
    const put = (name, fact) => { if (!store.get(KIND, name)) store.put(KIND, name, { id: name, notice: id, ...fact }); };
    if (read === true) put(`${id}.read`, { read: true });
    if (Number.isSafeInteger(closed)) { const at = Math.max(0, Math.min(closed, item.again)); put(`${id}.closed.${at}`, { closed: at }); }
    return { marked: true };
  }
  /** Only those the person can see: one that is planned came early, and still has to show its line and its dot. */
  readAll(now = Date.now()) {
    for (const { id, from } of this.#here()) if (!from || Date.parse(from) <= now) this.mark(id, { read: true });
    return { marked: true };
  }
  /** Another text whenever the page has something new to ask for, '' while there is nothing at all. */
  stamp() {
    const list = this.list('en');
    return list.length || this.soon ? createHash('sha256').update(JSON.stringify([list, this.soon])).digest('hex').slice(0, 12) : '';
  }
}
