/* eslint-disable @typescript-eslint/no-explicit-any */
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { ALIAS, PARTS, SAVE_PARTS, StContext, api, refresh, snapNow, toast, useSettings, type St } from './ctx';
import { Chev, StIcon, Svg } from './bits';
import { runSettingsTour } from './tour';

const SECTIONS: [string, () => string, () => string][] = [
  ['general', () => t('General'), () => t('Name, language, look')],
  ['notify', () => t('Notifications'), () => t('Pop-ups, sound, quiet hours')],
  ['voice', () => t('Voice and control'), () => t('Voice typing, speech, computer control')],
  ['ai', () => t('AI'), () => t('Accounts, models, local AI')],
  ['agents', () => t('Agents'), () => t('How many, mode, branches')],
  ['projects', () => t('Projects'), () => t('Repositories and test sign-ins')],
  ['connectors', () => t('Connectors'), () => t('Task apps, chat, code and docs')],
  ['backup', () => t('Account and backup'), () => t('Plan, cloud copy, devices')],
  ['storage', () => t('Storage'), () => t('Space used and folders')],
  ['about', () => t('About'), () => t('Version and updates')],
];
const GROUPS: [() => string, string[]][] = [
  [() => t('You'), ['general', 'notify', 'voice']],
  [() => t('Agents'), ['ai', 'agents']],
  [() => t('Work'), ['projects', 'connectors']],
  [() => t('This computer'), ['backup', 'storage', 'about']],
];
const ICON_OF: Record<string, string> = { ai: 'tools', connectors: 'sources' };
const TABS: Record<string, ComponentType> = {
  general: lazy(() => import('./tab-general')), notify: lazy(() => import('./tab-notify')), voice: lazy(() => import('./tab-voice')),
  ai: lazy(() => import('./tab-ai')), agents: lazy(() => import('./tab-agents')), projects: lazy(() => import('./tab-projects')),
  connectors: lazy(() => import('./tab-connectors')), backup: lazy(() => import('./tab-backup')), storage: lazy(() => import('./tab-storage')),
  about: lazy(() => import('./tab-about')),
};
// Pages inside a tab. The tab's own row opens one with put({ page }), and "back" there closes it.
const PAGES: Record<string, ComponentType> = { 'backup/signing': lazy(() => import('./signing')), 'backup/lock': lazy(() => import('./lock')) };

