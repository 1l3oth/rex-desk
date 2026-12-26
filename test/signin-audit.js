// What must be true of every sign-in screen: read in the page, and walked through with the Tab key.
// Runs in the page, so it only uses what a page has.
export const audit = lang => {
  const out = [], all = selector => [...document.querySelectorAll(selector)].filter(node => node.type !== 'hidden' && !node.closest('.win-bar')), name = node => (node.getAttribute('aria-label') || node.labels?.[0]?.textContent || node.textContent || '').trim();
  if (document.documentElement.lang !== lang) out.push('language not named');
  if (all('h1').length !== 1 || all('main').length !== 1) out.push('needs one title and one main part');
  for (const node of all('button,input,select,a')) if (!name(node)) out.push(`no name: ${node.outerHTML.slice(0, 80)}`);
  for (const node of all('button')) if (node.getBoundingClientRect().height < 43.5) out.push(`small to press: ${name(node)}`);
  for (const node of all('#signin svg, #signin img')) if (!node.closest('[aria-hidden=true]') && node.getAttribute('alt') === null) out.push('a drawing without a name');
  for (const node of all('[aria-invalid=true]')) if (document.getElementById(node.getAttribute('aria-describedby') || '-')?.getAttribute('role') !== 'alert') out.push('a mistake nobody hears');
  for (const node of all('#signin h1, #signin p, #signin b, #signin small, #signin label, #signin button')) if (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline') out.push(`cut off: ${node.textContent} (${node.scrollWidth} in ${node.clientWidth})`);
  if (getComputedStyle(document.documentElement).colorScheme !== 'dark' || document.querySelector('meta[name=theme-color]').content !== '#111622') out.push('not one dark look');
  const field = document.querySelector('#signin input:not([type=hidden],[type=checkbox])'); if (field && !document.activeElement?.closest('form, .signin-code')) out.push('the field has no focus');
  if (document.activeElement?.matches('h1') && getComputedStyle(document.activeElement).outlineStyle !== 'none') out.push('a box around the title');
  if (document.documentElement.scrollWidth > innerWidth) out.push('wider than the window');
  for (const node of all('#signin p')) for (const quote of node.textContent.match(/[“«][^”»]{1,20}[”»]/g) || []) if (![...node.querySelectorAll('*')].some(part => part.textContent.includes(quote) && getComputedStyle(part).whiteSpace === 'nowrap')) out.push(`can break inside ${quote}`);
  const plate = document.querySelector('.door-plate'), door = plate.getBoundingClientRect(); if (plate.dataset.look === 'above' && door.top + 375 * (door.width / 1240) > document.querySelector('#signin h1').getBoundingClientRect().top + 1) out.push('the door stands behind the title');
  if (document.documentElement.scrollHeight > Math.max(innerHeight, scrollY + document.querySelector('#signin .signin-lang').getBoundingClientRect().bottom) + 1) out.push('empty space under the page');
  return out;
};

// Where the door and the title stand. In one window it is the same on every screen, however long the words are.
export const stands = () => { const wall = document.querySelector('#signin'), title = wall.querySelector('.signin-by,h1').getBoundingClientRect(); return `${wall.dataset.look} ${wall.style.getPropertyValue('--top')} ${document.querySelector('.door-plate').style.transform} ${Math.round(title.top + scrollY)}`; };

// Runs in the page. first: [part of a title or a mistake, what is typed]. It is typed in the very moment those words appear, sooner than any person can.
export const atOnce = first => {
  let before = '';
  new MutationObserver(() => {
    const said = `${document.querySelector('#signin h1')?.textContent} ${document.querySelector('#signin [role=alert]')?.textContent || ''}`; if (said === before) return; before = said;
    const at = first.findIndex(([part]) => said.includes(part)); if (at >= 0) document.execCommand('insertText', false, first.splice(at, 1)[0][1]);
  }).observe(document, { childList: true, subtree: true, characterData: true });
};

// Every button and field by Tab alone, each with a ring that shows where you are. Afterwards the page stands as before.
export const byTab = async page => {
  const all = '#signin :is(button:not(:disabled),input:not([type=hidden]),select)', count = await page.locator(all).count(), seen = new Set(), out = [], start = await page.evaluateHandle(() => document.activeElement); await page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < count + 2; i++) { await page.keyboard.press('Tab'); const [at, ring] = await page.evaluate(all => { const node = document.activeElement, look = getComputedStyle(node); return [[...document.querySelectorAll(all)].indexOf(node), look.outlineStyle !== 'none' || node.name === 'code']; }, all); if (at >= 0) seen.add(at); if (at >= 0 && !ring) out.push(`no ring on ${at}`); }
  await start.evaluate(node => node.focus());
  return seen.size < count ? [...out, `Tab reaches ${seen.size} of ${count}`] : out;
};
