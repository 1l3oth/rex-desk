import { useEffect, useState } from 'react';
import { Six } from '../../components/six';
import { Wrong } from '../../components/ask-box';
import { saveText } from '../../lib/downloads';
import { nameList, t } from '../../lib/i18n';
import { day, dayTime, inWords, isPhone, lastUsed, lookAgain, signing, useNewPasskey, type Passkey } from '../../lib/signing';
import { Group } from './bits';
import { toast } from './ctx';
import { Do, Foot, Inner, Row, useRun } from './inner';
import { askWords, change, newCodes, setUpCode, sure, turnOff, type PageProps, type View } from './signing-do';

const HOME: View = { at: 'home' };
const TurnOffRow = () => { const { busy, run } = useRun(); return <Row line="off" title={t('Turn the second step off')} text={t('Then your email code alone lets you in.')}><Do id="off" busy={busy} onClick={run(turnOff)}>{t('Turn off')}</Do></Row>; };

/** The code from the phone when it is on: another phone, a lost one, off again, and where it is not asked for 30 days. */
export function CodePage({ now, go }: PageProps) {
  const { busy, run } = useRun(), lost = now.waits.find(wait => wait.this), over = Boolean(lost && Date.parse(lost.until) <= Date.now());
  useEffect(() => { if (!now.on) go(HOME); }, [now.on, go]);
  const gone = async () => {
    if (!await sure(t('Is your phone gone?'), t('In 3 days you can set up a new phone here, without the code. Until then every device of yours and your mail can stop it. A passkey or a backup code is faster: use one when we ask if it is you.'), t('Start the 3 days'), false)) return;
    if (await change('lostPhone')) toast(t('Started. We sent you a mail about it.'));
  };
  return (
    <Inner feature="signing" back={t('Signing in')} onBack={() => go(HOME)} title={t('Code from your phone')} lead={t('On. It is asked on every new device.')}>
      <Group>
        <Row line="phone" title={t('Use another phone')} text={t('You scan a new picture. The code on the old phone stops.')}><Do id="another-phone" busy={busy} onClick={run(() => setUpCode(go))}>{t('Set up')}</Do></Row>
        {lost ? <Row line="warn" title={t('Your lost phone')} text={over ? t('The 3 days are over. Set up your new phone now.') : t`You can set up a new phone here on ${dayTime(lost.until)}.`}><Do id="stop-lost" busy={busy} onClick={run(() => change('stopWait'))}>{t('Stop this')}</Do></Row>
          : <Row line="warn" title={t('I lost my phone')} text={t('No passkey and no backup code either? Then it takes 3 days, to keep thieves out.')}><Do id="lost" busy={busy} onClick={run(gone)}>{t('Start')}</Do></Row>}
        <TurnOffRow />
      </Group>
      {now.trusted.length ? <><h3>{t('Not asked for 30 days')}</h3><Group>{now.trusted.map(item => <Row key={item.id} line={isPhone(item.name) ? 'phone' : 'computer'} title={item.name} text={t`Not asked until ${day(item.until)}`}><Do id="untrust" busy={busy} label={t`Ask again on ${item.name}`} onClick={run(() => change('untrust', { id: item.id }))}>{t('Ask again')}</Do></Row>)}</Group></> : null}
    </Inner>
  );
}

