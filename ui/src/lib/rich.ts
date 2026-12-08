import DOMPurify from 'dompurify';
import { markdown as classicMarkdown } from '../../../public/chat-markdown.js';

// The classic chat's Markdown (it escapes the text first), passed through DOMPurify as well, since agent words are never trusted.
const cache = new Map<string, string>();
export function markdown(text: string) {
  const hit = cache.get(text); if (hit !== undefined) return hit;
  const html = DOMPurify.sanitize(classicMarkdown(String(text || '')), { ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'form', 'input'] });
  if (cache.size > 800) cache.delete(cache.keys().next().value as string);
  cache.set(text, html);
  return html;
}
