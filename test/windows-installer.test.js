// What the Windows installer (desktop/src-tauri/windows/hooks.nsh) may and may not do. That it really does it, scripts/try-installers.ps1
// proves on a test computer with real installers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { buildSettings } from '../desktop/build.mjs';

const hooks = readFileSync(new URL('../desktop/src-tauri/windows/hooks.nsh', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const part = (from, to) => { const at = hooks.indexOf(from); assert.ok(at >= 0, from); return hooks.slice(at, hooks.indexOf(to, at)); };
const before = part('!macro NSIS_HOOK_PREINSTALL', '!macroend'), after = part('!macro NSIS_HOOK_POSTINSTALL', '!macroend');
const uninstall = part('!macro NSIS_HOOK_PREUNINSTALL', '!macroend'), cleared = part('!macro NSIS_HOOK_POSTUNINSTALL', '!macroend');
const inOrder = (text, ...words) => words.reduce((from, word) => { const at = text.indexOf(word, from); assert.ok(at >= 0, `${word} comes after what is before it`); return at + word.length; }, 0);

test('it starts no other program than Rex Desk itself', () => {
  assert.doesNotMatch(hooks.replace(/^\s*;.*$/gm, ''), /powershell|compact\.exe|cmd\.exe|taskkill|wmic|nsExec|^\s*File /im);
  const started = hooks.match(/^\s*(?:Exec\w*|nsis_tauri_utils::RunAs\w+|nsis_tauri_utils::Kill\w+) .*$/gm).map(line => line.trim());
  assert.ok(started.length); for (const line of started) assert.match(line, /\$INSTDIR\\\$\{MAINBINARYNAME\}\.exe"/, line);
});

test('its functions use nothing that Tauri names only after it has read them', () => {
  const functions = hooks.replace(/^\s*;.*$/gm, '').match(/^Function [^]*?^FunctionEnd$/gm); assert.ok(functions.length > 5);
  for (const text of functions) {
    const name = text.split('\n', 1)[0];
    assert.deepEqual((text.match(/\$\{[A-Z][A-Z0-9_]+\}/g) ?? []).filter(word => !/^\$\{(?:SW|WM)_/.test(word)), [], name);
    assert.doesNotMatch(text, /nsis_tauri_utils::|\$(?:PassiveMode|UpdateMode|NoShortcutMode|WixMode)\b/, name);
    assert.deepEqual([...text.matchAll(/!insertmacro (\w+)/g)].map(found => found[1]).filter(macro => macro !== 'RexNote'), [], name);
  }
});

test('an update closes the window alone, and touches no version but its own', () => {
  assert.equal(before.match(/RexCloseWindow/g).length, 1); assert.match(uninstall, /RexCloseWindow/);
  assert.match(part('!macro RexCloseWindow', '!macroend'), /RestartManager_ShutdownFile "\$INSTDIR\\\$\{MAINBINARYNAME\}\.exe"/);
  assert.doesNotMatch(hooks, /KillProcess/, 'it takes a name alone, so it would close a Rex Desk of another folder too');
  for (const text of [before, after]) {
    assert.doesNotMatch(text, /RMDir/);
    for (const line of text.match(/^\s*(?:Rename|Delete) .*$/gm)) assert.match(line, /\\versions\\(?:\$\{VERSION\}\\|installing")/, line);
  }
  assert.doesNotMatch(before, /Delete "\$INSTDIR\\versions\\current"/, 'until the end the version from before is the one in use');
});

test('the new version is named last, in one step, and only when every file of it is there', () => {
  const named = 'MoveFileExW(w "$INSTDIR\\versions\\current.new", w "$INSTDIR\\versions\\current"';
  inOrder(after, 'Call RexCheckFiles', '.rex-desk-complete" w', 'current.new" w', named, 'did not install completely', 'Delete "$INSTDIR\\versions\\installing"');
  assert.match(after, /\$\{If\} \$RexResult == ok\s+ClearErrors\s+FileOpen \$RexFile "[^"]+\.rex-desk-complete" w/);
  inOrder(before, 'versions\\installing" w', '.rex-desk-complete"');
});

test('when it stops it says why, lets go of the folder and opens Rex Desk again', () => {
  inOrder(part('!macro RexStop text', '!macroend'), 'stopped: ', 'Call RexTellEnd', 'Call RexUnlock', 'Call RexMayOpen', '$RexResult == yes', 'RunAsUser', 'SetErrorLevel 2', 'Abort');
  inOrder(part('Function RexMayOpen', 'FunctionEnd'), '$RexResult no', '$RexHad != 1', 'GetOptions} $RexT0 "/R"', 'Return', '$RexResult yes');
});

test('an uninstall in the middle of an update leaves the version its agents work from; a real one leaves nothing', () => {
  const inPlace = uninstall.slice(uninstall.indexOf('$EXEDIR == $INSTDIR'), uninstall.indexOf('$UpdateMode'));
  inOrder(inPlace, 'RexCloseWindow', 'Delete "$INSTDIR\\${MAINBINARYNAME}.exe"', 'Quit'); assert.doesNotMatch(inPlace, /RMDir|versions"/);
  assert.match(uninstall, /--rex-close/);
  for (const name of ['versions', 'payload', 'payload.old', 'payload.broken']) assert.ok(cleared.includes(`RMDir /r "$INSTDIR\\${name}"`), name);
  assert.match(cleared, /\$\{If\} \$RexT0 > 3/, 'never on a bare drive');
});

test('its words are there in every language of Rex Desk', () => {
  const other = text => /[\u1780-\u17ff\uac00-\ud7a3]/.test(text), texts = text => text.match(/StrCpy \$Rex(?:Say\w*|Title|Sub) ".+"/g).length;
  const words = part('Function RexWords\n', 'FunctionEnd'), said = words.slice(words.indexOf('  ${If} $RexLang == "km"')).split(/\n {2}\$\{(?:ElseIf|Else)\}/);
  for (const language of readdirSync(new URL('../public/i18n/', import.meta.url)).map(file => path.parse(file).name)) {
    const own = said.find(text => text.includes(`$RexLang == "${language}"`));
    assert.ok(own && other(own), language); assert.equal(texts(own), texts(said.at(-1)), `${language}: as many texts as in English`);
  }
  for (const line of hooks.split('\n')) if (other(line)) assert.doesNotMatch(line, /RexNote|FileWrite/, 'the log is in the letters of Windows, so other scripts would be lost');
});

test('the files of a build go into the folder of its version on Windows, and stay where they were on Mac and Linux', () => {
  const [option, settings] = buildSettings(['--config', '{"bundle":{"windows":{"signCommand":"x"}}}'], '0.3.0', 'win32');
  assert.equal(option, '--config'); assert.deepEqual(JSON.parse(settings).bundle, { windows: { signCommand: 'x' }, resources: { 'payload/': 'versions/0.3.0/' } });
  for (const platform of ['darwin', 'linux']) assert.deepEqual(buildSettings([], '0.3.0', platform), [], platform);
});
