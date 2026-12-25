import type { ReactNode } from 'react';
import { LanguagePick } from '../../components/language-pick';
import { t } from '../../lib/i18n';
import '../../styles/signin.css';

// The frame of every sign-in screen: background, where the column stands, the logo and the language. This file and the first part of styles/signin.css are the one place to change it.
export function Frame({ letter = '', title, text, note, children }: { letter?: string; title: string; text?: ReactNode; note?: string; children?: ReactNode }) {
  return (
    <main data-feature="signin" className="signin" id="signin">
      <div className="signin-col">
        <Mark letter={letter} />
        <h1 tabIndex={-1}>{title}</h1>
        {text ? <p className="signin-text">{text}</p> : null}
        {note ? <p className="signin-note" role="status">{note}</p> : null}
        {children}
      </div>
      <div className="signin-lang"><LanguagePick label={t('Language')} /></div>
    </main>
  );
}

// The logo. Its fourth square is faint for a stranger and carries the person's letter once this computer knows who it is.
function Mark({ letter }: { letter: string }) {
  return (
    <span className="signin-mark" aria-hidden="true">
      <img src="/favicon.svg" alt="" width="80" height="80" />
      {letter ? <b>{letter}</b> : null}
    </span>
  );
}