/** The picture for the phone and the six digits it shows. */
export function Scan({ now, go, secret, picture }: PageProps & { secret: string; picture: string }) {
  const [typed, setTyped] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState(''), [asText, setAsText] = useState(false), [right, setRight] = useState(false);
  const check = async (code: string) => {
    if (busy) return; setBusy(true); setBad('');
    try {
      if (!right) { await signing('codeCheck', { code }); setRight(true); }
      if (now.on) { await lookAgain(); toast(t('Your phone is set up.')); go(HOME); return; }
      await newCodes(go, { turnOn: true });
    } catch (error) { setBad(inWords(error)); setTyped(''); }
    setBusy(false);
  };
  const change_ = (code: string) => { setTyped(code); setBad(''); if (code.length === 6) void check(code); };
  return (
    <Inner feature="signing-scan" back={t('Signing in')} onBack={() => go(HOME)} title={t('Get a code from your phone')} lead={t('Then a stolen password or mailbox is not enough to open your desk.')}>
      <div className="in-scan">
        <img src={picture} alt={t('The picture for your authenticator app')} width="184" height="184" />
        <ol>
          <li><b>{t('Open an authenticator app on your phone')}</b><small>{t('Google Authenticator, Microsoft Authenticator, 1Password or any other.')}</small></li>
          <li><b>{t('Scan this picture')}</b>{asText ? <small>{t('Or type this key there:')} <code>{secret.match(/.{1,4}/g)?.join(' ')}</code></small> : <button type="button" className="linkish" data-do="as-text" onClick={() => setAsText(true)}>{t('No camera? Show the key as text')}</button>}</li>
          <li><b>{t('Type the 6 digits it shows')}</b><div className={`prove-code${bad ? ' bad' : ''}`}><Six label={t('6-digit code')} typed={typed} onTyped={change_} busy={busy || right} bad={bad ? 'in-scan-bad' : undefined} /></div><Wrong id="in-scan-bad" text={bad} /></li>
        </ol>
      </div>
      <Foot><button type="button" className="btn primary" data-do="check" aria-disabled={busy || typed.length < 6} onClick={() => { if (typed.length === 6) void check(typed); }}>{t('Continue')}</button><button type="button" className="btn" onClick={() => go(HOME)}>{t('Not now')}</button></Foot>
    </Inner>
  );
}

/** The ten codes, shown once. With turnOn the second step goes on only after they were saved. */
export function Codes({ go, codes, turnOn, then = HOME }: PageProps & { codes: string[]; turnOn: boolean; then?: View }) {
  const [saved, setSaved] = useState(false), { busy, run } = useRun(), text = `${codes.join('\n')}\n`;
  const file = async () => { try { if (await saveText('Rex Desk backup codes.txt', `${t('Rex Desk backup codes. Each one lets you in once.')}\n\n${text}`)) setSaved(true); } catch (error) { toast((error as Error).message, true); } };
  const copy = async () => { try { await navigator.clipboard.writeText(text); toast(t('Copied.')); setSaved(true); } catch { toast(t('Copying did not work. Save them as a file.'), true); } };
  const on = async () => {
    const answer = await change<{ others: PageOthers }>('on', { saved: true }, { mail_failed: t('Our mail did not go out, so nothing was turned on. Try again in a minute.') });
    if (answer) go({ at: 'on', others: answer.others });
  };
  return (
    <Inner feature="signing-codes" back={t('Signing in')} onBack={() => go(then)} title={t('Keep these 10 codes somewhere safe')} lead={turnOn ? t('If your phone is gone, each one lets you in once. We show them only now.') : t('Each one lets you in once. We show them only now, and your old codes stopped working.')}>
      <div className="st-box"><div className="in-codes"><ul aria-label={t('Backup codes')}>{codes.map(code => <li key={code}>{code}</li>)}</ul>
        <span><button type="button" className="btn" data-do="save" onClick={() => void file()}>{t('Save as a file')}</button><button type="button" className="btn" data-do="copy" onClick={() => void copy()}>{t('Copy')}</button></span></div></div>
      <p role="status">{saved ? t('Saved. You can go on.') : t('Save or copy them, then you go on.')}</p>
      <Foot>{turnOn ? <><button type="button" className="btn primary" data-do="turn-on" aria-disabled={busy || !saved} onClick={() => { if (saved) run(on)(); }}>{t('Turn on')}</button><button type="button" className="btn" onClick={() => go(HOME)}>{t('Not now')}</button></>
        : <button type="button" className="btn primary" data-do="done" aria-disabled={!saved} onClick={() => { if (saved) go(then); }}>{t('Done')}</button>}</Foot>
    </Inner>
  );
}
type PageOthers = Extract<View, { at: 'on' }>['others'];

