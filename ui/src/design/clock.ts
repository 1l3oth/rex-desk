// A time as a person writes and reads it. What is kept is always like 22:00.
const EN = 'en-US';
const pad = (value: number) => String(value).padStart(2, '0');
const parts = (value: string) => value.split(':').map(Number) as [number, number];
const words = (value: string, place: string, options: Intl.DateTimeFormatOptions) => {
  const [hour, minute] = parts(value);
  return new Date(Date.UTC(2000, 0, 1, hour || 0, minute || 0)).toLocaleTimeString(place, { ...options, timeZone: 'UTC' }).replace(/\s/g, ' ');
};
/** 22:00 as the picked language writes it: 10:00 PM, 오후 10:00. */
export const timeText = (value: string, place = EN) => words(value, place, { hour: '2-digit', minute: '2-digit' });
/** The same in a sentence: 9:00 AM, 오전 9:00. */
export const saidTime = (value: string, place = EN) => words(value, place, { hour: 'numeric', minute: '2-digit' });
/** Only the hour: 10 PM, 오후 10시. */
export const hourText = (hour: number, place = EN) => words(`${hour}:00`, place, { hour: 'numeric' });
export const timeOf = (hour: number, minute: number) => `${pad(hour)}:${pad(minute)}`;
export const hourOf = (value: string) => parts(value)[0] || 0;
export const minuteOf = (value: string) => parts(value)[1] || 0;

const MORNING = /오전|a\.?\s?m\.?|a$/, EVENING = /오후|p\.?\s?m\.?|p$/;
const NUMBERS = /^(\d{1,2})(?:\s*[:.시h]\s*(\d{1,2})?|\s*(\d{2}))?$/;
/** What was typed ("10pm", "22", "2230", "오후 10시 30분") as 22:30, or nothing when it is no time. Without a half of the day, 1 to 12 stays in the half of `before`. */
export function readTime(typed: string, before: string): string | null {
  const text = typed.replace(/[០-៩]/g, digit => String(digit.charCodeAt(0) - 0x17e0)).toLowerCase().trim();
  const morning = MORNING.test(text), evening = EVENING.test(text); if (morning && evening) return null;
  const found = NUMBERS.exec(text.replace(MORNING, '').replace(EVENING, '').replace('분', '').trim()); if (!found) return null;
  const hour = Number(found[1]), minute = Number(found[2] || found[3] || 0); if (hour > 23 || minute > 59) return null;
  if (hour === 0 || hour > 12) return morning && hour > 12 ? null : timeOf(hour, minute);
  if (!morning && !evening && found[1].startsWith('0')) return timeOf(hour, minute);
  const late = evening || (!morning && hourOf(before) >= 12);
  return timeOf((hour % 12) + (late ? 12 : 0), minute);
}
/** One hour or minute on, round the clock. The hour stays when the minutes go round. */
export const stepTime = (value: string, unit: 'hour' | 'minute', by: number) => unit === 'hour'
  ? timeOf((hourOf(value) + by + 24) % 24, minuteOf(value)) : timeOf(hourOf(value), (minuteOf(value) + by + 60) % 60);
/** Where the hour and the minutes stand in the written time. */
export function spanOf(text: string, unit: 'hour' | 'minute'): [number, number] {
  const colon = text.indexOf(':'), hour = text.search(/\d/);
  return unit === 'hour' ? [hour, colon] : [colon + 1, colon + 3];
}
/** Every five minutes, and the one that is set. */
export const minutesAround = (value: string) => [...new Set([...Array.from({ length: 12 }, (_, index) => index * 5), minuteOf(value)])].sort((one, other) => one - other);
