import { t } from '../lib/i18n';
import type { Made, Size } from './types';

// The widgets that come with Rex Desk, for "Add widget": they run there as they are, and who takes one gets a copy (src/ready-widgets.js).
type Ready = Made & { size: Size; pc: boolean };
const one = (id: string, ready: string, title: string, wants: string[], more: { does?: string[]; size?: Size; pc?: boolean } = {}): Ready => (
  {
    id, ready, title, wants, does: more.does || [], size: more.size || 'm', pc: more.pc || false, agentId: '', createdAt: '', changedAt: '2026-12-30T00:00:00.000Z', bytes: 0, allowed: [],
  }
);
export const readyWidgets = (): Ready[] => [
  one('w-00000001', 'battery', t('Battery'), ['battery'], { pc: true }), one('w-00000005', 'tokens', t('Tokens'), ['tokens']),
  one('w-00000002', 'focus', t('Focus mode'), ['quiet'], { does: ['quiet'], pc: true }),
  one('w-00000003', 'radios', t('Wi-Fi and Bluetooth'), ['radios'], { does: ['wifi', 'bluetooth'], pc: true }), one('w-00000004', 'tasks', t('Weekly tasks'), ['tasks']),
];
