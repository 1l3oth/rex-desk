// The page's rules refuse <style> blocks and style attributes, and xterm draws with both. Style sheets made by a script are allowed, so it gets those.
const SHEET = `const rexSheet = () => {
  const sheet = new CSSStyleSheet(), stand = document.createElement('template');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  Object.defineProperty(stand, 'textContent', { set: text => sheet.replaceSync(text) });
  stand.remove = () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter(item => item !== sheet); Element.prototype.remove.call(stand); };
  return stand;
};
`;
const PLACES = [
  [/[\w.]+\.createElement\("style"\)/g, 3, 'rexSheet()'],
  [/(\w+)\.setAttribute\("style",`\$\{\1\.getAttribute\("style"\)\|\|""\}\$\{(\w+)\};`\)/g, 1, '$1.style.cssText+=$2'],
];

export function ownStyles(code) {
  for (const [place, times, instead] of PLACES) {
    const found = code.match(place)?.length || 0;
    if (found !== times) throw new Error(`xterm changed: ${found} places instead of ${times} for ${instead}. Look at ui/xterm-styles.mjs before you update it.`);
    code = code.replace(place, instead);
  }
  return SHEET + code;
}

export const xtermStyles = {
  name: 'xterm-styles',
  enforce: 'pre',
  transform(code, id) { return /@xterm\/xterm\/lib\/xterm\.mjs$/.test(id.replaceAll('\\', '/').split('?')[0]) ? { code: ownStyles(code), map: null } : null; },
};
