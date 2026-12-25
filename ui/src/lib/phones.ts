import { t } from './i18n';
import { api } from './api';
import type { PhoneAsk } from './task-types';

// A new phone at the door: the same words and the same answer in the window that opens by itself, in Needs you and in Devices.
export const digits = (code = '') => `${code.slice(0, 3)} ${code.slice(3)}`;
export function phoneLine({ name, createdAt = '' }: PhoneAsk) {
  const minutes = Math.floor((Date.now() - Date.parse(createdAt)) / 60000);
  return `${name}, ${minutes >= 1 ? t`${minutes} min ago` : t('just now')}`;
}
export const answerPhone = ({ id, code }: PhoneAsk, yes: boolean) => api('/phone-relay', { method: 'POST', data: yes ? { action: 'approve', device: id, code } : { action: 'deny', device: id } });
