import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../lib/i18n';
import { FilesButton } from './files/window';
import { TerminalButton } from './terminal/window';

// The one place for the hidden terminals, the hidden files and "Reconnecting…": left in the window bar, or in a row of its own where there is no bar.
// The slot stays empty in React: public/boot-watch.js puts its own line in it, also when the page itself no longer answers.
export const NoteSlot = () => <div className="note-slot" />;
export const BarNotes = () => <div data-feature="bar-notes" className="win-notes"><TerminalButton /><FilesButton /><NoteSlot /></div>;
export const NoteBar = () => <div className="note-bar"><BarNotes /></div>;

export function InNoteSlot({ children }: { children: React.ReactNode }) {
  const [slot, setSlot] = useState<Element | null>(null);
  useLayoutEffect(() => { setSlot(document.querySelector('.note-slot') || document.body); }, []);
  return slot ? createPortal(children, slot) : null;
}

// In the window bar a click or Tab opens the whole sentence (chat.css, .offline:focus).
export const noteTab = () => (document.documentElement.classList.contains('has-win-bar') ? 0 : undefined);

// Short on screen; the whole sentence for screen readers (and as the tooltip of the line around it).
export const AwayWords = ({ full }: { full: string }) => <><i className="of-dot" aria-hidden="true" /><span className="of-text" aria-hidden="true">{t('Reconnecting…')}</span><span className="of-full">{full}</span></>;
