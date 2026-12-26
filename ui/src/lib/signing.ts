import { api, ApiError } from './api';
import { t } from './i18n';

// The account's own settings for signing in (src/signing.js). They answer in the app window only.
export const signing = <Answer = Record<string, unknown>>(name: string, data: unknown = {}) => api<Answer>(`/signing/${name}`, { method: 'POST', data });

// The account server's no, in words.
export function inWords(error: unknown): string {
  const { code, left, retryAfter = 60 } = error instanceof ApiError ? error.told : {};
  if (code === 'wrong') return `${t('That code is not right.')}${left ? ` ${left === 1 ? t('1 try left.') : t`${left} tries left.`}` : ''}`;
  if (code === 'wait') return t`Try again in ${Math.ceil(retryAfter / 60)} min`;
  if (code === 'signed_out') return t('Your sign-in ended. Sign in again.');
  return code === 'unreached' || code === 'here_only' || !code ? (error as Error).message : t('That did not work. Try again in a minute.');
}
