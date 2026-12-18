import test from 'node:test';
import assert from 'node:assert/strict';
import { source } from './ui-source.js';

const read = file => source(file);

test('the island answers through the same Needs you form and API, and stays hidden with nothing waiting', () => {
  const island = read('chat-island.js'), chat = read('chat.js');
  assert.match(island, /data-interaction=\{item\.id\} data-island-form/);
  assert.match(island, /name="decision" value="accept">\{t`Approve`\}/);
  assert.match(island, /name="decision" value="decline"/);
  // The reply is the chat message box (words, pictures and files), its draft kept per ask (L660).
  assert.match(island, /<Composer embedded chatKey=\{`ask:\$\{item\.id\}`\}/);
  assert.match(island, /const show = Boolean\(state\.done \|\| list\.length \|\| prog\.length \|\| aloudHere\(ctx\)\)/);
  assert.match(chat, /api\(`\/interactions\/\$\{form\.dataset\.interaction\}\/answer`/);
  assert.match(chat, /syncIsland\(live\)/);
});

test('the working count opens a list instead of jumping to Rex Agent, and motion follows reduced motion', () => {
  assert.doesNotMatch(read('chat-glass.js'), /class="win-working" data-open/);
  const css = read('chat.css');
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.island,html\.isl-island-phone \.island:not\(\[hidden\]\)\{transition:none\}/);
  assert.match(css, /\.island-dock\{[^}]*position:fixed;top:0;left:50%/);
});

