import { isCountry, nth, takesAn } from '../../../../src/share-words.js';
import { locale, t } from '../../lib/i18n.ts';

export type Visitor = { device: string; country: string };
// Many browsers know no names in Khmer and would take the language of the computer: English then, and our own word for Cambodia.
const countryOf = (code: string) => {
  if (code === 'KH') return t('Cambodia');
  try { return new Intl.DisplayNames([locale(), 'en'], { type: 'region' }).of(code) || code; } catch { return ''; }
};
/** "Phone in Cambodia". */
export function someone({ device, country }: Visitor) {
  const place = isCountry(country) ? countryOf(country) : '';
  if (device === 'laptop') return place ? t`Laptop in ${place}` : t('A laptop');
  if (device === 'tablet') return place ? t`Tablet in ${place}` : t('A tablet');
  return place ? t`Phone in ${place}` : t('A phone');
}
/** "A 6th person wants in". */
export function wantsIn(number: number) {
  const which = locale().startsWith('en') ? nth(number) : String(number);
  return takesAn(number) ? t`An ${which} person wants in` : t`A ${which} person wants in`;
}
