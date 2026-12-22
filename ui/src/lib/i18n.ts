// The one catalog for both looks: public/i18n.js loads /i18n/<code>.json before the first screen.
export { t, language, locale, setLanguage, LANGUAGES } from '../../../public/i18n.js';
// An agent's status comes from the server in English (src/specialists.js); this shows it in the chosen language.
import { t as tr, t } from '../../../public/i18n.js';
export const statusText = (label?: string) => !label ? '' : label.startsWith('Working on ') ? tr`Works on ${label.slice(11)}` : label === 'Replying…' ? t('Replying…') : label === 'Replying in a room…' ? t('Replying in a room…') : tr(label);
// What a chat waits on comes from the server in English (src/waits.js label: "CI run 123", "process 42", "file out.txt"); its kind word is translated too, so no language shows half of it in English.
export const waitText = (wait?: string) => { const [, kind, rest] = /^(CI run|process|file) (.+)$/.exec(String(wait || '')) || []; const what = kind === 'CI run' ? t`CI run ${rest}` : kind === 'process' ? t`process ${rest}` : kind === 'file' ? t`file ${rest}` : String(wait || ''); return t`Waiting on ${what}`; };
