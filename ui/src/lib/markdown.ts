import { esc } from '../../../public/html.js';
import { t } from '../../../public/i18n.js';
type Tasks = Record<string, string>;
type ListItem = { indent: number; ordered: boolean; html: string };
// Markdown for chat messages. The text is escaped first, so nothing in a message can become markup; only what is built here is.
const LINK = 'target="_blank" rel="noopener noreferrer"';
const CODE = '\u0000';

// A full URL shown in a chat (a bare link, or a link whose text is the URL itself) becomes a short label, so a column of GitHub
// pull-request links no longer wraps over many lines and no column collapses. The whole address stays in href and title (hover, copy).
function shortLink(url: string): string {
  let parsed: URL;
  try { parsed = new URL(url.replace(/&amp;/g, '&')); } catch { return url; }
  const host = parsed.hostname.replace(/^www\./, '');
  const seg = parsed.pathname.split('/').filter(Boolean);
  if (host === 'github.com') {
    if (seg[2] === 'pull' && seg[3]) return `PR #${seg[3]}`;
    if (seg[2] === 'issues' && seg[3]) return `#${seg[3]}`;
    if (seg[2] === 'commit' && seg[3]) return `${seg[0]}/${seg[1]}@${seg[3].slice(0, 7)}`;
    if (seg.length <= 2) return seg.join('/') || host;
  }
  if (!seg.length) return host;
  const last = seg[seg.length - 1];
  const tail = last.length > 22 ? `${last.slice(0, 21)}…` : last;
  return seg.length > 1 ? `${host}/…/${tail}` : `${host}/${tail}`;
}

// A chat link: custom text is kept as the author wrote it; a URL shown as itself becomes a short label. Either way the full address is on hover.
function linkHtml(url: string, label?: string): string {
  // url and label are already HTML-escaped by inline(); shortLink keeps them escaped, so no second escape here.
  const text = label && label !== url ? label : shortLink(url);
  return `<a href="${url}" ${LINK}${text === url ? '' : ` title="${url}"`}>${text}</a>`;
}
const FILE_PATH = /^(?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|\/)?(?:[\w@.()+-]+[\\/])*[\w@()+-][\w@.()+-]*\.[A-Za-z][A-Za-z0-9]{0,7}(?::\d+(?:-\d+|:\d+)?|#L\d+(?:-L?\d+)?)?$/;
const isFile = (code: string) => FILE_PATH.test(code) && !/^\d+(\.\d+)+$/.test(code) && !/^[\w-]+\.(com|org|net|io|dev|ai|app|kr)$/i.test(code);

function inline(text: string, mentions: string[] = [], tasks: Tasks = {}) {
  const codes: string[] = [];
  let html = esc(text).replace(/`([^`\n]+)`/g, (_, code) => { codes.push(code); return `${CODE}${codes.length - 1}${CODE}`; });
  html = html.replace(/!\[([^\]\n]*)\]\((\/(?:artifacts|api\/uploads)\/[^\s)"'<>]+)\)/g, (_, alt, src) => /\.(webm|mp4|mov)$/i.test(src.split('?')[0])
    ? `<video class="md-media" src="${src}" controls preload="metadata" aria-label="${alt}"></video>` : `<a class="md-media-link" href="${src}" ${LINK}><img class="md-media" src="${src}" alt="${alt}" loading="lazy"></a>`);
  // A shared page reads inline in the full view's sandbox (scripts, no Rex Desk access); spans only, since it sits inside a <p>.
  html = html.replace(/\[([^\]\n]+)\]\((\/artifacts\/[^\s)"'<>]+\.html?)\)/gi, (_, label, src) => `<span class="md-pagecard"><iframe class="md-page-frame" sandbox="allow-scripts" loading="lazy" src="${src}" title="${t`Preview of ${label.replace(/^Open\s+/i, '')}`}"></iframe><span class="md-page-bar"><button type="button" class="md-page" data-page-open="${src}" title="${esc(t('Open full screen'))}"><span class="md-page-icon" aria-hidden="true"></span>${label}</button><button type="button" class="md-share" data-page-share="${src}" aria-haspopup="dialog"><span class="is-not">${esc(t('Share'))}</span><span class="is">${esc(t('Shared'))}</span><i class="shp-dot"></i></button><a class="md-page-dl" href="${src}?download=1" download title="${esc(t('Download'))}" aria-label="${esc(t('Download'))}"></a></span></span>`);
  html = html.replace(/\[([^\]\n]+)\]\((\/(?:artifacts|api\/uploads)\/[^\s)"'<>]+)\)/g, `<a href="$2" ${LINK}>$1</a>`);
  html = html.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, (_, label, url) => linkHtml(url, label));
  html = html.replace(/(^|[\s(])(https?:\/\/[^\s<)]*[^\s<).,;:!?])/g, (_, before, url) => `${before}${linkHtml(url)}`);
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  html = html.replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\*)/g, '$1<em>$2</em>').replace(/(^|[^_\w])_([^_\s][^_\n]*?)_(?![_\w])/g, '$1<em>$2</em>');
  html = html.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  // Highlighted wherever the mention sits (in bold, after a bracket) and when a full stop or colon follows it.
  for (const name of mentions) html = html.replace(new RegExp(`(^|[^\\p{L}\\p{N}_@])@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`, 'giu'), `$1<span class="mention">@${esc(name)}</span>`);
  html = html.replace(/(^|[\s(])#(\d{2,})(?![\w])/g, (match, before, number) => (tasks[number] ? `${before}<span class="taskref" title="${esc(tasks[number])}">#${number} ${esc(tasks[number])}</span>` : match));
  return html.replace(new RegExp(`${CODE}(\\d+)${CODE}`, 'g'), (_, index) => { const code = codes[Number(index)]; return isFile(code) ? `<code class="md-file" data-file-open="${code}" role="button" tabindex="0" title="Open in the file window">${code}</code>` : `<code>${code}</code>`; });
}

