// The English sentence is the key; a text with no translation shows in English. Catalogs: /i18n/<code>.json.
// The catalog is loaded before any screen is drawn (top-level await below), so a module may call t() while it loads.
export const LANGUAGES = [
  { code: 'en', name: 'English', native: 'English', locale: 'en-US' },
  { code: 'km', name: 'Khmer', native: 'ខ្មែរ', locale: 'km-KH' },
];
const KEY = 'rex-lang';
const known = code => LANGUAGES.some(item => item.code === code);

function choose() {
  try {
    const asked = new URLSearchParams(location.search).get('lang');
    if (known(asked)) { localStorage.setItem(KEY, asked); return asked; }
    const saved = localStorage.getItem(KEY);
    if (known(saved)) return saved;
  } catch { /* storage blocked: fall through to the browser's language */ }
  const browser = String((typeof navigator !== 'undefined' && navigator.language) || 'en').slice(0, 2).toLowerCase();
  return known(browser) ? browser : 'en';
}

let current = 'en';
let catalog = Object.create(null);

async function load(code) {
  if (code === 'en') return Object.create(null);
  try {
    const response = await fetch(`/i18n/${code}.json`);
    if (!response.ok) return Object.create(null);
    return Object.assign(Object.create(null), await response.json());
  } catch { return Object.create(null); }
}

export function useLanguage(code, map = {}) {
  current = code;
  catalog = Object.assign(Object.create(null), map);
  if (typeof document !== 'undefined') document.documentElement.lang = code;
}

if (typeof document !== 'undefined') {
  const code = choose();
  useLanguage(code, await load(code));
}

export const language = () => current;
export const locale = () => (LANGUAGES.find(item => item.code === current) || LANGUAGES[0]).locale;

// t('Save') or t`Moves to ${folder} on restart.` (key "Moves to {0} on restart."); both give English when untranslated.
const squash = text => text.replace(/\s+/g, ' ').trim();
const keys = new WeakMap();
const keyOf = strings => {
  let key = keys.get(strings);
  if (key === undefined) { key = squash(strings.reduce((out, part, index) => out + (index ? `{${index - 1}}` : '') + part, '')); keys.set(strings, key); }
  return key;
};

export function t(first, ...rest) {
  const tagged = Array.isArray(first) && 'raw' in first;
  const named = !tagged && rest[0] && typeof rest[0] === 'object' ? rest[0] : null;
  let out = tagged ? first.reduce((text, part, index) => text + (index ? rest[index - 1] : '') + part, '') : String(first);
  if (current !== 'en') {
    const key = tagged ? keyOf(first) : squash(String(first));
    if (key in catalog) out = catalog[key].replace(/\{(\w+)\}/g, (whole, name) => (tagged ? (name in rest ? String(rest[name]) : whole) : named && name in named ? String(named[name]) : whole));
    else if (named) out = out.replace(/\{(\w+)\}/g, (whole, name) => (name in named ? String(named[name]) : whole));
    return out;
  }
  return named ? out.replace(/\{(\w+)\}/g, (whole, name) => (name in named ? String(named[name]) : whole)) : out;
}

export function setLanguage(code) {
  if (!known(code)) return;
  try { localStorage.setItem(KEY, code); } catch { /* the page still reloads in the browser's language */ }
  location.reload();
}

export function languagePicker(label) {
  return `<div class="lang-pick" role="radiogroup" aria-label="${label}">${LANGUAGES.map(item => `<button type="button" role="radio" class="${item.code === current ? 'on' : ''}" aria-checked="${item.code === current}" data-lang="${item.code}" lang="${item.code}">${item.native}</button>`).join('')}</div>`;
}
if (typeof document !== 'undefined') {
  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-lang]');
    if (button && button.dataset.lang !== current) setLanguage(button.dataset.lang);
  });
}
