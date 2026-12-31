// The words for somebody at the door of a shared page, in English: the notice on the desktop says them, the page says them in the person's language.
const DEVICE = { phone: 'Phone', tablet: 'Tablet', laptop: 'Laptop' }, ENDS = { one: 'st', two: 'nd', few: 'rd', other: 'th' };
/** 6 is "6th", 21 is "21st". */
export const nth = number => `${number}${ENDS[new Intl.PluralRules('en', { type: 'ordinal' }).select(number)]}`;
/** An 8th, an 11th, an 18th, an 80th; every other number up to 100 takes "a". */
export const takesAn = number => /^(8\d?|11|18)$/.test(String(number));
export const isCountry = code => /^[A-Z]{2}$/.test(code || '') && code !== 'XX';
export function knockWords({ nth: number, device, country }) {
  const place = isCountry(country) ? ` in ${new Intl.DisplayNames(['en'], { type: 'region' }).of(country)}` : '';
  return { title: `${takesAn(number) ? 'An' : 'A'} ${nth(number)} person wants in`, who: `${DEVICE[device] || DEVICE.phone}${place}` };
}
