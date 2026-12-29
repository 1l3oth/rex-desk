import { useState, useSyncExternalStore } from 'react';
import { t } from '../lib/i18n';
import { api } from '../lib/api';
import { useSnapshot } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { cardState, failedText, installUpdate, manualHint, noteItems, putOff, revealInstaller, revealNote, updateLater, updateWhenIdle, watchCard, who, type Update } from '../lib/update';

// The update card at the bottom corner: a new version downloading, ready, waiting for room, or one that did not install.
const SHOWN = 4;
const ICON = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11" /><path d="m7.5 10.5 4.5 4.5 4.5-4.5" /><path d="M5 19h14" /></svg>;
const CLOSE = <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>;
const run = (job: () => unknown) => void Promise.resolve().then(job).catch((error: Error) => useUi.getState().say(error.message, true));
const mb = (bytes: number) => (bytes / 1048576).toFixed(1);

function Boot() {
  return (
    <div className="boot"><svg className="boot-mark" viewBox="0 0 64 64" width="44" height="44" aria-hidden="true"><defs><linearGradient id="rex-mark-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#5a97ff" /><stop offset="1" stopColor="#3a72e8" /></linearGradient></defs><rect x="2" y="2" width="60" height="60" rx="14" fill="url(#rex-mark-g)" /><g fill="#fff"><rect x="16" y="16" width="14" height="14" rx="3" /><rect x="34" y="16" width="14" height="14" rx="3" /><rect x="16" y="34" width="14" height="14" rx="3" /><rect x="34" y="34" width="14" height="14" rx="3" opacity=".47" /></g></svg>
      <span>{t`Updating Rex Desk. It reopens by itself in about a minute.`}</span><i className="boot-bar" /></div>
  );
}

const SHIELD = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Z" /><path d="M12 8v4" /><path d="M12 16h.01" /></svg>;

// Security software stopped the installer: no progress bar, only what the person can do about it.
function Blocked({ update, version, later }: { update: Update; version: string; later: () => void }) {
  const card = useSyncExternalStore(watchCard, cardState);
  return (
    <aside data-feature="update-card" id="update-card" role="region" aria-labelledby="update-card-title" data-version={version} data-blocked="true">
      <header className="uc-head"><span className="uc-mark uc-mark-warn">{SHIELD}</span><div className="uc-title"><h2 id="update-card-title">{t`This computer blocked the update`}</h2><p className="uc-meta">{update.current ? t`Rex Desk ${version} was not installed · you still have ${update.current}` : t`Rex Desk ${version} was not installed`}</p></div>
        <button type="button" className="uc-close" onClick={later} aria-label={t`Remind me later`}>{CLOSE}</button></header>
      <p className="uc-lead">{t`Security software on this computer stopped the installer. Nothing was changed.`}</p>
      <ol className="uc-steps">
        <li>{t`Press Show installer and open it. If Windows or your antivirus asks, choose Run anyway or Allow.`}</li>
        <li>{t`If it still does not open, right-click it and choose Run as administrator.`}</li>
        <li>{t`On a work computer, send the installer to your IT team and ask them to allow Rex Desk.`}</li>
      </ol>
      <p className="uc-error" role="alert" hidden={!card.error || /security stopped the installer/.test(card.error)}>{card.error}</p>
      <footer className="uc-foot"><p className="uc-hint">{card.hint}</p><div className="uc-actions">
        <button type="button" className="btn quiet" onClick={later}>{t`Later`}</button>
        <button type="button" className="btn quiet" onClick={() => run(() => revealInstaller(api, { version, failed: update.installFailed }))}>{t`Show installer`}</button>
        {update.ready ? <button type="button" className="btn primary" disabled={card.installing} onClick={() => run(() => installUpdate(api))}>{card.installing ? t('Updating…') : t`Try again`}</button> : null}
      </div></footer>
    </aside>
  );
}

