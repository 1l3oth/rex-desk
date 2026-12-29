import { nameList, t } from '../lib/i18n';

// What a widget may control, in the person's words. The names are those of src/widgets.js.
const CONTROLS: Record<string, () => string> = {
  quiet: () => t('Do not disturb'), volume: () => t('the volume'), mute: () => t('the sound'), media: () => t('music and videos'),
  dark_mode: () => t('dark mode'), battery_saver: () => t('battery saver'), wifi: () => t('Wi-Fi'), bluetooth: () => t('Bluetooth'),
};
export const controls = (names: string[]) => nameList(names.map(name => CONTROLS[name]?.() || name));
