import { dateText, locale, t } from './i18n';
import { api } from './api';
import type { ComputerAsk, PhoneAsk } from './task-types';

// A new phone at the door: the same words and the same answer in the window that opens by itself, in Needs you and in Devices.
export const digits = (code = '') => `${code.slice(0, 3)} ${code.slice(3)}`;
// The server says "Phnom Penh, KH": the city, or the country when that is all it knows.
export function placeName(place = '') {
  const parts = place.split(', '), country = /^[A-Z]{2}$/.test(parts.at(-1) || '') ? parts.pop() : '';
  if (parts.length) return parts.join(', ');
  try { return (country && new Intl.DisplayNames([locale()], { type: 'region' }).of(country)) || ''; } catch { return ''; }
}
export function phoneLine({ name, place, createdAt = '', known, since }: Pick<PhoneAsk, 'name' | 'place' | 'createdAt' | 'known' | 'since'>) {
  const near = placeName(place), who = [name, near && t`near ${near}`].filter(Boolean).join(', ');
  if (known) return since ? t`${who}, in use here since ${dateText(new Date(since), { month: 'short', day: 'numeric' })}` : t`${who}, in use here before`;
  const minutes = Math.floor((Date.now() - Date.parse(createdAt)) / 60000);
  return `${who}, ${minutes >= 1 ? t`${minutes} min ago` : t('just now')}`;
}
export const answerComputer = ({ id, number }: ComputerAsk, yes: boolean) => api('/lock/letIn', { method: 'POST', data: { id, number, yes } });
export const answerPhone = ({ id, code }: PhoneAsk, yes: boolean) => api('/phone-relay', { method: 'POST', data: yes ? { action: 'approve', device: id, code } : { action: 'deny', device: id } });
