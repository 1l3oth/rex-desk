// The one catalog for both looks: public/i18n.js loads /i18n/<code>.json before the first screen.
export { t, language, locale, setLanguage, LANGUAGES } from '../../../public/i18n.js';
import { language, locale } from '../../../public/i18n.js';
const KM_MONTHS = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];
const KM_DAYS = ['អាទិត្យ', 'ច័ន្ទ', 'អង្គារ', 'ពុធ', 'ព្រហស្បតិ៍', 'សុក្រ', 'សៅរ៍'], KM_LETTERS = ['អា', 'ច', 'អ', 'ព', 'ព្រ', 'សុ', 'ស'];
// Chromium ships no Khmer dates and falls back to English ones, so Khmer dates are put together here.
export function dateText(date: Date, options: Intl.DateTimeFormatOptions) {
  if (language() !== 'km') return date.toLocaleString(locale(), options);
  const day = options.weekday === 'narrow' ? KM_LETTERS[date.getDay()] : options.weekday ? `ថ្ងៃ${KM_DAYS[date.getDay()]}` : '';
  const time = options.hour ? date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
  return [day, options.day ? date.getDate() : '', options.month ? KM_MONTHS[date.getMonth()] : '', options.year ? date.getFullYear() : '', time].filter(Boolean).join(' ');
}
/** Only the day, short: Mon, 월, ច័ន្ទ. 0 is Sunday. */
export const dayName = (day: number) => language() === 'km' ? KM_DAYS[day] || '' : dateText(new Date(2024, 0, 7 + day), { weekday: 'short' });
// "3 December" or "3 December 2026".
export const longDay = (value: string | number, year = true) => {
  const day = new Date(value), form: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}) };
  return language() === 'en' ? day.toLocaleDateString('en-GB', form) : dateText(day, form);
};
// The same for a list of names: without Khmer, Intl.ListFormat would put an English "and" between them.
export const nameList = (list: string[]) => language() !== 'km' ? new Intl.ListFormat(locale(), { type: 'conjunction' }).format(list) : list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} និង ${list.at(-1)}`;
// An agent's status comes from the server in English (src/specialists.js); this shows it in the chosen language.
import { t as tr, t } from '../../../public/i18n.js';
export const statusText = (label?: string) => !label ? '' : label.startsWith('Working on ') ? tr`Works on ${label.slice(11)}` : label === 'Replying…' ? t('Replying…') : label === 'Replying in a room…' ? t('Replying in a room…') : label === 'Watching 1 agent' ? t('Watching 1 agent') : /^Watching \d+ agents$/.test(label) ? t`Watching ${label.split(' ')[1]} agents` : tr(label);
// What a chat waits on comes from the server in English (src/waits.js label: "CI run 123", "process 42", "file out.txt"); its kind word is translated too, so no language shows half of it in English.
export const waitText = (wait?: string) => { const [, kind, rest] = /^(CI run|process|file) (.+)$/.exec(String(wait || '')) || []; const what = kind === 'CI run' ? t`CI run ${rest}` : kind === 'process' ? t`process ${rest}` : kind === 'file' ? t`file ${rest}` : String(wait || ''); return t`Waiting on ${what}`; };
