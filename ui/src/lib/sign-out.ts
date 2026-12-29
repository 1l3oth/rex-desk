import { askConfirm } from '../components/files/confirm';
import { api } from './api';
import { t } from './i18n';
import { forgetDesk } from './last-desk';
import { stopsToo } from './terminals';
import { signOutPhone } from './webpush';

/** Signs this computer out, after one question that also says what of the person's own still runs. */
export async function signOutHere() {
  const question = [t('Sign out of Rex Desk on this computer? Running agents of this account stop.'), stopsToo()].filter(Boolean).join('\n\n');
  if (!await askConfirm(question, { ok: t('Sign out'), keep: t('Stay signed in') })) return;
  await signOutPhone(api); await api('/auth/logout', { method: 'POST', data: {} }); await forgetDesk(); location.href = '/signin';
}
