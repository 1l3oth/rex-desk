/* global document, getComputedStyle, NodeFilter, innerHeight */
// Runs inside the page: finds what a person would call by this name (its label, its text or its hint), if it can be seen.
export function find(name, kind) {
  const clean = text => String(text || '').replace(/\s+/g, ' ').trim();
  const shown = item => { const box = item.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(item).visibility !== 'hidden'; };
  const names = item => [item.getAttribute('aria-label'), item.labels?.[0]?.innerText, item.placeholder, item.getAttribute('data-placeholder'), item.innerText, item.title].map(clean).filter(Boolean);
  const fields = 'input:not([type=hidden]),textarea,[contenteditable=true]';
  const items = [...document.querySelectorAll(kind === 'field' ? fields : 'button,a,[role=button],[role=radio],[role=tab],[role=menuitem],input[type=checkbox]')].filter(shown);
  return items.find(item => names(item).includes(name)) || items.find(item => names(item).some(text => text.startsWith(name))) || null;
}
// Runs inside the page: where this text is in the window, or nothing when it is outside it. The last one, as a chat stands after the list.
export function place(text) {
  const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), wanted = text.toLowerCase(); let found = null;
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const start = node.data.toLowerCase().indexOf(wanted); if (start < 0) continue;
    const range = document.createRange(); range.setStart(node, start); range.setEnd(node, start + text.length);
    const { x, y, width: w, height: h } = range.getBoundingClientRect(); if (w > 0 && h > 0 && y >= 0 && y + h <= innerHeight) found = { x, y, w, h };
  }
  return found;
}
