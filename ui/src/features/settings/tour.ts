/* eslint-disable @typescript-eslint/no-explicit-any */
import { t } from '../../lib/i18n';

const MUTE = 'rex-desk-tour-mute';
let audio: HTMLAudioElement | null = null;
const muted = () => { try { return localStorage.getItem(MUTE) === '1'; } catch { return false; } };
const stop = () => { if (audio) { audio.pause(); audio = null; } };
const play = (id?: string) => { stop(); if (muted() || !id) return; audio = new Audio(`/guides/voice/${id}.m4a`); audio.play().catch(() => {}); };
const esc = (text: string) => String(text).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);
const around = (selector?: string) => () => {
  const panel = document.querySelector('.settings-pop'); if (!panel || !selector) return undefined;
  const found = selector.split(',').map(one => panel.querySelector(one.trim())).find(Boolean);
  const box = found ? found.closest('.st-check, .st-field, .st-repo, .st-folder, .st-tip, .st-tracker') || found : undefined;
  // Settings scrolls inside its own panel, so bring the control to the middle there, leaving room for the card under it.
  box?.scrollIntoView({ block: 'center' });
  return box as Element | undefined;
};
// driver.js and the tour steps are served by the desk itself and load only when a tour starts.
const load = (path: string) => import(/* @vite-ignore */ path);

export async function runSettingsTour(goSection: (id: string) => Promise<void>, { section, all = false }: { section?: string; all?: boolean } = {}) {
  const [{ driver }, { TOURS, ORDER, INTRO, OUTRO }] = await Promise.all([load('/vendor/driver/driver.js.mjs'), load('/guides/settings-tour-steps.js')]);
  const sections: string[] = all ? ORDER : [section!];
  let index = 0, next = false;
  const start = async () => {
    const id = sections[index]; await goSection(id);
    const nav = document.querySelector<HTMLElement>('.settings-pop .st-nav .on');
    const steps: any[] = TOURS[id].map((step: any, number: number) => ({ ...step, element: number === 0 ? (nav && nav.offsetParent ? nav : around('h2')) : around(step.target) }));
    if (all && index === 0) steps.unshift({ ...INTRO, element: undefined });
    if (all && index === sections.length - 1) steps.push({ ...OUTRO, element: around(OUTRO.target) });
    const last = index === sections.length - 1;
    next = false;
    const tour = driver({
      steps: steps.map(step => ({ element: step.element, popover: { description: `<p class="rt-km" lang="km">${esc(step.km)}</p><p class="rt-en">${esc(step.en)}</p>`, side: step.element === nav ? 'right' : 'bottom', align: step.element === nav ? 'center' : 'start' }, voice: step.id })),
      popoverClass: 'rex-tour', overlayColor: '#05070c', overlayOpacity: 0.6, stagePadding: 6, stageRadius: 12, smoothScroll: true, allowClose: true,
      showProgress: true, progressText: all ? t`Part ${index + 1} of ${sections.length} · {{current}}/{{total}}` : '{{current}} of {{total}}',
      nextBtnText: t('Next'), prevBtnText: t('Back'), doneBtnText: all && !last ? t('Next feature') : t('Done'),
      onHighlighted: (_element: unknown, step: any) => play(step.voice),
      onPopoverRender: (popover: any) => {
        const sound = document.createElement('button'); sound.type = 'button'; sound.className = 'rt-sound';
        const label = () => { sound.textContent = muted() ? t('Voice off') : t('Voice on'); sound.setAttribute('aria-pressed', String(!muted())); };
        label(); sound.addEventListener('click', () => { try { localStorage.setItem(MUTE, muted() ? '0' : '1'); } catch { /* private window */ } label(); if (muted()) stop(); else play(tour.getActiveStep()?.voice); });
        popover.footerButtons.prepend(sound);
      },
      onNextClick: () => { if (tour.isLastStep()) { next = true; tour.destroy(); } else tour.moveNext(); },
      onDestroyed: () => { stop(); if (next && all && !last) { index += 1; void start(); } },
    });
    tour.drive();
  };
  await start();
}
