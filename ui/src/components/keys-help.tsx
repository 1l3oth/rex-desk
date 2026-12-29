import { useEffect, useRef } from 'react';
import { t } from '../lib/i18n';
import { isMac, useKeysHelp } from '../lib/keyboard';
import { terminalsHere } from '../lib/terminals';

// Every keyboard shortcut in one list (Ctrl+/ or the account menu), with the Mac keys on a Mac.
const keys = (combo: string) => (isMac() ? combo.replace(/Ctrl\+/g, '⌘').replace(/Alt\+/g, '⌥').replace(/Shift\+/g, '⇧') : combo);
const ROWS = (): [string, string[]][] => [
  [t('Write in the chat'), [t('Start typing'), isMac() ? 'Ctrl+Shift+Space' : 'Ctrl+Alt+Space']],
  [t('Previous or next chat'), ['Ctrl+Shift+↑ / ↓', 'Alt+↑ / ↓']],
  [t('Chat 1 to 9 in the list'), ['Ctrl+1 … 9']],
  [t('Back to the last chat'), ['Ctrl+[']],
  [t('Jump to a chat, task or setting'), ['Ctrl+K']],
  [t('Settings'), ['Ctrl+,']],
  [t('Show or hide the list'), ['Ctrl+B']],
  [t('Show or hide the side panel'), ['Ctrl+.']],
  ...(terminalsHere() ? [[t('Show or hide your terminals'), ['Ctrl + `']] as [string, string[]]] : []),
  [t('Move in a list or menu'), ['↑ / ↓', 'Tab']],
  [t('Open the picked item'), ['Enter']],
  [t('Close, and go back where you were'), ['Esc']],
  [t('This list'), ['Ctrl+/']],
];

export function KeysHelp() {
  const open = useKeysHelp(state => state.open);
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    done.current?.focus();
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); useKeysHelp.setState({ open: false }); } };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [open]);
  if (!open) return null;
  const shut = () => useKeysHelp.setState({ open: false });
  return (
    <div data-feature="keys-help" className="cp-back kh-back" onMouseDown={event => { if (event.target === event.currentTarget) shut(); }}>
      <div className="cp kh" role="dialog" aria-modal="true" aria-labelledby="kh-title">
        <div className="kh-head"><h2 id="kh-title">{t('Keyboard shortcuts')}</h2><button ref={done} type="button" className="btn quiet" onClick={shut}>{t('Close')}</button></div>
        <dl className="kh-list">{ROWS().map(([what, combos]) => (
          <div key={what} className="kh-row"><dt>{what}</dt><dd>{combos.map(combo => <kbd key={combo}>{keys(combo)}</kbd>)}</dd></div>
        ))}</dl>
      </div>
    </div>
  );
}
