import { t } from './i18n.js';
import { netStage } from './chat-net.js';
// The Experimental page: things still being tried out. Today it holds the A2A (Connect another AI) view, moved here from
// its own rail button and marked experimental. The Playbook has its own page, so there is no Playbook tab here.
const icon = (paths, size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
// A lab flask: experimental.
export const EXP_ICON = icon('<path d="M9 3h6M10 3v6.2L4.8 18a2 2 0 0 0 1.8 3h10.8a2 2 0 0 0 1.8-3L14 9.2V3"/><path d="M8.2 14h7.6"/>');

export function expStage(ctx) {
  const net = netStage(ctx);
  return { title: t('Experimental'), meta: t`Connect another AI`, top: true, feed: net.feed,
    actions: `<span class="exp-flag">${t`Experimental`}</span>${net.actions || ''}` };
}