function Foot({ update, version, failed, later }: { update: Update; version: string; failed: boolean; later: () => void }) {
  const card = useSyncExternalStore(watchCard, cardState);
  const Later = <button type="button" className="btn quiet" onClick={later}>{t`Later`}</button>;
  if (failed && update.installFailed) {
    const broke = update.installFailed;
    return <footer className="uc-foot"><p className="uc-hint">{card.hint || (broke.helper ? manualHint(broke) : broke.installer ? t('Running the installer closes Rex Desk, so let working agents finish first.') : '')}</p>
      <div className="uc-actions">{Later}{broke.installer || broke.manual ? <button type="button" className="btn quiet" onClick={() => run(() => revealInstaller(api, { version, failed: broke }))}>{t`Install manually`}</button> : null}{update.ready ? <button type="button" className="btn primary" disabled={card.installing} onClick={() => run(() => installUpdate(api))}>{card.installing ? t('Updating…') : t`Try again`}</button> : null}</div></footer>;
  }
  if (!update.ready && !update.downloading) return <footer className="uc-foot"><p className="uc-hint">{t`It downloads by itself once there is room.`}</p><div className="uc-actions">{Later}</div></footer>;
  if (!update.ready && update.downloading) {
    const { received = 0, total = 0 } = update.downloading, share = total ? Math.min(100, Math.round(received / total * 100)) : 0;
    return <footer className="uc-foot uc-dl"><div className="uc-progress"><div className={`uc-bar${total ? '' : ' uc-bar-unknown'}`} role="progressbar" aria-label={t`Download`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}><i style={{ width: total ? `${share}%` : '30%' }} /></div>
      {total ? <span className="uc-pct">{share}%</span> : null}</div>
      <p className="uc-hint">{total ? t`${mb(received)} of ${mb(total)} MB` : t`${mb(received)} MB so far`}</p><div className="uc-actions">{Later}</div></footer>;
  }
  const busy = (update.busy || []).map(name => name === 'Your terminal' ? t('Your terminal') : name === 'This computer' ? t('This computer') : name), one = busy.length === 1;
  const manual = card.manual ? <button type="button" className="btn quiet" onClick={() => run(() => revealInstaller(api, { version, failed: update.installFailed }))}>{t('Install manually')}</button> : null;
  const now = <button type="button" className="btn primary" disabled={card.installing} onClick={() => run(() => installUpdate(api))}>{card.installing ? t('Updating…') : t`Update now`}</button>;
  const [hint, actions] = update.whenIdle && busy.length
    ? [<><span className="uc-wait" aria-hidden="true" />{one ? t`Installs by itself when ${who(busy)} finishes.` : t`Installs by itself when ${who(busy)} finish.`}</>, <button type="button" className="btn quiet" onClick={() => run(() => updateWhenIdle(api, false))}>{t`Don’t wait`}</button>]
    : busy.length
      ? [one ? t`${who(busy)} is working. Updating restarts Rex Desk and would cut it off.` : t`${who(busy)} are working. Updating restarts Rex Desk and would cut them off.`, <>{Later}<button type="button" className="btn primary" onClick={() => run(() => updateWhenIdle(api))}>{one ? t`Update when it finishes` : t`Update when they finish`}</button></>]
      : [card.hint || t('Rex Desk restarts and opens again in about a minute.'), <>{Later}{manual}{now}</>];
  return <footer className="uc-foot"><p className="uc-hint">{hint}</p><div className="uc-actions">{actions}</div></footer>;
}

export function UpdateCard() {
  const update = (useSnapshot().data as { update?: Update } | undefined)?.update;
  const card = useSyncExternalStore(watchCard, cardState);
  const [all, setAll] = useState(''), [, setTick] = useState(0);
  if (card.restarting) return <Boot />;
  // A detached chat window is the same app (?embed=1): the card shows once, in the main window.
  if (!update || document.documentElement.classList.contains('embed')) return null;
  const failed = !update.downloading && update.installFailed?.version ? update.installFailed : null;
  if (failed?.why === 'blocked') return putOff(failed.version) ? null : <Blocked update={update} version={failed.version} later={() => { updateLater(failed.version); setTick(tick => tick + 1); }} />;
  const loading = !failed && !update.ready && update.downloading, blocked = !failed && !update.ready && !loading && update.problem && update.available?.version;
  const version = failed ? failed.version : update.ready ? update.available?.version : loading ? update.downloading?.version : blocked ? update.available?.version : '';
  if (!version || putOff(version)) return null;
  const later = () => { updateLater(version); setTick(tick => tick + 1); };
  const title = failed ? t`Rex Desk ${version} did not install` : update.ready ? t`Rex Desk ${version} is ready` : blocked ? t`Rex Desk ${version} is waiting` : t`Downloading Rex Desk ${version}`;
  const current = update.current;
  const meta = failed ? (current ? t`You still have ${current}` : '') : update.ready ? (current ? t`Downloaded and checked · you have ${current}` : t('Downloaded and checked')) : blocked ? (current ? t`Not downloaded yet · you have ${current}` : t('Not downloaded yet')) : (current ? t`In the background · you have ${current}` : t('In the background'));
  const items = failed ? [] : noteItems(update.available?.notes), open = all === version;
  const error = card.error || (failed ? revealNote(version) || failedText(failed) : update.problem || '');
  return (
    <aside data-feature="update-card" id="update-card" role="region" aria-labelledby="update-card-title" data-version={version} data-ready={String(Boolean(update.ready))} data-failed={String(Boolean(failed))}>
      <header className="uc-head"><span className="uc-mark">{ICON}</span><div className="uc-title"><h2 id="update-card-title">{title}</h2><p className="uc-meta">{meta}</p></div>
        <button type="button" className="uc-close" onClick={later} aria-label={t`Remind me later`}>{CLOSE}</button></header>
      <ul className="uc-notes" hidden={!items.length}>{items.map((text, index) => <li key={index} hidden={!open && index >= SHOWN}>{text}</li>)}</ul>
      {items.length > SHOWN && !open ? <button type="button" className="uc-more" onClick={() => setAll(version)}>{t`Show all ${items.length} changes`}</button> : null}
      <p className="uc-error" role="alert" hidden={!error}>{error}</p>
      <Foot update={update} version={version} failed={Boolean(failed)} later={later} />
    </aside>
  );
}

export function SyncNote() {
  const syncing = (useSnapshot().data as { cloudSync?: { syncing?: boolean } } | undefined)?.cloudSync?.syncing;
  return syncing ? <div id="sync-note" role="status"><span className="sn-dot" aria-hidden="true" />{t`Syncing with your cloud backup…`}</div> : null;
}
