import { useCallback, useState } from 'react';
import { nameList, t } from '../../lib/i18n';
import { day, dayTime, inWords, lastUsed, lookAgain, near, signing, useStanding, type Device } from '../../lib/signing';
import { placeName } from '../../lib/phones';
import { BRANDS } from '../signin/parts';
import { Group } from './bits';
import { put } from './ctx';
import { Do, Inner, LookOnly, Row, useRun } from './inner';
import { askWords, change, Marked, newCodes, notMe, setUpCode, sure, undoIt, type PageProps, type View } from './signing-do';
import { CodePage, Codes, Passkeys, Scan, TurnedOn } from './signing-keys';
import { LeftKeys } from './signing-left';

const deviceLine = (item: Device) => [item.this ? t('This computer') : lastUsed(item.usedAt), placeName(item.place)].filter(Boolean).join(', ');

function Home({ now, go }: PageProps) {
  const { busy, run } = useRun(), [open, setOpen] = useState<string[]>([]), page = { now, go };
  const stands = now.atStep.filter(item => item.wrong > 0), waits = now.waits.filter(item => !item.this), others = now.devices.filter(item => !item.this);
  const password = now.accounts.find(item => item.provider === 'password');
  const disconnect = async (id: string, name: string) => { if (await sure(t`Disconnect ${name}?`, t`Nobody gets in with ${name} any more, until you connect it again here. The code by mail always works.`, t('Disconnect'))) await change('accountRemove', { id }); };
  const connect = async (provider: string) => { if (await change('accountAdd', { provider })) setOpen(list => [...list, provider]); };
  const setPassword = () => askWords({ title: password ? t('Change the password of your account') : t('Set the password of your account'), why: t('It signs you in when you open Rex Desk in a browser. The password for this computer is a different one.'), label: t('New password of your account'), ok: t('Save'), secret: true, least: 10, most: 128, hint: t('10 characters or more'), send: typed => signing('password', { password: typed }) }).then(lookAgain);
  const signOut = async (item: Device) => { if (await sure(t`Sign ${item.name} out?`, t('It asks for your keys again. Nothing on it is deleted.'), t('Sign out'))) await change('signOut', { id: item.id }); };
  const allOut = async () => { if (await sure(t('Sign out all other devices?'), t('Every other computer, phone and browser asks for your keys again. This computer stays in.'), t('Sign out all others'))) await change('othersOut'); };
  return (
    <Inner feature="signing" back={t('Account and backup')} onBack={() => put({ page: '', from: 'signing' })} title={t('Signing in')} lead={now.email}>
      {now.readOnly ? <p>{t('You can look here. To change something, open Rex Desk on your computer.')}</p> : null}
      {stands.length || waits.length ? <div className="st-box in-needs" role="group" aria-label={t('Needs you')}>
        {stands.slice(0, 3).map(item => <Row key={item.id} line="warn" title={password ? t('Someone has your password and stands at your second step.') : t('Someone got past your first step and stands at the second.')}
          text={`${[item.name, near(item.place), dayTime(item.at)].filter(Boolean).join(', ')}. ${item.wrong === 1 ? t('1 wrong code.') : t`${item.wrong} wrong codes.`}`}><Do id="sign-it-out" busy={busy} onClick={run(() => change('signOut', { id: item.id }))}>{t('Sign it out')}</Do><Do id="not-me-step" busy={busy} onClick={run(() => notMe(page))}>{t('It was not me')}</Do></Row>)}
        {waits.map(item => <Row key={item.id} line="warn" title={item.mine ? t`You said your phone is lost. You come in on ${dayTime(item.until)}.` : t`Someone says your phone is lost and comes in on ${dayTime(item.until)}.`} text={[item.name, near(item.place)].filter(Boolean).join(', ')}>
          <Do id="stop-wait" busy={busy} onClick={run(() => change('stopWait'))}>{t('Stop this')}</Do>{item.mine ? null : <Do id="mine-wait" busy={busy} onClick={run(() => change('mine', { id: item.id }))}>{t('That is me')}</Do>}</Row>)}
      </div> : null}
      <h3>{t('Your keys')}</h3>
      <Group>
        {now.offered.passkey || now.passkeys.length ? <Row line="passkey" title={t('Passkeys')} text={now.passkeys.length ? nameList(now.passkeys.map(key => key.name)) : t('Sign in with your face, finger or PIN.')}><Do id="passkeys" onClick={() => go({ at: 'passkeys' })}>{now.passkeys.length ? t('Add or remove') : t('Add')}</Do></Row> : null}
        {now.on && now.code ? <Row line="phone" title={t('Code from your phone')} text={<><span className="in-good">{t('On')}</span>, {t('asked on new devices')}</>}><Do id="code" onClick={() => go({ at: 'code' })}>{t('Change')}</Do></Row>
          : now.on || now.offered.step ? <Row line="phone" title={t('Code from your phone')} text={now.on ? t('Not set up. Your passkey is asked instead.') : t('Off. If someone gets into your email, this still stops them.')}><Do id="set-up-code" busy={busy} onClick={run(() => setUpCode(go))}>{t('Set up')}</Do></Row> : null}
        {now.on ? <Row line="list" title={t('Backup codes')} text={now.backupLeft ? t`${now.backupLeft} of 10 left` : <span className="in-warn">{t('None left. Make new ones.')}</span>}><Do id="new-codes" busy={busy} onClick={run(async () => { if (await sure(t('Make 10 new backup codes?'), t('Your old codes stop working at once.'), t('Make new codes'), false)) await newCodes(go); })}>{t('New codes')}</Do></Row> : null}
        {(['google', 'github'] as const).map(provider => {
          const mine = now.accounts.find(item => item.provider === provider), name = Marked[provider], { mark } = BRANDS[provider];
          return mine ? <Row key={provider} mark={mark} title={name} text={now.email}><Do id={`off-${provider}`} busy={busy} label={t`Disconnect ${name}`} onClick={run(() => disconnect(mine.id, name))}>{t('Disconnect')}</Do></Row>
            : <Row key={provider} mark={mark} title={name} text={open.includes(provider) ? t`Ready. Sign in with ${name} once, with this same email, and it is connected.` : t('Not connected')}>{open.includes(provider) ? null : <Do id={`on-${provider}`} busy={busy} label={t`Connect ${name}`} onClick={run(() => connect(provider))}>{t('Connect')}</Do>}</Row>;
        })}
        <Row line="lock" title={t('Password of your account')} text={password ? t('Set. A code by mail works too.') : t('Not set. You sign in with a code by mail.')}><Do id="password" busy={busy} onClick={run(setPassword)}>{password ? t('Change') : t('Set one')}</Do></Row>
      </Group>
      <h3>{t('Signed in now')}</h3>
      <Group>
        {[...now.devices.filter(item => item.this), ...others].map(item => <Row key={item.id} line={item.kind === 'phone' ? 'phone' : 'computer'} title={item.name} text={deviceLine(item)}>{item.this ? null : <Do id="sign-out" busy={busy} label={t`Sign ${item.name} out`} onClick={run(() => signOut(item))}>{t('Sign out')}</Do>}</Row>)}
        {others.length > 1 && !now.readOnly ? <div className="in-last"><Do id="all-out" busy={busy} onClick={run(allOut)}>{t('Sign out all others')}</Do></div> : null}
      </Group>
      {now.readOnly ? null : <>
        <h3>{t('Something here is not yours?')}</h3>
        <Group><Row line="shield" title={t('Sign everyone else out and look at every key')} text={t('For when somebody else was in your account.')}><Do id="not-me" busy={busy} onClick={run(() => notMe(page))}>{t('It was not me')}</Do></Row></Group>
        {now.on && now.undo ? <p>{t`Until ${day(now.undo)}, the link in our mail can turn the second step off again.`} <button type="button" className="linkish" data-do="undo" onClick={run(() => undoIt(page))}>{t('Turn it off again')}</button></p> : null}</>}
    </Inner>
  );
}

export default function SigningPage() {
  const { data: now, error, refetch, isFetching } = useStanding(), [view, setView] = useState<View>({ at: 'home' }), go = useCallback((next: View) => setView(next), []);
  if (!now) return (
    <Inner feature="signing" back={t('Account and backup')} onBack={() => put({ page: '', from: 'signing' })} title={t('Signing in')}>
      {error && !isFetching ? <Group><Row line="warn" title={t('This page could not be loaded')} text={inWords(error)}><Do id="again" onClick={() => void refetch()}>{t('Try again')}</Do></Row></Group> : <p role="status">{t('Loading…')}</p>}
    </Inner>
  );
  const page = { now, go };
  return <LookOnly.Provider value={Boolean(now.readOnly)}>{
    view.at === 'code' ? <CodePage {...page} /> : view.at === 'scan' ? <Scan {...page} {...view} /> : view.at === 'codes' ? <Codes {...page} {...view} /> : view.at === 'on' ? <TurnedOn {...page} {...view} />
      : view.at === 'passkeys' ? <Passkeys {...page} /> : view.at === 'left' ? <LeftKeys {...page} {...view} /> : <Home {...page} />}</LookOnly.Provider>;
}
