// The one catalog for both looks: public/i18n.js loads /i18n/<code>.json before the first screen.
export { t, language, locale, setLanguage, LANGUAGES } from '../../../public/i18n.js';
// An agent's status comes from the server in English (src/specialists.js); this shows it in the chosen language.
import { t as tr } from '../../../public/i18n.js';
export const statusText = (label?: string) => !label ? '' : label.startsWith('Working on ') ? tr`Works on ${label.slice(11)}` : tr(label);
