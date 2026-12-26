import { useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { dateText, t } from '../../lib/i18n';
import { Frame } from './frame';
import { Act, Bad, brandOf, BRANDS, Button, Check, Code, Field, KeyField, Line, Link, Links, Live, NewPassword, Rows, Small, Stay, Warn } from './parts';
import { Visit } from './visit';
import { letterOf, openOf, waitDone, waitLeft, type Account, type Coming, type Desk, type Door, type Join, type Prove, type Screen, type View, type Way } from './steps';

export interface Shown {
  screen: Screen; now: number; busy: boolean; restoring: boolean; bad: string; note: string; pauseUntil: number;
  desk: Desk | null; desks: Desk[]; unclaimed: string; account: Account | null; door: Door; empty: boolean; ended: boolean;
  email: string; ways: { google?: boolean; github?: boolean; passkey?: boolean }; trust: boolean; way: string; unreached: string;
  locked: boolean; join: Join | null; coming: Coming | null; prove: Prove | null; offline: boolean;
}
export type Kind = 'login' | 'create' | 'cloud' | 'join';
export interface Does {
  go: (view: View) => void; pick: (email: string) => void; stranger: () => void; mail: (email: string) => void; code: (code: string) => void;
  browser: (provider: string) => void; reopen: () => void; cancel: () => void; leave: (note?: string) => void; again: () => void;
  step: (way: 'code' | 'backup', code: string) => void; trust: (on: boolean) => void; ask: () => void; lost: () => void; stop: () => void; disown: () => void;
  open: (kind: Kind, form: HTMLFormElement) => void; startEmpty: () => void;
  same: (yes: boolean) => void; askAgain: () => void; myKey: (typed: string) => void;
  erase: () => void; prove: (way: Way, typed: string) => void; proveBy: (way: Way) => void; mailAgain: () => void;
}
type Made = { title: string; text?: ReactNode; body?: ReactNode };

const bold = (text: string, value: string) => { const [before, after = ''] = text.split('{who}'); return <>{before}<b>{value}</b>{after}</>; };
// A short computer name stays on one line.
const whole = (name = '') => name.length < 15 ? name.replaceAll(' ', '\u00a0') : name;
const clock = (date: Date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
const form = (does: Does, kind: Kind, mode: string, children: ReactNode) => <form id="si-form" data-mode={mode} key={mode} onSubmit={event => { event.preventDefault(); does.open(kind, event.currentTarget); }}>{children}</form>;
const typed = (event: FormEvent<HTMLFormElement>, name: string) => { event.preventDefault(); return String(new FormData(event.currentTarget).get(name) || '').trim(); };

// Every screen of signing in, one function each. steps.ts picks which one is shown; use-signin.ts does the work.
const SCREENS: Record<Exclude<Screen, 'visit'>, (shown: Shown, does: Does) => Made> = {
  first: ({ email, ways, bad, busy }, does) => ({
    title: t('Sign in to Rex Desk'), text: t('New here? The same steps make your account.'),
    body: <><div className="signin-ways" role="group" aria-label={t('Ways to sign in')}>{(['google', 'github'] as const).map(way => ways[way] === false ? null : <Button key={way} main={false} provider={way} disabled={busy} mark={BRANDS[way].mark} onClick={() => does.browser(way)}>{BRANDS[way].name}</Button>)}{ways.passkey === false ? null : <Button main={false} provider="passkey" disabled={busy} mark={<Line name="key" size={20} />} onClick={() => does.browser('passkey')}>{t('Passkey')}</Button>}</div>
      <div className="signin-or">{t('or')}</div>
      <form noValidate onSubmit={event => does.mail(typed(event, 'email'))}><Field label={t('Email')} name="email" type="email" value={email} complete="username" focus bad={bad} /><Act><Button disabled={busy}>{t('Continue')}</Button></Act></form></>,
  }),
  who: ({ desks, busy }, does) => ({ title: t('Who is it?'), body: <><Rows disabled={busy} rows={desks.map(item => ({ id: `desk-${item.email}`, line: 'computer', title: item.name || item.email, text: item.name ? item.email : t('A desk on this computer'), onClick: () => does.pick(item.email) }))} /><Links><Link id="stranger" onClick={does.stranger}>{t('Someone else')}</Link></Links></> }),
  back: (shown, does) => openDesk(shown, does, { title: hello(shown), who: true }),
  offline: (shown, does) => openDesk(shown, does, { title: t('No internet right now'), text: t('You can still open your desk here. Your cloud copy catches up later.'), who: true }),
  nonet: ({ busy }, does) => ({ title: t('No internet right now'), text: t('Signing in on this computer for the first time needs a connection.'), body: <Act><Button id="again" onClick={does.again} disabled={busy}>{t('Try again')}</Button></Act> }),
  unreached: ({ unreached, desk, busy }, does) => ({
    title: t('Rex Desk could not connect'), text: t('Rex Desk could not reach its account service. Try again first. If it stays like this, a VPN, antivirus or office network on this computer may be blocking Rex Desk.'),
    body: <><Act><Button id="again" onClick={does.again} disabled={busy}>{t('Try again')}</Button></Act>{desk ? <Links><Link id="desk" onClick={() => does.pick(desk.email)}>{t('Open my desk')}</Link></Links> : null}<Small>{t`If you ask for help, send this code: ${unreached}`}</Small></>,
  }),
  again: ({ desk, ended, empty, busy }, does) => {
    const brand = brandOf(desk?.way), email = desk?.email || '', other = <Link id="other" onClick={does.stranger}>{t('Another way')}</Link>;
    return {
      title: brand ? t`You use ${brand.name} here` : t('Sign in again'),
      text: ended ? t('Your sign-in on this computer ended. Sign in again, then your desk opens.') : empty ? t('An empty desk is made for your account, so sign in first.') : undefined,
      body: <><p className="signin-who">{email}</p>{brand ? <><Act><Button provider={desk!.way} mark={brand.mark} onClick={() => does.browser(desk!.way!)} disabled={busy}>{t`Continue with ${brand.name}`}</Button></Act><Links><Link id="mail" onClick={() => does.mail(email)} disabled={busy}>{t('Email me a code')}</Link>{other}</Links></>
        : <><Act><Button id="mail" onClick={() => does.mail(email)} disabled={busy}>{t('Email me a code')}</Button></Act><Links>{other}</Links></>}</>,
    };
  },
  mail: ({ email, bad, busy }, does) => ({ title: t('Enter the code we sent'), text: bold(t('It went to {who} and works for 10 minutes.'), email), body: <><Code label={t('6-digit code')} bad={bad} busy={busy} onDone={does.code} /><Links><Link id="mail" onClick={() => does.mail(email)} disabled={busy}>{t('Send a new code')}</Link><Link id="change" onClick={does.stranger}>{t('Change email')}</Link></Links></> }),
  browser: ({ way }, does) => ({ title: t('Go on in your browser'), text: t('Finish signing in there. Rex Desk goes on by itself.'), body: <><Live>{brandOf(way) ? t`Waiting for ${brandOf(way)!.name}` : t('Waiting for your browser')}</Live><Links><Link id="reopen" onClick={does.reopen}>{t('Window did not open? Try again')}</Link><Link id="cancel" onClick={does.cancel}>{t('Cancel')}</Link></Links></> }),
  code: ({ door, trust, bad, busy }, does) => ({
    title: t('Enter the 6-digit code'), text: t('Open your authenticator app and look for Rex Desk.'),
    body: <><Code label={t('6-digit code')} bad={bad} busy={busy} onDone={code => does.step('code', code)} /><Trust door={door} on={trust} does={does} /><Links>{door.ways?.passkey ? <Link id="passkey" onClick={() => does.browser('passkey')}>{t('Use a passkey')}</Link> : null}<Link id="lost" onClick={() => does.go('lost')}>{t('I have no code')}</Link></Links></>,
  }),
  key: ({ busy }, does) => ({ title: t('Use your passkey'), text: t('Your browser asks for your face, finger or PIN.'), body: <><Act><Button id="passkey" mark={<Line name="key" />} onClick={() => does.browser('passkey')} disabled={busy}>{t('Use a passkey')}</Button></Act><Links><Link id="lost" onClick={() => does.go('lost')}>{t('Another way')}</Link></Links></> }),
  backup: ({ door, trust, bad, busy }, does) => ({ title: t('Enter a backup code'), text: t('Each one works once.'), body: <><form onSubmit={event => does.step('backup', typed(event, 'backup'))}><Field label={t('Backup code')} name="backup" complete="off" focus bad={bad} /><Trust door={door} on={trust} does={does} /><Act><Button disabled={busy}>{t('Continue')}</Button></Act></form><Links><Link id="back" onClick={() => does.go('lost')}>{t('Back')}</Link></Links></> }),
  lost: ({ door, busy }, does) => ({
    title: t('Get back in without your phone'), text: t('We never do this by chat or email. If someone offers to help you in, it is not us.'),
    body: <><Rows disabled={busy} rows={[...(door.ways?.backup ? [{ id: 'backup', lead: true, line: 'list' as const, title: t('Use a backup code'), text: t('One of the 10 you saved'), onClick: () => does.go('backup') }] : []), ...(door.ways?.computer ? [{ id: 'ask', lead: !door.ways.backup, line: 'computer' as const, title: t('Ask your other computer'), text: t('Say yes there'), onClick: does.ask }] : []), { id: 'none', line: 'clock', title: t('I have none of these'), text: t('Takes 3 days, to keep thieves out'), onClick: does.lost }, ...(door.notMine ? [{ id: 'not-mine', line: 'mail' as const, title: t('I did not turn this on'), text: t('We mail you a link that turns it off'), onClick: does.disown }] : [])]} /><Links><Link id="back" onClick={() => does.go('')}>{t('Back')}</Link><Link id="not-you" onClick={() => does.leave()}>{t('Use another account')}</Link></Links></>,
  }),
  sent: (_shown, does) => ({ title: t('Look in your mail'), text: t('The link in it turns the second step off and signs every device out.'), body: <Links><Link id="back" onClick={() => does.go('lost')}>{t('Back')}</Link></Links> }),
  ask: ({ door }, does) => ({ title: t('Now say yes on your other computer'), text: t('It shows this same number. Press “Let it in” there.'), body: <><div className="signin-num">{door.ask?.number}</div><Live>{t('Waiting for your other computer')}</Live><Small>{t('Is it off? Turn it on, Rex Desk waits here.')}</Small><Links><Link id="stop" onClick={() => does.go('lost')}>{t('Another way')}</Link></Links></> }),
  denied: ({ busy }, does) => ({ title: t('Your other computer said no'), text: t('If you pressed no by mistake, try again.'), body: <><Act><Button id="again" onClick={does.ask} disabled={busy}>{t('Try again')}</Button></Act><Links><Link id="lost" onClick={() => does.go('lost')}>{t('Another way')}</Link></Links></> }),
  wait3: ({ door, now, busy }, does) => {
    const until = new Date(door.wait!.until), when = `${dateText(until, { weekday: 'long' })}, ${clock(until)}`;
    return { title: t`You can come in on ${when}`, text: t('Why 3 days? If a thief asked for this, you have time to stop it.'), body: <><progress className="signin-line" max={1} value={waitDone(door.wait!, now)} aria-label={t('Takes 3 days, to keep thieves out')} /><Small>{t('We told your email and every computer that is signed in. Found your phone? Sign in as usual and this stops.')}</Small><Links><Link id="stop" onClick={does.stop} disabled={busy}>{t('Stop this now')}</Link></Links></> };
  },
  many: (shown, does) => {
    const { now, pauseUntil, door, desk, account, email, locked } = shown, { minutes, seconds } = waitLeft(pauseUntil, now), step = !account && door.state === 'step', here = !step && Boolean(desk || account);
    return {
      title: t('Too many tries'), text: t('To keep others out, passwords and codes wait a little.'),
      body: <><div className="signin-wait"><Line name="clock" size={20} /><b role="timer">{minutes ? t`Try again in ${minutes} min` : t`Try again in ${seconds} s`}</b></div>
        {step && door.ways?.passkey ? <><Small>{t('Your passkey still works.')}</Small><Act><Button id="passkey" mark={<Line name="key" />} onClick={() => does.browser('passkey')}>{t('Use a passkey')}</Button></Act></> : null}
        <Links>{locked ? <><Link id="my-key" onClick={() => does.go('mykey')}>{t('Use my recovery key')}</Link><Away shown={shown} does={does} /></> : here ? <><Link id="forgot" onClick={() => does.go('forgot')}>{t('Forgot it')}</Link><Link id="not-you" onClick={() => does.leave()}>{t('Use another account')}</Link></> : <Link id="other" onClick={() => step ? does.go('lost') : email ? does.stranger() : does.go('first')}>{t('Another way')}</Link>}</Links></>,
    };
  },
  forgot: ({ busy }, does) => ({ title: t('Forgot this computer’s password?'), text: t('We do not have it, so we cannot send it. You can start with an empty desk. The old one stays on this computer, and its password still opens it.'), body: <><Act><Button id="empty" onClick={does.startEmpty} disabled={busy}>{t('Start with an empty desk')}</Button></Act><Links><Link id="back" onClick={() => does.go('')}>{t('Back')}</Link></Links></> }),
  locked: (shown, does) => {
    const { number, by, others = [], busy, offline, desk } = shown.join || {}, who = whole(by || (others.length === 1 ? others[0] : ''));
    const says = number ? who ? t`${who} shows this same number: press “Let it in” there.` : t('Your other computer shows this same number: press “Let it in” there.')
      : who ? t`In a moment a number comes up here and on ${who}. Then press “Let it in” there.` : t('In a moment a number comes up here and on your other computer. Then press “Let it in” there.');
    return {
      title: t('Say yes on your other computer'), text: `${desk ? t('Your cloud copy is locked.') : t('Your desk is locked.')} ${says}`,
      body: <>{number ? <div className="signin-num" role="status">{number}</div> : null}<Live>{who ? t`Waiting for ${who}` : t('Waiting for your other computer')}</Live>
        <Small>{shown.offline ? t('This computer is offline. This page goes on by itself.') : offline ? t('The cloud does not answer. This page goes on by itself.') : busy ? t('Another computer is asking right now. This one comes next.') : t('Is it off? Turn it on, this page waits.')}</Small>
        <Links><Link id="my-key" onClick={() => does.go('mykey')}>{t('Use my recovery key')}</Link><Away shown={shown} does={does} /></Links></>,
    };
  },
  pressed: ({ join, busy }, does) => {
    const { number = '' } = join || {}, by = whole(join?.by);
    return { title: by ? t`Did you press “Let it in” on ${by}?` : t('Did you press “Let it in” on your other computer?'), text: by ? t`${by} showed this number. We ask to be sure it was you, and nobody else.` : t('Your other computer showed this number. We ask to be sure it was you, and nobody else.'),
      body: <><div className="signin-num">{number}</div><Act><Button id="yes" onClick={() => does.same(true)} disabled={busy}>{t('Yes, I did')}</Button></Act><Links><Link id="no" onClick={() => does.same(false)} disabled={busy}>{t('No, stop')}</Link></Links></> };
  },
  refused: (shown, does) => ({ title: t('Your other computer said no'), text: t('If you pressed no by mistake, try again.'), body: <><Act><Button id="again" onClick={does.askAgain} disabled={shown.busy}>{t('Try again')}</Button></Act><Links><Away shown={shown} does={does} /></Links></> }),
  mykey: ({ join, bad, busy }, does) => ({
    title: t('Type your recovery key'), text: t('You saved it when you locked your desk.'),
    body: <><form noValidate onSubmit={event => does.myKey(typed(event, 'key'))}><KeyField bad={bad} busy={busy} /><Act><Button disabled={busy}>{t('Continue')}</Button></Act></form><Links>{join?.desk ? null : <Link id="no-key" onClick={() => does.go('nokey')}>{t('I don’t have my key')}</Link>}<Link id="back" onClick={() => does.go('')}>{t('Back')}</Link></Links></>,
  }),
  nokey: (_shown, does) => ({ title: t('Without the key, your old desk stays shut'), text: t('We cannot open it either. Look for the key on paper and on your other devices first: nothing is deleted while you look.'), body: <><Act><Button id="my-key" onClick={() => does.go('mykey')}>{t('Type my key')}</Button></Act><Links><Link id="blank" onClick={() => does.go('blank')}>{t('Start with an empty desk')}</Link></Links></> }),
  blank: ({ busy }, does) => ({ title: t('Start with an empty desk?'), text: t('This deletes the locked copy online and the files in it, for good. A key you find later no longer helps. The desks on your other computers stay there.'), body: <><Act><Button id="back" onClick={() => does.go('mykey')} disabled={busy}>{t('Go back')}</Button></Act><Links><Link id="erase" bad onClick={does.erase} disabled={busy}>{t('Delete the copy and start empty')}</Link></Links></> }),
  prove: ({ prove, bad, busy }, does) => {
    const { by, way, email, url } = prove!, other = { passkey: t('Use a passkey'), code: t('Use the code from my phone'), backup: t('Use a backup code'), email: t('Email me a code') };
    const how = { passkey: url ? t('Go on in your browser.') : t('Your browser asks for your face, finger or PIN.'), code: t('Type the 6 digits from your authenticator app.'), backup: t('Type one of your backup codes. Each one works once.'), email: email ? t`We sent a 6-digit code to ${email}.` : t('We are sending a 6-digit code to your email.') }[way];
    return {
      title: t('Is it you?'), text: `${t('You are about to delete the locked copy for good. First we check that it is really you.')} ${how}`,
      body: <>{way === 'passkey' ? <><Act><Button id="passkey" mark={<Line name="key" />} onClick={() => does.prove('passkey', '')} disabled={busy}>{t('Use a passkey')}</Button></Act><Bad text={bad} /></>
        : way === 'backup' ? <form onSubmit={event => does.prove('backup', typed(event, 'backup'))}><Field label={t('Backup code')} name="backup" complete="off" focus bad={bad} /><Act><Button disabled={busy}>{t('Continue')}</Button></Act></form>
          : <Code key={way} label={t('6-digit code')} bad={bad} busy={busy} onDone={code => does.prove(way, code)} />}
        <Links>{way === 'email' ? <Link id="mail" onClick={does.mailAgain} disabled={busy}>{t('Send a new code')}</Link> : null}{by.filter(one => one !== way).map(one => <Link key={one} id={`by-${one}`} onClick={() => does.proveBy(one)} disabled={busy}>{other[one]}</Link>)}<Link id="back" onClick={() => does.go('blank')}>{t('Go back')}</Link></Links></>,
    };
  },
  coming: (shown, does) => {
    const { is = '', why = '' } = shown.coming || {}, by = whole(shown.coming?.by);
    const says = is === 'locking' ? by ? t`${by} is still locking your cloud copy. Keep it on and online. This page goes on by itself.` : t('Another computer is still locking your cloud copy. Keep it on and online. This page goes on by itself.')
      : is === 'offline' ? t('This computer is offline. Your desk comes as soon as it is back online.') : is === 'update' ? t('Update Rex Desk on this computer first. Then your desk comes by itself.') : is ? `${t(why)} ${t('This page goes on by itself.')}` : t('Your agents, chats and settings are on their way. This page goes on by itself.');
    return { title: t('Bringing your desk'), text: says, body: <>{is === 'locking' ? <Live>{by ? t`Waiting for ${by}` : t('Waiting for your other computer')}</Live> : is ? null : <progress className="signin-line" aria-label={t('Bringing your desk')} />}<Links><Away shown={shown} does={does} /></Links></> };
  },
  new: ({ empty, desks, bad, busy, join, account }, does) => join?.step === 'in' ? { title: t('Create a password'), text: t('This password opens your desk on this computer. We do not have it, so we cannot send it.'), body: <>{form(does, 'join', 'create', <><NewPassword focus /><Bad text={bad} /><Stay /><Act><Button disabled={busy}>{t('Open my desk')}</Button></Act></>)}<Links><Link id="cancel" onClick={() => does.leave()}>{t('Cancel sign-in')}</Link></Links></> } : ({ title: t('Create a password'), text: empty ? t('This password opens the empty desk. The old desk keeps its own.') : t`This password opens Rex Desk on this computer and keeps your agents' keys safe. If you forget it, Rex Desk cannot get it back.${desks.length ? ' Your desk stays apart from the other accounts on this computer.' : ''}`, body: <>{account?.copy && !empty ? <Warn>{t('Did you lock your cloud copy? Then stop here and open Rex Desk on your other computer first.')}</Warn> : null}{form(does, 'create', 'create', <><NewPassword focus /><Bad text={bad} /><Stay /><Act><Button disabled={busy}>{t('Set up my desk')}</Button></Act></>)}<Links>{account?.copy && !empty ? <Link id="cancel" onClick={() => does.leave()}>{t('Cancel sign-in')}</Link> : <Link id="not-you" onClick={() => does.leave()}>{t('Use another account')}</Link>}</Links></> }),
  claim: ({ unclaimed, bad, busy }, does) => ({ title: t('Make this computer’s desk yours'), text: t('This computer already has a desk, made before you had an account. Create a password (8 or more letters or numbers) to lock it with your account. You become the owner of this computer.'), body: <>{form(does, 'login', 'claim', <><input type="hidden" name="claimId" value={unclaimed} /><NewPassword focus /><Bad text={bad} /><Stay /><Act><Button disabled={busy}>{t('Claim and open')}</Button></Act></>)}<Links><Link id="not-you" onClick={() => does.leave()}>{t('Use another account')}</Link></Links></> }),
  cloud: ({ account, bad, busy, restoring }, does) => restoring ? { title: t('Bringing your desk here'), body: <><p className="signin-who">{account?.email}</p><progress className="signin-line" aria-label={t('Restoring your account…')} /></> }
    : { title: t('Your backup is here'), text: t('Rex Desk found your cloud backup. Enter its password and your agents, chats, pictures and settings come back.'), body: <>{form(does, 'cloud', 'cloud', <><input type="hidden" name="account" value="1" /><Field label={t('Password')} name="passphrase" type="password" complete="current-password" focus bad={bad} /><Stay /><Act><Button disabled={busy}>{t('Bring back my desk')}</Button></Act></>)}<Links><Link id="not-you" onClick={() => does.leave()}>{t('Use another account')}</Link></Links></> },
};

// A computer that is in its desk goes back there. For a new one it is the end of this sign-in.
const Away = ({ shown: { join }, does }: { shown: Shown; does: Does }) => <Link id="cancel" onClick={() => does.leave()}>{join?.desk ? t('Back to my desk') : t('Cancel sign-in')}</Link>;
const Trust = ({ door, on, does }: { door: Door; on: boolean; does: Does }) => door.canTrust ? <Check name="trust" checked={on} onChange={does.trust}>{t('Trust this computer for 30 days')}</Check> : null;
const nameOf = ({ account, desk, door }: Shown) => account?.name || desk?.name || door.user?.name || '';
const hello = (shown: Shown) => nameOf(shown) ? t`Welcome back, ${nameOf(shown)}` : t('Welcome back');
// The password of this computer: the same field coming back, without internet, and after signing in to the account.
function openDesk({ account, desk, bad, busy, desks }: Shown, does: Does, { title, text }: { title: string; text?: string; who: boolean }): Made {
  return { title, text: text || account?.email || desk?.email, body: <>{text ? <p className="signin-who">{account?.email || desk?.email}</p> : null}{form(does, 'login', 'signin', <><Field label={t('Password for this computer')} name="passphrase" type="password" complete="current-password" focus bad={bad} /><Stay /><Act><Button disabled={busy}>{t('Open')}</Button></Act></>)}<Links><Link id="forgot" onClick={() => does.go('forgot')}>{t('Forgot it')}</Link><Link id="not-you" onClick={() => !account && desks.length > 1 ? does.go('who') : does.leave()}>{t('Use another account')}</Link></Links></> };
}

export const SignInScreen = ({ shown, does }: { shown: Shown; does: Does }) => shown.screen === 'visit' ? <Visit account={shown.account!} shared={shown.desks.length > 0} note={shown.note} leave={does.leave} /> : <Told shown={shown} screen={shown.screen} does={does} />;
function Told({ shown, screen, does }: { shown: Shown; screen: Exclude<Screen, 'visit'>; does: Does }) {
  const { title, text, body } = SCREENS[screen](shown, does), before = useRef(shown.screen);
  // Where a new screen has no field of its own to start in, a screen reader starts at its title.
  useEffect(() => { if (before.current === shown.screen) return; before.current = shown.screen; if (!document.querySelector('#signin :focus')) document.querySelector<HTMLElement>('#signin h1')?.focus(); }, [shown.screen]);
  return <Frame key={shown.screen} open={openOf(shown.screen, shown)} letter={letterOf(shown.screen, shown)} title={title} text={text} note={shown.note}>{body}</Frame>;
}