test('the island hangs from the top edge like a notch, floats only on a phone, and has a slot of its own in the window bar', () => {
  const css = read('chat.css'), glass = read('glass.css'), bar = read('chat-glass.js').replace(/\r\n/g, '\n'), island = read('chat-island.js');
  assert.match(island, /dock\.className = 'island-dock'; dock\.append\(island\);/, 'a dock pinned to the edge holds it');
  assert.match(css, /\.island\{position:relative;[^}]*border-radius:0 0 var\(--isl-r\) var\(--isl-r\)/, 'square top, round bottom');
  assert.match(css, /\.island-dock::before\{left:-10px;background:radial-gradient/, 'the shoulders');
  assert.match(css, /html\.has-win-bar \.island-dock\{--isl-h:40px/, 'as tall as the window bar');
  assert.match(css, /\.isl-pill\{[^}]*height:var\(--isl-h\);padding:0 12px;/, 'even padding');
  assert.doesNotMatch(css, /html\.has-win-bar \.island\{top:40px\}/, 'no longer under the bar');
  assert.match(css, /@media \(max-width:760px\)\{\.island-dock\{--isl-h:24px;top:max\(0px,calc\(var\(--sat\) - 18px\)\)\}/, 'on a phone the pill sits at the very top, in the status bar area');
  assert.match(css, /html\.isl-slim:not\(\.has-win-bar\) \.island-dock\{--isl-h:8px;top:0\}/, 'with no status bar area, a line on the top edge clear of the header buttons');
  assert.match(css, /\.island:not\(\.open\)\{--isl-mark:var\(--accent\);border-radius:0;box-shadow:none;background:linear-gradient\(var\(--isl-mark\) 0 3px,transparent 3px\)\}/, 'it is a plain line, nothing shaped like an island');
  assert.doesNotMatch(island + css, /isl-bud/, 'never a second shape beside the island');
  assert.doesNotMatch(island + css, /placeBelowHeader|--isl-top|elementsFromPoint/, 'the island never measures the page to place itself');
  const update = island.slice(island.indexOf('export function syncIsland'), island.indexOf('function setOpen'));
  assert.doesNotMatch(update, /document\.(body|documentElement|querySelector|getElementById)|\.focus\(|\.blur\(|scrollIntoView/, 'an update patches only the island: no focus, scroll or page change');
  assert.doesNotMatch(css, /padding-top:48px/, 'the old 48px page push is gone: the island never moves the page');
  assert.match(css, /html\.isl-island-phone \.island-dock\{top:calc\(var\(--sat\) - 48px\)\}/, 'an installed iPhone draws the pill around the camera');
  assert.match(css, /html\.isl-island-phone \.island:not\(\.open\) \.isl-pill[^{]*\{width:198px;height:37px/, 'the closed pill is a camera-wide black pill, avatar left, count or step dot right');
  assert.match(css, /html\.isl-island-phone \.island-dock:has\(> \.island\.open\)\{top:calc\(var\(--sat\) - 48px\)\}/, 'the open card keeps the camera top edge and grows out of it, over the page');
  assert.match(island, /function tagIslandPhone\(\)/, 'the island phone is detected in JS from display-mode, orientation and the top inset');
  assert.match(bar, /return <>\s*<span className="win-slot" ref=\{slot\}><SyncNote \/><button type="button" className="win-working"[^\n]*<\/button><\/span><span className="win-fill" \/>/, 'the middle of the bar is the slot, with who is working beside the pill and fill on both sides');
  assert.doesNotMatch(bar + glass, /win-search/, 'no search box in the window bar; search is an icon in the sidebar');
  assert.match(bar, /if \(box && dock\) box\.append\(dock\);/, 'the pill moves into the slot');
  assert.match(island, /\(document\.querySelector\('\.win-slot'\) \|\| document\.body\)\.append\(dock\)/, 'or starts there when the bar came first');
  assert.match(glass, /\.win-slot\{position:absolute;left:0;right:0;margin:0 auto;top:0;bottom:0;width:min\(380px,calc\(100% - 560px\)\);min-width:0;/, 'a fixed spot in the middle of the window that only shrinks when the window is narrow, so nothing jumps');
  assert.match(glass, /\.win-slot>\.island-dock\{position:absolute;top:0;left:50%;max-width:100%\}/, 'the pill stays inside its slot');
  assert.match(glass, /\.win-slot:has\(\.island:not\(\[hidden\]\)\)>#sync-note\{display:none\}/, 'the cloud note gives way to the pill');
  assert.match(bar, /\{winBarKind\(\) \? null : <SyncNote \/>\}/, 'with a window bar the cloud note shows only in the slot');
  assert.doesNotMatch(island, /data-island-work|All work/, 'the pill has no All work button');
  const rail = read('chat-sidebar.js').replace(/\r\n/g, '\n'), page = read('chat.js');
  assert.match(rail, /\{place\('person'[^\n]*\n\s*<button type="button" className="place" data-palette-open aria-keyshortcuts="Control\+K" aria-label=\{t\('Search'\)\}>[^\n]*<kbd className="place-key">\{keysOf\('K'\)\}<\/kbd>/, 'search is a named row after Knowledge, opening the same Ctrl K box, its shortcut shown in the row');
  assert.match(page, /\|\| \{ id: 'main', name: t\('Rex Agent'\), kind: 'main' \} as Agent/, 'Rex Agent with no saved record still gets the shared side panel');
});

test('a press outside or Esc folds the island even while a change is typed, keeps the text, and only a click or a new ask opens it again', () => {
  const island = read('chat-island.js').replace(/\r\n/g, '\n');
  // With the Change box focused, the fold was noted as drawn before the box check returned, so it never drew.
  const draw = island.slice(island.indexOf('export function syncIsland'), island.indexOf('function setOpen'));
  assert.ok(draw.indexOf("document.activeElement.tagName === 'TEXTAREA') return;") < draw.indexOf('state.sig = sig;'), 'the box check comes before the drawing is noted');
  assert.match(island, /if \(!open && island\.contains\(document\.activeElement\)\) document\.activeElement\.blur\(\);/, 'focus leaves the island when it folds');
  assert.doesNotMatch(island.slice(island.indexOf('function setOpen'), island.indexOf('const fold')), /state\.change = ''/, 'folding keeps the Change box');
  assert.match(island, /<Composer embedded chatKey=\{`ask:\$\{item\.id\}`\}/, 'the typed text comes back: the message box keeps its draft per ask');
  assert.match(island, /if \(state\.open && !dock\.contains\(event\.target\)[^\n]*\) fold\(\);[\s\S]*?\}, true\);/, 'caught on the way down, so no panel can stop it');
  assert.match(island, /document\.activeElement\?\.tagName === 'IFRAME'\) fold\(\)/, 'a press in a frame folds it too');
  assert.match(island, /if \(state\.open\) fold\(\);/, 'Esc');
  assert.match(island, /mouseenter', \(\) => \{ if \(!state\.open && !state\.folded/, 'hover does not open it after a fold');
  assert.match(island, /state\.seen = new Set\(\[\.\.\.\(state\.seen \|\| \[\]\), \.\.\.ids\]\)/, 'a refresh of the same ask does not open it again');
  assert.match(island, /if \(fresh >= 0\) \{ state\.open = true; state\.folded = false;/, 'a new ask opens it');
});

test('a review ask shows its pictures as thumbnails from the same files Needs you shows, opens them large, and Esc closes the picture before it folds', () => {
  const island = read('chat-island.js').replace(/\r\n/g, '\n'), viewer = source('ui-files-window'), css = read('chat.css'), km = JSON.parse(read('i18n/km.json'));
  // The island drew only the question for a review ask, never its request.pictures.
  assert.match(island, /<p className="isl-q">\{plain\(item\.title\)\}<\/p>\{shots\(ctx, item\)\}\{actions\(/);
  assert.match(island, /pictures = \(item\.request\?\.pictures \|\| \[\]\)\.filter\(picture => picture\?\.url\)/, 'the same list and links Needs you uses');
  assert.doesNotMatch(island, /fetch\(|\/api\//, 'no new route: the pictures load from the same /artifacts links');
  assert.ok(island.includes(String.raw`const sideOf = title => /\bbefore\b/i.test(title) ? t('Before') : /\bafter\b/i.test(title) ? t('After') : '';`), 'labels only when the picture says');
  assert.match(island, /const room = images\.length > SHOWN \? SHOWN - 1 : SHOWN;/, 'one row at most');
  assert.match(island, /picture\.page \? \{ 'data-page-open': picture\.url \}/, 'a page keeps its Open');
  assert.match(island, /state\.gonePics\.has\(picture\.url\)\) return <span key=\{picture\.url\} className="isl-shot isl-gone" role="img">\{t\('Not on this computer yet'\)\}<\/span>/, 'a picture that does not load says so');
  assert.match(island, /openImage\(pic\.dataset\.islandPic, askPictures\(ctx\)\)/);
  assert.match(viewer, /const all = list\.some\(item => item\.src === src\) \? list :/);
  assert.match(island, /if \(document\.getElementById\('img-viewer'\)\?\.open\) return;/, 'Esc closes the big picture first');
  assert.match(island, /!event\.target\.closest\?\.\('#img-viewer'\)\) fold\(\);/, 'a press in the big picture does not fold the island');
  assert.match(css, /\.isl-shots\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  for (const text of ['Before', 'After', 'Picture', 'Open picture', '{0} more pictures', 'Not on this computer yet']) assert.ok(km[text], text);
});

test('a click on the island always goes somewhere: Open and the open card go to that ask in Needs you, picked and in view', () => {
  const island = read('chat-island.js'), css = read('chat.css');
  assert.match(island, /className="isl-btn" data-island-open=\{item\.id\}>\{t`Open`\}/, 'Open names the ask, for every kind');
  assert.doesNotMatch(island.slice(island.indexOf('function who('), island.indexOf('function fit()')), /data-open=/, 'the card never opens a chat or session instead of the ask');
  assert.match(island, /useTaskUi\.getState\(\)\.set\(\{ picked: id, nyOpen: true \}\); ctx\.open\('inbox'\)/, 'the same as picking its row in Needs you');
  assert.match(island, /\.ny-item\[data-ny-pick=.*scrollIntoView/, 'its row is scrolled into view');
  // The card background opens the exact ask drawn on screen, by its stored id, never by position in a list that may have reordered.
  assert.match(island, /state\.shownId = item\.id;/, 'the id of the ask on screen is kept');
  assert.match(island, /state\.open && !state\.done && asks\(ctx\)\.length && state\.shownId && !event\.target\.closest\('button,a,input,textarea,select,label'\)\) \{ openInNeedsYou\(ctx, state\.shownId\)/, 'the question, the name and the card open that exact ask');
  assert.match(css, /\.isl-body\{[^}]*cursor:pointer/, 'the card looks clickable');
});
