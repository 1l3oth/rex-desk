import { useEffect, useRef, type ReactNode } from 'react';
import { RexCore } from '../../classic/av';
import { t } from '../../lib/i18n';
import { Frame } from './frame';
import { Act, Button, Code, Field, Link, Links, Rows, Small, Stay, toField } from './parts';
import { firstLetter, type Account } from './steps';
import { useVisit, type At, type Visiting } from './use-visit';

// How far the door stands open: the further someone is, the wider.
const OPEN: Record<At, number> = { name: 14, pw: 26, keep: 40, browser: 40, scan: 40, codes: 54, ready: 78 };
const lock = () => /Mac/.test(navigator.userAgent) ? 'Touch ID' : /Windows/.test(navigator.userAgent) ? 'Windows Hello' : t('Passkey');
const sent = (event: { preventDefault: () => void; currentTarget: HTMLFormElement }, name: string) => { event.preventDefault(); return String(new FormData(event.currentTarget).get(name) || ''); };
type Made = { title: string; text?: ReactNode; body: ReactNode };

// shared: another person has a desk on this computer.
const SCREENS: Record<At, (visit: Visiting, account: Account, shared: boolean) => Made> = {
  name: ({ s, does }) => ({
    title: t('Hi, I’m Rex Agent. What should I call you?'), text: t('I hand out the work to your other agents.'),
    body: <><form noValidate onSubmit={event => { event.preventDefault(); does.name(); }}><Field label={t('Your name')} name="name" value={s.name} complete="given-name" maxLength={60} focus bad={s.bad} onTyped={does.typed} /><Act><Button disabled={s.busy}>{t('Continue')}</Button></Act></form><Links><Link id="not-you" onClick={does.leave}>{t('Use another account')}</Link></Links></>,
  }),
  pw: ({ s, does }, _account, shared) => ({
    title: t`Nice to meet you, ${s.name}. Now pick a password.`, text: t('It opens your desk on this computer. 8 characters or more, only you know it.'),
    body: <><form noValidate onSubmit={event => does.desk(sent(event, 'passphrase'), !shared || sent(event, 'staySignedIn') === 'on')}><Field label={t('Password for this computer')} name="passphrase" type="password" complete="new-password" canShow focus bad={s.bad} /><Small>{t('Forgot it later? We cannot send it.')}</Small>{shared ? <Stay /> : null}<Act><Button disabled={s.busy}>{t('Continue')}</Button></Act></form><Links><Link id="back" onClick={does.back} disabled={s.busy}>{t('Back')}</Link></Links></>,
  }),
  keep: ({ s, does }, { offered }) => ({
    title: t('How do I know it is really you?'), text: t('If someone gets into your email, this still stops them.'),
    body: <><Rows disabled={s.busy} rows={[...(offered?.passkey ? [{ id: 'passkey', lead: true, line: 'face' as const, title: lock(), text: t('Your face, finger or PIN'), onClick: does.passkey }] : []), { id: 'scan', lead: !offered?.passkey, line: 'phone', title: t('Code from my phone'), text: t('6 digits from an authenticator app'), onClick: does.scan }]} /><Links><Link id="later" onClick={does.later} disabled={s.busy}>{t('Not now')}</Link></Links></>,
  }),
  browser: ({ s, does }) => ({
    title: t('Go on in your browser'), text: t('It asks for your face, finger or PIN. Then we go on here.'),
    body: <><div className="signin-live" role="status"><i aria-hidden="true" />{t('Waiting for your browser')}</div><Links><Link id="reopen" onClick={does.reopen} disabled={s.busy}>{t('Window did not open? Try again')}</Link><Link id="back" onClick={does.back} disabled={s.busy}>{t('Back')}</Link></Links></>,
  }),
  scan: ({ s, does }) => ({
    title: t('Scan this with your phone.'), text: t('Then type the 6 digits it shows. Any authenticator app works.'),
    body: <><div className="signin-scan"><img src={s.picture} alt={t('The picture for your authenticator app')} width="164" height="164" />{s.asText ? <p>{t('Or type this key there:')} <code>{s.secret.match(/.{1,4}/g)?.join(' ')}</code></p> : <p>{t('Google Authenticator, 1Password or any other.')}</p>}</div>
      <Code label={t('6-digit code')} bad={s.bad} busy={s.busy} stays={s.again} onDone={does.digits} /><Links><Link id="back" onClick={does.back} disabled={s.busy}>{t('Back')}</Link>{s.asText ? null : <Link id="as-text" onClick={() => { does.asText(); toField(); }}>{t('No camera?')}</Link>}</Links></>,
  }),
  codes: ({ s, does }) => ({
    title: t('Keep these 10 codes somewhere safe.'), text: s.note ? undefined : t('If your phone is gone, each one lets you in once.'),
    body: <><ul className="signin-paper" aria-label={t('Backup codes')}>{s.codes.map(code => <li key={code}>{code}</li>)}</ul>
      {s.saved ? <Act><Button id="on" onClick={does.on} disabled={s.busy}>{s.notOn ? t('Try again') : t('Continue')}</Button></Act> : <div className="signin-two"><Button id="file" onClick={() => void does.file()}>{t('Save as a file')}</Button><Button id="copy" main={false} onClick={() => void does.copy()}>{t('Copy')}</Button></div>}
      <p className="signin-small" role="status">{s.notOn ? '' : s.saved === 'downloads' ? t('It is in your Downloads folder. You can go on.') : s.saved ? t('Saved. You can go on.') : t('The second step turns on only after you save or copy these codes.')}</p><Links><Link id="later" onClick={does.later} disabled={s.busy}>{t('Not now')}</Link></Links></>,
  }),
  ready: ({ s, does }) => ({
    title: t`Come in, ${s.name}. Your desk is ready.`, text: t('Next, connect the AI you already use. It takes a minute.'),
    body: <><Act><Button id="connect" onClick={() => does.open('connect')}>{t('Connect my AI')}</Button></Act><Links><Link id="look" onClick={() => does.open('look')}>{t('Look around first')}</Link></Links></>,
  }),
};

/** Someone who was never here before. Rex Agent asks one thing at a time. note: said until the desk is there. */
export function Visit({ account, shared, note, leave }: { account: Account; shared: boolean; note: string; leave: (note?: string) => void }) {
  const visit = useVisit(account, leave), { s, does } = visit, { title, text, body } = SCREENS[s.at](visit, account, shared), before = useRef(s.at);
  useEffect(() => { if (before.current === s.at) return; before.current = s.at; if (!document.querySelector('#signin :focus')) document.querySelector<HTMLElement>('#signin h1')?.focus(); }, [s.at]);
  const said = s.note || (s.at === 'name' || s.at === 'pw' ? note : '');
  return <Frame key={s.at} feature="visit" open={[OPEN[s.at], 1]} letter={firstLetter(s.name)} by={<><RexCore size="sm" />Rex Agent</>} title={title} text={text} note={s.again && s.at !== 'codes' ? <>{said} <button type="button" className="signin-link" data-do="again" onClick={does.again}>{t('Try again')}</button></> : said}>{body}</Frame>;
}