export function SettingsDialog({ section: asked, onClose, open }: { section: string; onClose: () => void; open: (type: string, id?: string) => void }) {
  const { data: snap } = useSnapshot();
  const backRef = useRef<HTMLDivElement>(null);
  const { section, list, drawn, set } = useSettings(), page = useSettings(state => PAGES[`${state.section}/${state.extra.page}`] ? String(state.extra.page) : '');
  const local = useRef<Record<string, any>>({}).current;
  const hooks = useRef<St['hooks']>({}).current;
  const timers = useRef({ auto: 0, pending: false, chain: Promise.resolve() as Promise<unknown> });

  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const phone = window.matchMedia('(max-width:760px)').matches;
    const id = ALIAS[asked] || asked;
    const first = PARTS[id] ? id : 'general';
    set({ section: first, list: phone && first === 'general', extra: { page: asked }, drawn: 0 }); setReady(true);
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps

  const st: St = useMemo(() => {
    const back = () => backRef.current;
    const has = (part: string) => (PARTS[useSettings.getState().section] || []).includes(part);
    const config = () => ({ ...(snapNow().config || {}), ...local });
    const values = () => Object.fromEntries([...(back()?.querySelectorAll<HTMLInputElement>('[name]') || [])].filter(el => el.type !== 'checkbox' || el.name === 'schedule.days').map(el => [el.name, el.value]));
    const checked = (name: string) => Boolean(back()?.querySelector<HTMLInputElement>(`[name="${name}"]`)?.checked);
    const there = (name: string) => Boolean(back()?.querySelector(`[name="${name}"]`));
    const collect = () => {
      if (!back()) return { autostart: null };
      const base = JSON.parse(JSON.stringify(config())), v: Record<string, string> = values(), next: any = { ...base };
      let autostart: boolean | null = null;
      if (has('general')) { next.name = v.name; (window as any).rexTheme?.set(v.theme); autostart = there('autostart') ? checked('autostart') : null; }
      if (has('agents')) Object.assign(next, { defaultMode: v.defaultMode, reportToOrbit: there('reportToOrbit') ? checked('reportToOrbit') : Boolean(base.reportToOrbit), saver: checked('saver'), showChanges: checked('showChanges'), showTaskProgress: checked('showTaskProgress'), handoffTokens: Number(v.handoffTokens ?? base.handoffTokens ?? 200000), clonesPerAgent: Number(v.clonesPerAgent ?? base.clonesPerAgent ?? 3), clonesOnComputer: Number(v.clonesOnComputer ?? base.clonesOnComputer ?? 5), autonomy: checked('autonomy'), agentBrowser: v.agentBrowser || base.agentBrowser || 'obscura', agentReach: Object.fromEntries(['youtube', 'github', 'reddit', 'web'].map(id => [id, there(`reach.${id}`) ? checked(`reach.${id}`) : (base.agentReach || {})[id] !== false])) });
      const model = back()?.querySelector<HTMLInputElement>('#st-model');
      if (has('accounts') && model) next.models = { ...base.models, [base.provider || 'claude']: model.value };
      if (has('projects') && there('branchPrefix')) next.branchPrefix = v.branchPrefix;
      if (has('projects')) next.repositories = (base.repositories || []).map((repo: any, index: number) => ({ ...repo, ...Object.fromEntries(['baseBranch', 'targetBranch', 'setupCommand', 'devCommand', 'testCommand', 'workFolder', 'push'].map(key => [key, v[`repo.${index}.${key}`] ?? repo[key]])) }));
      if (has('voice')) next.control = { ...base.control, enabled: checked('control.enabled'), confirm: checked('control.confirm'), agents: checked('control.agents'), language: v['control.language'] };
      const schedule0 = base.schedule || {};
      if (has('schedule') && there('schedule.enabled')) next.schedule = { enabled: checked('schedule.enabled'), time: v['schedule.time'], maxRuns: Number(v['schedule.maxRuns']), fix: there('schedule.fix') ? checked('schedule.fix') : schedule0.fix !== false, days: [...(back()?.querySelectorAll<HTMLInputElement>('[name="schedule.days"]:checked') || [])].map(box => Number(box.value)) };
      if (has('sources')) { const sources = hooks.sources?.(config()); if (sources) next.sources = sources; if (v.syncMinutes != null) next.syncMinutes = Number(v.syncMinutes); }
      if (has('signins')) { const accounts = hooks.signins?.(); if (accounts) next.testAccounts = accounts.filter((account: any) => account.username.trim()); }
      const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(base[key])));
      Object.assign(local, JSON.parse(JSON.stringify(patch)));
      return { autostart };
    };
    const send = async ({ autostart }: { autostart: boolean | null }, quiet: boolean) => {
      if (autostart !== null) await api('/autostart', { method: 'POST', data: { enabled: autostart } }).catch(() => {});
      const sent = JSON.parse(JSON.stringify(local));
      if (Object.keys(sent).length) {
        await api('/config', { method: 'PUT', data: { ...(snapNow().config || {}), ...sent } });
        await refresh();
        for (const [key, value] of Object.entries(sent)) if (JSON.stringify(local[key]) === JSON.stringify(value)) delete local[key];
      } else await refresh();
      if (quiet) return;
      toast(t('Saved.')); useSettings.getState().draw();
    };
    const save = (quiet = false) => {
      const job = collect();
      const run = timers.current.chain.then(() => send(job, quiet));
      timers.current.chain = run.catch(() => {});
      return run;
    };
    const flush = () => { const tm = timers.current; if (!tm.pending) return; clearTimeout(tm.auto); tm.pending = false; save(true).catch(error => toast(error.message, true)); };
    const go = (requested: string) => {
      const id = ALIAS[requested] || requested; if (!PARTS[id]) return;
      flush(); set({ section: id, list: false }); useSettings.getState().put({ page: requested }); useSettings.getState().draw();
      requestAnimationFrame(() => back()?.querySelector('[data-st-panel]')?.scrollTo({ top: 0 }));
      if (['signins', 'schedule', 'localai', 'devices', 'folders'].includes(requested)) {
        let tries = 0; const look = () => { const mark = back()?.querySelector(`[data-st-part-${requested}]`); if (mark) mark.scrollIntoView({ block: 'start' }); else if (++tries < 40) setTimeout(look, 60); };
        setTimeout(look, 0);
      }
    };
    const close = () => { flush(); onClose(); };
    return { snap, config, local, hooks, back, has, save, flush, go, close, open: (type: string, id?: string) => { flush(); onClose(); open(type, id); } };
  }, [snap]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const back = backRef.current; if (!back) return;
    const ownSave = (el: Element) => el.matches?.('[data-st-part],[data-st-rule],[data-st-tts],[data-st-voice],[data-st-fish-key],[data-nt-pref],[data-cn-report],[data-cn-field],[data-tr],[data-sto]') || el.closest?.('[data-st-fish],[data-own-save]');
    const autoSave = (event: Event) => {
      const el = event.target as HTMLInputElement, tm = timers.current;
      if (!el.matches?.('input,select,textarea') || !el.closest('[data-st-panel]') || ownSave(el) || !PARTS[useSettings.getState().section].some(part => SAVE_PARTS.includes(part))) return;
      clearTimeout(tm.auto); tm.pending = true;
      tm.auto = window.setTimeout(() => { tm.pending = false; if (back.isConnected) st.save(true).catch(error => toast(error.message, true)); }, event.type === 'input' ? 700 : 150);
    };
    const typed = (event: Event) => { if ((event.target as Element).matches?.('input:not([type=checkbox],[type=radio],[type=range]),textarea')) autoSave(event); };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.body.classList.contains('driver-active') && !document.querySelector('.pop')) { st.close(); return; }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      // Arrow keys move through the sections list and through each set of choices; the choice follows, as in a native settings window.
      const target = event.target as HTMLElement;
      const inNav = target.closest('.st-nav') && target.matches('button'), radio = target.matches('[role=radio]') ? target.closest('[role=radiogroup]') : null;
      if (!inNav && !radio) return;
      const back = event.key === 'ArrowUp' || (radio && event.key === 'ArrowLeft'), ahead = event.key === 'ArrowDown' || (radio && event.key === 'ArrowRight');
      if (!back && !ahead && event.key !== 'Home' && event.key !== 'End') return;
      const list = [...(radio || target.closest('.st-nav')!).querySelectorAll<HTMLElement>(radio ? '[role=radio]' : 'button[data-st-section], button[data-st-go]')].filter(item => item.offsetParent !== null);
      const at = list.indexOf(target); if (at < 0) return;
      const next = event.key === 'Home' ? list[0] : event.key === 'End' ? list.at(-1)! : list[(at + (back ? -1 : 1) + list.length) % list.length];
      event.preventDefault(); next.focus();
      if (radio || next.dataset.stSection) next.click();
    };
    // A number out of range is put right in the box when you leave it, so the box shows what is saved.
    const fit = (event: Event) => {
      const el = event.target as HTMLInputElement; if (!el.matches?.('input[type=number]')) return;
      const min = el.min === '' ? -Infinity : Number(el.min), max = el.max === '' ? Infinity : Number(el.max), whole = !el.step || Number.isInteger(Number(el.step));
      const typed = Number(el.value), fallback = Number.isFinite(min) ? min : null;
      const value = el.value === '' || !Number.isFinite(typed) ? fallback : Math.min(max, Math.max(min, whole ? Math.round(typed) : typed));
      if (value !== null && String(value) !== el.value) el.value = String(value);
    };
    back.addEventListener('input', typed); back.addEventListener('change', fit, true); back.addEventListener('change', autoSave); back.addEventListener('keydown', key);
    return () => { back.removeEventListener('input', typed); back.removeEventListener('change', fit, true); back.removeEventListener('change', autoSave); back.removeEventListener('keydown', key); };
  }, [st, ready]);
  // Leaving by the Back button still saves what was just typed: a layout cleanup runs while the fields are still on the page.
  useLayoutEffect(() => () => { st.flush(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A redraw keeps the scroll place of the section and of the sections list.
  const scroll = useRef({ section: '', panel: 0, nav: 0 });
  useLayoutEffect(() => {
    const back = backRef.current, panel = back?.querySelector('.st-panel'), nav = back?.querySelector('.st-nav');
    if (!back) return;
    if (scroll.current.section === `${section}/${page}` && panel && scroll.current.panel) panel.scrollTop = scroll.current.panel;
    if (nav && scroll.current.nav) nav.scrollTop = scroll.current.nav;
    back.dataset.section = section;
    return () => { scroll.current = { section: `${section}/${page}`, panel: panel?.scrollTop || 0, nav: nav?.scrollTop || 0 }; };
  });
  useEffect(() => { backRef.current?.querySelector<HTMLElement>('.st-nav button.on')?.focus(); }, [ready]);
  // Closing Settings gives the keyboard back to where it was, or to the account button that opens Settings, never to the bare page.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    return () => { setTimeout(() => { const place = opener?.isConnected ? opener : document.querySelector<HTMLElement>('.pf-trigger') || document.querySelector<HTMLElement>('.composer textarea'); place?.focus(); }, 0); };
  }, []);

  if (!snap || !ready) return null;
  const title = SECTIONS.find(([id]) => id === section)?.[1]() || '';
  const Tab = PAGES[`${section}/${page}`] || TABS[section] || TABS.general;
  const showTour = (options: { section?: string; all?: boolean }) => runSettingsTour(async (id: string) => { st.go(id); await new Promise(resolve => setTimeout(resolve, 250)); }, options);
  const onClick = (event: React.MouseEvent) => {
    const target = event.target as HTMLElement;
    if (target === backRef.current || target.closest('[data-st-close]')) { st.close(); return; }
    if (target.closest('[data-st-back]')) { st.flush(); set({ list: true }); return; }
    const sectionLink = target.closest<HTMLElement>('[data-st-section]'); if (sectionLink) { st.go(sectionLink.dataset.stSection!); return; }
    const show = target.closest<HTMLElement>('[data-st-show]'); if (show) { void showTour({ section: show.dataset.stShow }); return; }
    if (target.closest('[data-st-show-all]')) { void showTour({ all: true }); return; }
    const go = target.closest<HTMLElement>('[data-st-go]'); if (go) { st.open(go.dataset.stGo!); return; }
    const copy = target.closest<HTMLElement>('[data-st-copy-path]'); if (copy) { void navigator.clipboard.writeText(copy.dataset.stCopyPath!).then(() => toast(t('Copied.'))); return; }
  };
  return createPortal(
    <StContext.Provider value={st}>
      <div ref={backRef} className="dialog-back settings" onClick={onClick}>
        <form data-feature="settings" className={`settings-pop${list ? ' st-listing' : ' st-open'}`} aria-label={t('Settings')} onSubmit={event => event.preventDefault()}>
          <nav className="st-nav">
            <div className="st-navhead"><h1>{t('Settings')}</h1><button type="button" className="st-done" data-st-close>{t('Done')}</button></div>
            <button type="button" className="st-guide-btn" data-st-show-all><Svg size={16} inner={'<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>'} />{t('Take the tour')}</button>
            {GROUPS.map(([group, ids]) => (
              <div className="st-group" role="group" aria-label={group()} key={ids[0]}><span className="st-glabel" aria-hidden="true">{group()}</span>
                {ids.map(id => { const [, label, hint] = SECTIONS.find(([key]) => key === id)!; return <button type="button" key={id} className={section === id && !list ? 'on' : ''} data-st-section={id}><StIcon id={ICON_OF[id] || id} /><span className="st-nl"><b>{label()}</b><small>{hint()}</small></span><Chev /></button>; })}
              </div>
            ))}
            <div className="st-group"><button type="button" data-st-go="devices" data-st-section-link><StIcon id="devices" /><span className="st-nl"><b>{t('Devices')}</b></span></button></div>
          </nav>
          <div className="st-body">
            <div className="st-mhead"><button type="button" className="st-back" data-st-back aria-label={t('Back to Settings')}><Svg size={24} width={2.4} inner={'<path d="M15 5l-7 7 7 7"/>'} /><span>{t('Settings')}</span></button><b>{title}</b></div>
            <div className="st-panel" data-st-panel key={`${section}/${page}:${drawn}`}><Suspense fallback={null}><Tab /></Suspense></div>
          </div>
          <button type="button" className="st-x" data-st-close aria-label={t('Close settings')}>×</button>
        </form>
      </div>
    </StContext.Provider>,
    document.body,
  );
}
