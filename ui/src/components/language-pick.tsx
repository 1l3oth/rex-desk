import { LANGUAGES, language } from '../lib/i18n';

// The language buttons on the first screens; a press is handled by the shared language switch (public/i18n.js, data-lang).
export function LanguagePick({ label }: { label: string }) {
  const current = language();
  return (
    <div className="lang-pick" role="radiogroup" aria-label={label}>
      {(LANGUAGES as { code: string; native: string }[]).map(item => <button key={item.code} type="button" role="radio" className={item.code === current ? 'on' : ''} aria-checked={item.code === current} data-lang={item.code} lang={item.code}>{item.native}</button>)}
    </div>
  );
}
