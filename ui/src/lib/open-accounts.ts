import { t } from './i18n';
import { useUi } from './ui-store';

// The accounts dialog loads on first use; a chunk that fails to load (a phone on a weak line) says so instead of doing nothing.
export const openAccounts = () => import('../components/accounts').then(module => module.accountsDialog()).catch(() => useUi.getState().say(t('AI usage could not open. Check the connection and try again.'), true));
