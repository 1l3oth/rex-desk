import { useEffect, useRef, useState } from 'react';
import { proven } from '../../components/prove';
import { ApiError } from '../../lib/api';
import { saveText } from '../../lib/downloads';
import { t } from '../../lib/i18n';
import { inWords, signing, useNewPasskey, type Standing } from '../../lib/signing';
import { post, type No } from './calls';
import { useRoom } from './room';
import type { Account } from './steps';
import { leaveWord } from './walk-in';

export type At = 'name' | 'pw' | 'keep' | 'browser' | 'scan' | 'codes' | 'ready';
interface State { at: At; name: string; busy: boolean; bad: string; note: string; again: boolean; asText: boolean; secret: string; picture: string; codes: string[]; saved: '' | 'chosen' | 'downloads'; notOn: boolean }
// Coming back from the browser without a passkey, the choice stands there again after this long. The watch goes on all the same.
const BACK_MS = 6000;
const why = () => t('This changes how you sign in, so we check it is really you.');
// Null when the person closed "Is it you?".
const asked = <Answer,>(name: string, data: unknown = {}) => proven(() => signing<Answer>(name, data), why());

/** The first visit: name, password, the second step when it is offered, and in. The desk is made with the password: whoever closes the window after that is never asked again.
 * leave: this is not the right account, or its sign-in ended. */
export function useVisit(account: Account, leave: (note?: string) => void) {
  const { walkIn } = useRoom(), [s, setS] = useState<State>({ at: 'name', name: account.name || '', busy: false, bad: '', note: '', again: false, asText: false, secret: '', picture: '', codes: [], saved: '', notOn: false });
  const live = useRef(s), last = useRef<() => Promise<Partial<State> | void>>(async () => {}), known = useRef(account.name || ''), right = useRef(false), had = useRef<string[] | null>(null); live.current = s;
  const set = (patch: Partial<State>) => setS(now => ({ ...now, ...patch }));

  const refused = (error: unknown): Partial<State> => {
    const told = error instanceof ApiError ? error.told : error as No, { at } = live.current, off = !navigator.onLine || told.code === 'unreached' || Boolean((error as No).reason) || error instanceof TypeError;
    // The codes are saved, only the last press did not get through: that one button says so.
    if (at === 'codes') set({ notOn: true });
    if (off) return { note: t('No internet right now. What you did so far stays.'), again: true };
    if (told.code === 'signed_out' && (at === 'name' || at === 'pw')) { leave(t('Your sign-in ended. Sign in again.')); return {}; }
    const text = error instanceof ApiError ? inWords(error, { mail_failed: t('Our mail did not go out, so nothing was turned on. Try again in a minute.') }) : (error as Error).message;
    return at === 'name' || at === 'pw' || at === 'scan' ? { bad: text } : { note: text };
  };
  const run = (work: () => Promise<Partial<State> | void>) => {
    if (live.current.busy) return;
    last.current = work; set({ busy: true, bad: '', note: '', again: false });
    void (async () => { let next: Partial<State> = {}; try { next = await work() || {}; } catch (error) { next = refused(error); } set({ ...next, busy: false }); })();
  };

  const codes = async (): Promise<Partial<State>> => { const made = await asked<{ codes: string[] }>('backup'); return made ? { at: 'codes', codes: made.codes, saved: '', notOn: false } : {}; };
  const passkey = useNewPasskey(() => run(codes)), { url } = passkey;
  useEffect(() => { if (s.at === 'browser' && !url && !s.busy && !s.again) set({ at: 'keep' }); }, [s.at, s.busy, s.again, url]);
  useEffect(() => {
    if (s.at !== 'browser') return;
    let left = 0, timer = 0;
    const out = () => { left = Date.now(); clearTimeout(timer); }, back = () => { if (left && Date.now() - left > 2000) timer = window.setTimeout(() => { if (!live.current.busy) set({ at: 'keep' }); }, BACK_MS); };
    addEventListener('blur', out); addEventListener('focus', back);
    return () => { clearTimeout(timer); removeEventListener('blur', out); removeEventListener('focus', back); };
  }, [s.at]);

  const text = () => `${live.current.codes.join('\n')}\n`;
  return {
    s, does: {
      typed: (name: string) => set({ name, bad: '' }),
      again: () => run(last.current),
      leave: () => leave(),
      back: () => { passkey.stop(); set({ at: live.current.at === 'pw' ? 'name' : 'keep', bad: '', note: '', again: false }); },
      name: () => {
        const name = live.current.name.replace(/\s+/g, ' ').trim(); if (!name) return set({ bad: t('Type a name first.') });
        run(async () => { if (name !== known.current) { await post('door/called', { name }); known.current = name; } return { at: 'pw', name }; });
      },
      desk: (passphrase: string, staySignedIn: boolean) => {
        if (passphrase.length < 8) return set({ bad: t('Use 8 or more letters, numbers or signs.') });
        run(async () => { await post('create', { email: account.email, passphrase, staySignedIn }); return { at: account.offered?.step ? 'keep' : 'ready' }; });
      },
      // One is enough: whoever is back at the choice after making it goes on to the codes.
      passkey: () => run(async () => {
        const { passkeys } = await signing<Standing>('look'), before = had.current ??= passkeys.map(key => key.id); if (passkeys.some(key => !before.includes(key.id))) return codes();
        const page = await asked<{ url: string }>('passkeyAdd'); if (!page) return;
        passkey.start(page.url, passkeys); return { at: 'browser' };
      }),
      reopen: () => passkey.open(),
      scan: () => run(async () => { const made = await asked<{ secret: string; picture: string }>('codeStart'); if (!made) return; passkey.stop(); right.current = false; return { at: 'scan', ...made, asText: false }; }),
      asText: () => set({ asText: true }),
      // The code counts once: after a cut line only the rest is asked again.
      digits: (code: string) => run(async () => { if (!right.current) { await signing('codeCheck', { code }); right.current = true; } return codes(); }),
      file: async () => { try { const saved = await saveText('Rex Desk backup codes.txt', `${t('Rex Desk backup codes. Each one lets you in once.')}\n\n${text()}`); if (saved) set({ saved, note: '' }); } catch (error) { set({ note: (error as Error).message }); } },
      copy: async () => { try { await navigator.clipboard.writeText(text()); set({ saved: 'chosen', note: '' }); } catch { set({ note: t('Copying did not work. Save them as a file.') }); } },
      on: () => run(async () => await asked('on', { saved: true }) ? { at: 'ready' } : {}),
      later: () => { passkey.stop(); set({ at: 'ready', bad: '', note: '', again: false }); },
      open: (first: 'connect' | 'look') => { leaveWord(first); walkIn(); location.href = '/'; },
    },
  };
}
export type Visiting = ReturnType<typeof useVisit>;