const cells = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
const isDivider = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line) && line.includes('-');
const isRule = (line: string) => /^\s*([-*_])(\s*\1){2,}\s*$/.test(line);
const listMarker = (line: string) => /^(\s*)([-*+•]|\d+[.)])\s+(.*)$/.exec(line);
const blockStart = (line: string) => /^\s*\[\[worktree:[\w-]+\]\]\s*$/.test(line) || /^\s*```/.test(line) || /^#{1,6}\s/.test(line) || /^\s*>/.test(line) || isRule(line) || listMarker(line);

function renderList(items: ListItem[]) {
  let index = 0;
  const build = (indent: number): string => {
    const ordered = items[index].ordered; let html = '';
    while (index < items.length && items[index].indent >= indent) {
      if (items[index].indent > indent && html) { const nested = build(items[index].indent); html = html.replace(/<\/li>$/, `${nested}</li>`); continue; }
      html += `<li>${items[index].html}</li>`; index += 1;
    }
    return `<${ordered ? 'ol' : 'ul'}>${html}</${ordered ? 'ol' : 'ul'}>`;
  };
  return build(items[0].indent);
}

export function markdown(source: unknown, { mentions = [] as string[], tasks = {} as Tasks } = {}): string {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n'), out: string[] = [];
  const inl = (text: string) => inline(text, mentions, tasks);
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }
    // An HTML comment line ("<!-- notes:begin -->" in a memory page) is a marker for the file, not text to show.
    if (/^\s*<!--[\s\S]*?-->\s*$/.test(line)) { i += 1; continue; }
    const worktree = /^\s*\[\[worktree:([\w-]{6,64})\]\]\s*$/.exec(line);
    if (worktree) { out.push(`<div class="wt-embed" data-worktree="${worktree[1]}"></div>`); i += 1; continue; }
    if (/^\s*```/.test(line)) {
      const code: string[] = []; i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
      i += 1; out.push(`<pre class="md-code"><code>${esc(code.join('\n'))}</code></pre>`); continue;
    }
    if (line.includes('|') && i + 1 < lines.length && isDivider(lines[i + 1])) {
      const head = cells(line), align = cells(lines[i + 1]).map(cell => (cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : ''));
      const rows: string[][] = []; i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(cells(lines[i++]));
      const cell = (tag: string, text: string, column: number) => `<${tag}${align[column] ? ` class="a-${align[column]}"` : ''}>${inl(text)}</${tag}>`;
      out.push(`<div class="md-table"><table><thead><tr>${head.map((text, column) => cell('th', text, column)).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${head.map((_, column) => cell('td', row[column] ?? '', column)).join('')}</tr>`).join('')}</tbody></table></div>`); continue;
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) { const level = Math.min(6, heading[1].length + 2); out.push(`<h${level} class="md-h">${inl(heading[2])}</h${level}>`); i += 1; continue; }
    if (isRule(line)) { out.push('<hr>'); i += 1; continue; }
    if (/^\s*>/.test(line)) {
      const quote: string[] = []; while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${markdown(quote.join('\n'), { mentions, tasks })}</blockquote>`); continue;
    }
    if (listMarker(line)) {
      const items: ListItem[] = [];
      while (i < lines.length) {
        const match = listMarker(lines[i]);
        if (match) { items.push({ indent: match[1].replace(/\t/g, '  ').length, ordered: /\d/.test(match[2]), html: inl(match[3]) }); i += 1; }
        else if (lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && items.length) { items[items.length - 1].html += `<br>${inl(lines[i].trim())}`; i += 1; }
        else break;
      }
      out.push(renderList(items)); continue;
    }
    const paragraph = [line]; i += 1;
    while (i < lines.length && lines[i].trim() && !blockStart(lines[i]) && !(lines[i].includes('|') && i + 1 < lines.length && isDivider(lines[i + 1]))) paragraph.push(lines[i++]);
    out.push(`<p>${paragraph.map(inl).join('<br>')}</p>`);
  }
  return out.join('');
}
