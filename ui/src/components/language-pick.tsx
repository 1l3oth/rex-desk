import { LANGUAGES, language } from '../lib/i18n';

// The language dropdown on the sign-in screen, the welcome tour and Settings; a change is handled by the shared switch (public/i18n.js, data-lang-pick).
export function LanguagePick({ label }: { label: string }) {
  return (
    <select className="lang-pick" data-lang-pick aria-label={label} defaultValue={language()}>
      {(LANGUAGES as { code: string; native: string }[]).map(item => <option key={item.code} value={item.code} lang={item.code}>{item.native}</option>)}
    </select>
  );
}
