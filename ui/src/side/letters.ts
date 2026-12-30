// The letters of the look, for the widgets: a widget is locked in and can load no file, so it gets them from here. A look whose
// letters are on every computer has no files, then only their names go over.
export type Face = { family: string; weight: string; range: string; bytes: ArrayBuffer };
const files = new Map<string, Promise<ArrayBuffer | null>>(), bare = (name: string) => name.replace(/["']/g, '').trim();

async function load(address: string) {
  try { const answer = await fetch(address); return answer.ok ? await answer.arrayBuffer() : null; } catch { return null; }
}
/** Every rule that names a file for these letters. A sheet from somewhere else cannot be read. */
function rulesFor(family: string) {
  const all = [...document.styleSheets].flatMap(sheet => { try { return [...sheet.cssRules]; } catch { return []; } });
  return all.filter((rule): rule is CSSFontFaceRule => rule instanceof CSSFontFaceRule && bare(rule.style.getPropertyValue('font-family')) === family);
}
async function faceOf(family: string, { style }: CSSFontFaceRule): Promise<Face | null> {
  const address = /url\(["']?([^"')]+)/.exec(style.getPropertyValue('src'))?.[1]; if (!address) return null;
  const file = files.get(address) || load(address); files.set(address, file);
  const bytes = await file; if (!bytes) { files.delete(address); return null; }
  return { family, weight: style.getPropertyValue('font-weight') || 'normal', range: style.getPropertyValue('unicode-range') || 'U+0-10FFFF', bytes };
}
/** The names and the files of the letters where this stands. */
export async function lettersAt(place: HTMLElement) {
  const sans = getComputedStyle(place).getPropertyValue('--sans').trim(), family = bare(sans.split(',')[0] || '');
  const faces = await Promise.all(rulesFor(family).map(rule => faceOf(family, rule)));
  return { sans, faces: faces.filter(face => face !== null) };
}