/** It is on. Who was in before is still in, so they are named once. */
export function TurnedOn({ go, others }: PageProps & { others: PageOthers }) {
  const { busy, run } = useRun(), [out, setOut] = useState(false);
  const signOut = async () => { if (await change('othersOut')) setOut(true); };
  return (
    <Inner feature="signing-on" back={t('Signing in')} onBack={() => go(HOME)} title={t('Your second step is on')} lead={t('A new device needs one of your keys from now on. We sent you a mail about it.')}>
      {others.length ? <><h3>{t('Still signed in')}</h3><Group><Row line="computer" title={nameList(others.map(item => item.name))} text={out ? t('Signed out.') : t('They were in before. Do you know them all?')}>{out ? null : <Do id="others-out" busy={busy} onClick={run(signOut)}>{others.length > 1 ? t('Sign them out') : t('Sign it out')}</Do>}</Row></Group></> : null}
      <Foot><button type="button" className="btn primary" data-do="done" onClick={() => go(HOME)}>{t('Done')}</button></Foot>
    </Inner>
  );
}

export function Passkeys({ now, go }: PageProps) {
  const { busy, run } = useRun(), made = useNewPasskey(() => toast(t('Your passkey is ready.')));
  const add = async () => { const answer = await change<{ url: string }>('passkeyAdd'); if (answer) made.start(answer.url, now.passkeys); };
  const remove = async ({ id, name }: Passkey) => { if (await sure(t`Remove ${name}?`, t('It does not sign you in any more. Your browser or password manager may still list it, so delete it there too.'), t('Remove'))) await change('passkeyRemove', { id }); };
  const rename = async ({ id, name }: Passkey) => { if (await askWords({ title: t('Rename this passkey'), why: t('So you know which device it belongs to.'), label: t('Name'), ok: t('Save'), value: name, send: typed => signing('passkeyName', { id, name: typed }) })) await lookAgain(); };
  return (
    <Inner feature="signing-passkeys" back={t('Signing in')} onBack={() => go(HOME)} title={t('Passkeys')} lead={t('Your face, finger or PIN signs you in. Nothing to type, and nothing to steal.')}>
      <Group>
        {now.passkeys.map(key => <Row key={key.id} line="passkey" title={key.name} text={`${t`Added on ${day(key.madeAt)}`}. ${key.usedAt ? `${lastUsed(key.usedAt)}.` : t('Not used yet.')}`}><Do id="rename" busy={busy} label={t`Rename ${key.name}`} onClick={run(() => rename(key))}>{t('Rename')}</Do><Do id="remove" busy={busy} label={t`Remove ${key.name}`} onClick={run(() => remove(key))}>{t('Remove')}</Do></Row>)}
        {made.url ? <Row line="passkey" title={t('Go on in your browser.')} text={t('This page sees it when your passkey is ready.')}><Do id="open-again" onClick={() => made.open()}>{t('Open it again')}</Do><Do id="stop-passkey" onClick={made.stop}>{t('Cancel')}</Do></Row>
          : now.offered.passkey ? <Row line="key" title={t('Add a passkey')} text={t('It is made in your browser, for this computer or your phone.')}><Do id="add-passkey" busy={busy} onClick={run(add)}>{t('Add')}</Do></Row> : null}
      </Group>
      {now.on ? now.code ? null : <><h3>{t('Second step')}</h3><Group><TurnOffRow /></Group></>
        : now.offered.step && now.passkeys.length ? <><h3>{t('Second step')}</h3><Group><Row line="shield" title={t('Ask for a passkey on new devices')} text={t('If someone gets into your email, this still stops them.')}><Do id="ask-passkey" busy={busy} onClick={run(() => newCodes(go, { turnOn: true }))}>{t('Turn on')}</Do></Row></Group></> : null}
    </Inner>
  );
}
