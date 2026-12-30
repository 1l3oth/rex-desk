import { createElement, useMemo, type ReactNode } from 'react';
import { drawNotice } from '../../../../public/news/notice-text.js';

// The words of a small note. The shared file makes HTML of them, the same as in the admin's preview; here that HTML is only read, and
// what stands on the page is built from these few elements. Nothing else can come through.
const KNOWN: Record<string, string> = { P: 'p', BR: 'br', H4: 'h4', UL: 'ul', OL: 'ol', LI: 'li', STRONG: 'strong', EM: 'em' };
function built(node: Node): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (!(node instanceof HTMLElement)) return null;
  const inside = [...node.childNodes].map(built), href = node.getAttribute('href') || '';
  if (node.tagName === 'A') return href.startsWith('https://') ? createElement('a', { href, target: '_blank', rel: 'noopener noreferrer' }, ...inside) : createElement('span', null, ...inside);
  return Object.hasOwn(KNOWN, node.tagName) ? createElement(KNOWN[node.tagName], null, ...inside) : null;
}

export function Words({ text }: { text: string }) {
  const parts = useMemo(() => [...new DOMParser().parseFromString(drawNotice(text), 'text/html').body.childNodes].map(built), [text]);
  return createElement('div', { className: 'news-words' }, ...parts);
}
