import { t } from '../lib/i18n';
import { isMac } from '../lib/keyboard';
import { usePanes } from './panes';

// A shortcut as the tooltip shows it.
export const shortcut = (key: string) => `${isMac() ? '⌘' : 'Ctrl'} ${key}`;
// The list's show and hide button, in the same tooltip style as the sidebar icons. The sidebar has it at the end of its top row;
// a chat head shows it only while the list is hidden, so it can always be brought back with a click.
export function RailToggle({ className = '' }: { className?: string }) {
  const { rail, toggle } = usePanes();
  return <button type="button" className={`pane-toggle${className ? ` ${className}` : ''}`} data-pane="rail" aria-pressed={rail} onClick={() => toggle('rail')} aria-label={rail ? t('Hide the list') : t('Show the list')} data-tip={rail ? t('Hide the list') : t('Show the list')} data-keys={shortcut('B')} aria-keyshortcuts="Control+B"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><rect className="fill" x="3" y="4" width="6.5" height="16" rx="3" fill="currentColor" stroke="none" opacity=".55" /><path d="M9.5 4v16" /></svg></button>;
}
