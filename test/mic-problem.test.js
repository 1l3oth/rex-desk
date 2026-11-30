import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage } from '../public/i18n.js';
import { loadLanguage } from '../scripts/i18n-keys.mjs';
import { micProblem, micAction, MAC_MIC_SETTINGS } from '../public/recorder.js';

const mac = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', maxTouchPoints: 0 };
const ipad = { ...mac, maxTouchPoints: 5 };
const windows = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/130', maxTouchPoints: 0 };
const fail = (name, message = '') => Object.assign(new Error(message), { name });
const quiet = fn => { const warn = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = warn; } };

test('a Mac that blocked the microphone says so and offers its Microphone settings page', () => {
  useLanguage('en');
  for (const name of ['NotAllowedError', 'SecurityError']) {
    const text = quiet(() => micProblem(fail(name), mac));
    assert.match(text, /^The Mac blocked the microphone for Rex Desk\./);
    assert.match(text, /remove it with the minus button, then reopen Rex Desk and press Allow/);
    assert.deepEqual(micAction(fail(name), mac), { label: 'Open microphone settings', url: MAC_MIC_SETTINGS });
  }
  assert.equal(MAC_MIC_SETTINGS, 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
});

test('no Mac settings button on Windows, an iPad, or for errors that are not a block', () => {
  useLanguage('en');
  assert.match(quiet(() => micProblem(fail('NotAllowedError'), windows)), /Windows Settings > Privacy > Microphone/);
  assert.equal(micAction(fail('NotAllowedError'), windows), null);
  assert.match(quiet(() => micProblem(fail('NotAllowedError'), ipad)), /browser or system settings/);
  assert.equal(micAction(fail('NotAllowedError'), ipad), null);
  assert.equal(micAction(fail('NotFoundError'), mac), null);
  assert.equal(micAction(null, mac), null);
});

test('other errors show their real reason', () => {
  useLanguage('en');
  assert.match(quiet(() => micProblem(fail('NotFoundError'), mac)), /No microphone found/);
  assert.match(quiet(() => micProblem(fail('NotReadableError'), mac)), /busy/);
  assert.equal(quiet(() => micProblem(fail('TypeError', 'getUserMedia is not a function'), mac)), 'Rex Desk could not use the microphone (TypeError: getUserMedia is not a function). Try again.');
  assert.equal(quiet(() => micProblem(fail('Error'), mac)), 'Rex Desk could not use the microphone (Error). Try again.');
});

test('the Mac message, its button and the real-reason line are in Khmer', () => {
  useLanguage('km', loadLanguage('km'));
  try {
    assert.match(quiet(() => micProblem(fail('NotAllowedError'), mac)), /^Mac បានរារាំងមីក្រូហ្វូន/);
    assert.equal(micAction(fail('NotAllowedError'), mac).label, 'បើកការកំណត់មីក្រូហ្វូន');
    assert.match(quiet(() => micProblem(fail('TypeError', 'x'), mac)), /^Rex Desk មិនអាចប្រើមីក្រូហ្វូនបានទេ \(TypeError: x\)/);
  } finally { useLanguage('en'); }
});

test('every mic failure toast carries its Mac button, and the desktop shell opens only the Microphone settings page', () => {
  const composer = readFileSync(new URL('../public/chat-composer.js', import.meta.url), 'utf8');
  assert.equal((composer.match(/toast\(micProblem\(/g) || []).length, (composer.match(/toast\(micProblem\(([\w.]+)\), true, micAction\(\1\)\)/g) || []).length);
  const shell = readFileSync(new URL('../desktop/src-tauri/src/main.rs', import.meta.url), 'utf8');
  assert.match(shell, /url\.as_str\(\)\.starts_with\("x-apple\.systempreferences:com\.apple\.preference\.security"\)/);
  const conf = JSON.parse(readFileSync(new URL('../desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  assert.equal(conf.bundle.macOS.entitlements, './Entitlements.plist');
  assert.match(readFileSync(new URL('../desktop/src-tauri/Entitlements.plist', import.meta.url), 'utf8'), /com\.apple\.security\.device\.audio-input<\/key>\s*<true\/>/);
  assert.match(readFileSync(new URL('../desktop/src-tauri/Info.plist', import.meta.url), 'utf8'), /NSMicrophoneUsageDescription/);
});
