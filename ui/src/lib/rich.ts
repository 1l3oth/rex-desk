import DOMPurify from 'dompurify';
import { markdown as classicMarkdown } from './markdown';

// Only the shared page preview markdown.ts builds may stay an iframe: its sandbox, and a page of this server's agent files.
const PREVIEW = /^\/artifacts\/[\w-]+\/[^/?#"<>]+\.html?$/i;
DOMPurify.addHook('uponSanitizeElement', (node, data) => {
  if (data.tagName !== 'iframe') return;
  const frame = node as Element;
  if (frame.getAttribute('class') !== 'md-page-frame' || frame.getAttribute('sandbox') !== 'allow-scripts' || !PREVIEW.test(frame.getAttribute('src') || '')) frame.parentNode?.removeChild(frame);
});
export const clean = (html: string) => DOMPurify.sanitize(html, { ADD_TAGS: ['iframe'], ADD_ATTR: ['target', 'sandbox', 'loading'], FORBID_TAGS: ['style', 'form', 'input'] });

// The classic chat's Markdown (it escapes the text first), passed through DOMPurify as well, since agent words are never trusted.
const cache = new Map<string, string>();
export function markdown(text: string) {
  const hit = cache.get(text); if (hit !== undefined) return hit;
  const html = clean(classicMarkdown(String(text || '')));
  if (cache.size > 800) cache.delete(cache.keys().next().value as string);
  cache.set(text, html);
  return html;
}
