import { useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { foldersHere, openTerminal, placeName, terminalsHere, useTerminals, type Folder } from '../../lib/terminals';
import { useUi } from '../../lib/ui-store';
import { Pop } from '../controls';
import { chatFolder } from './folder';
import '../../styles/terminal.css';

const icon = (inner: React.ReactNode, size = 14, width = 2.2) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{inner}</svg>;
const TERMINAL = icon(<><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><path d="M7.5 10l3 2.5-3 2.5M13 15h4" /></>, 15, 1.8);
const FOLDER = icon(<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />, 15, 1.8);

/** The person's own terminals, on top of the commands of the agents. Only in the desktop app on this computer. */
export function Yours({ path }: { path: string }) {
  const { data: snap } = useSnapshot(), { terms, shut } = useTerminals(), [folders, setFolders] = useState<Folder[] | null>(null), more = useRef<HTMLButtonElement>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  if (!terminalsHere()) return null;
  const here = chatFolder(snap, path), runs = terms.filter(item => item.running).length;
  const choose = async () => {
    if (folders) { setFolders(null); return; }
    try { const list = await foldersHere(here.trees); if (alive.current) setFolders([...list.filter(item => item.id === here.folder), ...list.filter(item => item.id !== here.folder)]); }
    catch (error) { useUi.getState().say((error as Error).message, true); }
  };
  const walk = (event: React.KeyboardEvent) => {
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0; if (!by) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('button')]; event.preventDefault(); rows[(rows.indexOf(event.target as HTMLElement) + by + rows.length) % rows.length]?.focus();
  };
  return (
    <section data-feature="own-terminals" className="ym" aria-label={t('Your terminals')}>
      <div className="ym-h"><h3>{t('Yours')}</h3>
        <button type="button" className="ym-new" onClick={() => void openTerminal(here.folder)}>{icon(<path d="M12 5v14M5 12h14" />)}{t('New terminal')}</button>
        <button ref={more} type="button" className="ym-more" title={t('In another folder')} aria-label={t('New terminal in another folder')} aria-haspopup="menu" aria-expanded={Boolean(folders)} onClick={() => void choose()}>{icon(<path d="m7 10 5 5 5-5" />)}</button>
      </div>
      {terms.length ? <p className="ym-row" role="status">{runs ? <span className="tl-st run" aria-hidden="true" /> : <span className="ic">{TERMINAL}</span>}<b>{t`${terms.length} open`}</b><span>{runs === 0 ? '' : terms.length === 1 ? t('running') : t`${runs} running`}</span></p> : null}
      {shut ? <p className="ym-no" role="status">{shut}</p> : null}
      {folders ? <Pop from={more} title={t('New terminal in')} close={() => setFolders(null)} end className="tw-menu">
        <h3 className="tw-h">{t('New terminal in')}</h3>
        <div role="menu" aria-label={t('New terminal in')} onKeyDown={walk}>{folders.map(item => <button key={item.id} type="button" role="menuitem" className="ctl-row" title={item.path} onClick={() => { setFolders(null); void openTerminal(item.id); }}>{FOLDER}<span>{placeName(item)}</span>{item.id === here.folder ? <em>{t('this chat')}</em> : item.branch ? <em title={item.branch}>{item.branch}</em> : null}</button>)}</div>
      </Pop> : null}
    </section>
  );
}
