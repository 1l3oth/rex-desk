import { saidTime } from '../design/clock';
import { dateText, language, locale } from './i18n';
import { clockIn, localZone } from '../../../public/schedule-rule.js';

/** A moment in a sentence: "Fri 7:00 AM", "Dec 31, 4:00 PM", or only "4:00 PM" without options. zone: whose clock it is, this computer's when left out. */
export function momentText(at: string | number | Date, options: Intl.DateTimeFormatOptions = {}, zone = localZone()) {
  const ms = new Date(at).getTime(); if (Number.isNaN(ms)) return '';
  const { date, time } = clockIn(ms, zone), said = saidTime(time, locale());
  if (!Object.keys(options).length) return said;
  return `${dateText(new Date(`${date}T12:00:00`), options)}${language() === 'en' && options.day ? ',' : ''} ${said}`;
}
