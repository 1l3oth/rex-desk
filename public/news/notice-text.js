// The one way a notice becomes HTML: for the app, for the preview, and for the check before it is sent. Text in, safe HTML out.
// Everything is escaped first, so nothing in a notice can become a tag, a script or a picture. It knows headings, bold, italic,
// lists, and links to our own site. Everything else stays words.
export const OUR_LINK = /^https:\/\/rexdesk\.app(?:\/[^\s<>"'`\\]*)?$/;
const PICTURE = /!\[([^\]\n]*)\]\([^)\n]*\)/g, LINK = /\[([^\][\n]+)\]\(([^()\s]+)\)/g;
const MARKS = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeText = value => String(value ?? '').replace(/[&<>"']/g, mark => MARKS[mark]);
const styled = text => escapeText(text)
  .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\*)/g, '$1<em>$2</em>');
// Pictures become their words, links to anywhere else become their words.
function inline(text) {
  let html = '', from = 0;
  const plain = String(text).replace(PICTURE, '$1');
  for (const found of plain.matchAll(LINK)) {
    html += styled(plain.slice(from, found.index)); from = found.index + found[0].length;
    html += OUR_LINK.test(found[2]) ? `<a href="${escapeText(found[2])}" target="_blank" rel="noopener noreferrer">${styled(found[1])}</a>` : styled(found[1]);
  }
  return html + styled(plain.slice(from));
}
export function drawNotice(source) {
  const out = []; let list = null, words = [];
  const endWords = () => { if (words.length) out.push(`<p>${words.map(inline).join('<br>')}</p>`); words = []; };
  const endList = () => { if (list) out.push(`<${list.tag}>${list.items.map(each => `<li>${inline(each)}</li>`).join('')}</${list.tag}>`); list = null; };
  for (const line of String(source ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const head = /^(#{1,3})\s+(.*)$/.exec(line), item = /^\s*([-*]|\d+[.)])\s+(.*)$/.exec(line);
    if (head) { endWords(); endList(); out.push(`<h4 class="md-h">${inline(head[2])}</h4>`); }
    else if (item) { endWords(); const tag = /\d/.test(item[1]) ? 'ol' : 'ul'; if (list && list.tag !== tag) endList(); (list ||= { tag, items: [] }).items.push(item[2]); }
    else if (!line.trim()) { endWords(); endList(); }
    else { endList(); words.push(line.trim()); }
  }
  endWords(); endList(); return out.join('');
}
// The first line of words after the headings, for the banner and the rows. Plain text: escape it before it goes into a page.
const BACK = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
export const firstLine = source => drawNotice(source).replace(/<h4[^>]*>.*?<\/h4>/g, '').split(/<br>|<\/(?:p|li)>/)
  .map(each => each.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => BACK[name]).trim()).find(Boolean) || '';
// Title and text always come together from one language: the person's own, or English when that one is missing.
export const wordsOf = (notice, lang) => notice.words?.[lang] || notice.words?.en || { title: '', text: '' };
// The text as it is sent: pictures and links to anywhere else are gone from the source too. Each turn makes it shorter, so it ends.
export function cleanNotice(source) {
  let text = String(source ?? '').replace(/\r\n?/g, '\n'), before;
  do { before = text; text = text.replace(PICTURE, '$1').replace(LINK, (all, words, link) => (OUR_LINK.test(link) ? all : words)); } while (text !== before);
  return text.replace(/\]\((?!https:\/\/rexdesk\.app[/)])/g, '] (');
}
// For the writer: which links will only be words, and whether there is a picture.
export const wrongIn = source => ({
  links: [...String(source ?? '').replace(PICTURE, '$1').matchAll(LINK)].map(found => found[2]).filter(link => !OUR_LINK.test(link)),
  picture: String(source ?? '').search(PICTURE) >= 0,
});
