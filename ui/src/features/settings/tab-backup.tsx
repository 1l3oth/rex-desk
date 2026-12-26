/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { askConfirm } from '../../../../public/confirm.js';
import { signOutPhone } from '../../lib/webpush';
import { api, put, refresh, snapNow, toast, useSettings, useSt } from './ctx';
import { nav } from '../../classic/open';
import { proven } from '../../components/prove';
import { Strong } from '../offer/bits';
import { billDay, longDay, money, nextMonths, openClaim, priced } from '../offer/offer';
import '../../styles/offer.css';
import { Panel, Svg, Tip } from './bits';
import { LockRow } from './lock-row';
import { SigningRow } from './signing-row';

const TICK = <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const CLOUD_ART = <><path className="sca-line" d="M62 66c10-10 22-14 32-14M158 66c-10-10-22-14-32-14" strokeDasharray="3 5" /><path className="sca-cloud" d="M88 50a16 16 0 0 1 2-31.8A22 22 0 0 1 131 22a14 14 0 0 1 1 28z" /><path className="sca-mark" d="M110 30v12M104.5 35.5 110 30l5.5 5.5" /><rect className="sca-dev" x="14" y="58" width="44" height="28" rx="4" /><path className="sca-dev" d="M8 90h56" /><rect className="sca-dev" x="162" y="56" width="44" height="30" rx="4" /><path className="sca-dev" d="M178 90h12M184 86v4" /><path className="sca-dot" d="M27 70h18M27 76h11M175 68h18M175 74h11" /></>;
const CLOUD_WHY = (): [React.ReactNode, string, string][] => [
  [<><rect x="2.5" y="4" width="13" height="9.5" rx="1.5" /><path d="M6 17h6M9 13.5V17" /><rect x="15.5" y="9" width="6" height="11" rx="1.2" /></>, t('Pick up on any computer'), t('Sign in at work or at home and the same agents, chats and settings are there.')],
  [<><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" /><path d="M3 4.5v4h4" /><path d="M12 8v4.5l3 1.8" /></>, t('Nothing lost'), t('After a reinstall, a broken drive or a new computer, everything comes back when you sign in.')],
  [<><rect x="4.5" y="10.5" width="15" height="10" rx="2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /><path d="M12 14.5v2.5" /></>, t('Private to you'), t('A database of your own that only your account can open. Nothing to set up: no address and no key.')],
];
// Agents, rooms, projects and settings always go to the backup (they make the desk follow the person); the rest can stay local.
const BACKUP_PARTS = (): [string, string, string][] => [
  ['chats', t('Chat history'), t('Every message with your agents. Off: your other computers start these chats empty.')],
  ['rooms', t('Group chat messages'), t('Off: group chat messages stay on this computer, and your other computers do not see them.')],
  ['tasks', t('Tasks'), t('Rex Desk tasks and the tracker issues you synced.')],
  ['files', t('Pictures and files'), t('Screenshots, recordings and files in your chats. Usually the biggest part of a backup.')],
];
// What the plan page offers when the account service is older and sends none.
const OFFER = { full: { month: 6.99, year: 69 }, launch: { month: 4.89, year: 48 }, codePct: 15 };
const usd = (value: number) => `$${value.toFixed(2).replace(/\.00$/, '')}`;
const day = (value: string | number) => new Date(value).toLocaleDateString(document.documentElement.lang || 'en', { day: 'numeric', month: 'short', year: 'numeric' });

// The first month of the offer: what was paid, the next bill and its day, and the next step.
const DAY = 86_400_000;
const inFirstMonth = (offer: any, space: any) => offer?.state === 'paid' && space?.status !== 'past_due' && Boolean(space?.renews) && Date.parse(space.renews) - Date.parse(offer.paidAt) < 32 * DAY;
async function connectPhone() {
  if (snapNow().phones && !snapNow().phones.enabled) await api('/phone-relay', { method: 'POST', data: { action: 'enable', on: true } });
  await refresh(); nav.open?.('devices');
}
function FullPower() {
  return <div className="pl-done" role="status">{TICK}<span><b>{t('Full power is on')}</b><small>{t('Next step: open your desk on your phone.')}</small></span><button type="button" className="btn primary" onClick={() => void connectPhone().catch((error: Error) => toast(error.message, true))}>{t('Connect my phone')}</button></div>;
}
function FirstMonth({ offer, space, busy, manage }: { offer: any; space: any; busy: boolean; manage: () => void }) {
  const today = new Date(offer.paidAt).toDateString() === new Date().toDateString(), ends = space.endsAtPeriodEnd;
  return <div className="pl-card ofr-plan"><div className="pl-head"><b>{t('Rex Desk Plus')}</b><span className={`pl-badge pl-${ends ? 'warn' : 'good'}`}>{ends ? t('Cancelled') : t('Active')}</span></div>
    <dl className="ofr-bill"><div><dt>{today ? t('Paid today') : t`Paid ${longDay(offer.paidAt)}`}</dt><dd>{money(offer.paid)}</dd></div>
      {ends ? null : <div><dt>{t`Next bill, ${billDay(space.renews)}`}</dt><dd>{money(space.nextAmount ?? space.amount)}</dd></div>}</dl>
    <div className="pl-actions"><button type="button" className="btn" disabled={busy} onClick={manage}>{t('Manage billing')}</button></div>
    <p className="pl-fine">{ends ? t`Rex Desk Plus ends on ${billDay(space.renews)}. Everything stays on your computer.` : t`Cancel there any time. Plus then works until ${billDay(space.renews, false)}, and you pay nothing more.`}</p></div>;
}

// What one more 5 GB costs, as Stripe works it out. held: a share too small to charge by itself, kept for the next bill.
type PackQuote = { packs: number; at: number; price: number; interval: 'month' | 'year'; today: number; held: number; next: number | null; nextAt: string };
const packQuestion = ({ price, interval, today, held, next, nextAt }: PackQuote) => [
  t('Add 5 GB of cloud space?'), '',
  interval === 'year' ? t`${money(price)} a year, on the card your plan uses.` : t`${money(price)} a month, on the card your plan uses.`, '',
  held ? t`Today: $0. The ${money(held)} for the days until ${billDay(nextAt, false)} goes on your next bill.` : t`Today: ${money(today)}, for the days until ${billDay(nextAt, false)}`,
  next === null ? t`Rex Desk Plus ends on ${billDay(nextAt)}, so there is no next bill.` : t`Next bill, ${billDay(nextAt)}: ${money(next)}`,
].join('\n');

// Why no space was added. card: another card may help.
const whyNot = (said: string) => /^Your bank wants you to approve/.test(said) ? { card: true, text: t('Your bank wants you to approve this payment, and that cannot be done here. No space was added. Use another card.') }
  : /^Your bank did not accept/.test(said) ? { card: true, text: t('Your bank did not accept the payment, so no space was added. Try again, or use another card.') } : { card: false, text: said };
const intoSight = (node: HTMLElement | null) => { node?.scrollIntoView({ block: 'nearest' }); };

function usePlan(billing: any, database: any) {
  const client = useQueryClient(), [refused, setRefused] = useState<ReturnType<typeof whyNot> | null>(null);
  const { billingBusy: busy, billingCycle, billingWaiting, billingJustPaid } = useSettings(state => state.extra);
  const reload = () => api<any>('/billing').catch(() => null);
  const signIn = async () => {
    try {
      const { url } = await api<any>('/net/sign-in', { method: 'POST' }); if (url) window.open(url, '_blank', 'noopener'); toast(t('Finish signing in in the browser. Your plan shows here by itself.'));
      const until = Date.now() + 5 * 60000; const look = async () => { const data = await reload(); if (data?.signedIn) { client.setQueryData(['billing'], data); return; } if (Date.now() < until) setTimeout(look, 3000); }; setTimeout(look, 3000);
    } catch (error) { toast((error as Error).message, true); }
  };
  const pay = async (buy?: string) => {
    put({ billingBusy: true });
    try {
      const result = await api<any>(buy ? '/billing/checkout' : '/billing/portal', { method: 'POST', data: buy ? { offer: buy } : {} });
      window.open(result.url, '_blank', 'noopener');
      if (buy && !result.already) {
        put({ billingWaiting: true }); const until = Date.now() + 20 * 60000;
        const look = async () => { const data = await reload(); if (data) client.setQueryData(['billing'], data); if (data?.space?.paid) { put({ billingWaiting: false, billingJustPaid: true }); toast(t('Rex Desk Plus is on. Thank you.')); return; } if (Date.now() < until && useSettings.getState().extra.billingWaiting) setTimeout(look, 5000); };
        setTimeout(look, 5000);
      }
    } catch (error) { toast((error as Error).message, true); }
    finally { put({ billingBusy: false }); }
  };
  const again = async () => { put({ billingBusy: true }); const data = await reload(); if (data) client.setQueryData(['billing'], data); put({ billingBusy: false }); };
  const pack = async () => {
    put({ billingBusy: true }); setRefused(null);
    try {
      const quote = await api<PackQuote>('/billing/pack');
      if (!await askConfirm(packQuestion(quote), { ok: t('Add 5 GB') })) return;
      const failed = await api('/billing/pack', { method: 'POST', data: { packs: quote.packs, at: quote.at } }).then(() => null, (error: Error) => error);
      const data = await reload(); if (data && !(data.error && !data.space)) client.setQueryData(['billing'], data);
      if (failed) throw failed;
      toast(t('5 GB more cloud space added.'));
    } catch (error) { setRefused(whyNot((error as Error).message)); }
    finally { put({ billingBusy: false }); }
  };
  if (!billing) return null;
  const list = (items: string[]) => <ul className="pl-feat">{items.map(item => <li key={item}>{TICK}<span>{item}</span></li>)}</ul>;
  if (!billing.signedIn) return <div className="pl-card"><div className="pl-head"><b>{t('Your plan')}</b></div><p className="pl-sub">{t('Sign in with your Rex Desk account to see your plan, get Rex Desk Plus or add space.')}</p><button type="button" className="btn primary" disabled={busy} onClick={() => void signIn()}>{t('Sign in with Rex Desk')}</button></div>;
  const space = billing.space || database.space;
  // The account service is out of reach: said here, never an empty page.
  if (!space) return billing.error ? <div className="pl-card"><div className="pl-head"><b>{t('Your plan')}</b></div><p className="pl-sub" role="status">{t(billing.error)}</p><div className="pl-actions"><button type="button" className="btn primary" disabled={busy} onClick={() => void again()}>{t('Try again')}</button></div></div> : null;
  if (!space.paid) {
    const yearly = billingCycle === 'year', offer = yearly ? 'year' : 'month', prices = space.offer || OFFER;
    const launch = prices.launch[offer], withCode = Math.round(launch * (100 - prices.codePct)) / 100, saving = Math.round((1 - prices.launch.year / (prices.launch.month * 12)) * 100);
    const deal = priced(billing.offer);
    return <>
      {deal?.state === 'open' && !billingWaiting ? <div className="pl-done ofr-row"><span><b><Strong text={t`First month ${money(deal.first)}.`} price={money(deal.first)} /></b><small>{nextMonths(deal).join(': ')}</small></span><button type="button" className="btn primary" onClick={openClaim}>{t`Unlock full power for ${money(deal.first)}`}</button></div> : null}
      {billingWaiting ? <div className="pl-wait" role="status"><span className="pl-spin" aria-hidden="true"></span><span><b>{t('Waiting for your payment')}</b><small>{t('Finish paying on the Stripe page in your browser. Rex Desk Plus turns on here by itself.')}</small></span><button type="button" className="btn small" disabled={busy} onClick={() => void pay(offer)}>{t('Open the payment page again')}</button></div> : null}
      <div className="pl-cycle" role="radiogroup" aria-label={t('Billing period')}><button type="button" role="radio" aria-checked={!yearly} className={yearly ? '' : 'on'} onClick={() => put({ billingCycle: 'month' })}>{t('Monthly')}</button><button type="button" role="radio" aria-checked={yearly} className={yearly ? 'on' : ''} onClick={() => put({ billingCycle: 'year' })}>{t('Yearly')}{saving > 0 ? <span className="pl-save">{t`Save ${saving}%`}</span> : null}</button></div>
      <div className="pl-grid">
        <div className="pl-card"><div className="pl-head"><b>{t('Free')}</b><span className="pl-badge">{t('Current plan')}</span></div><p className="pl-price"><b>$0</b></p>{list([t('Every agent, chat and tool on this computer'), t('Works fully offline'), t('Reach your desk from your phone yourself, over Tailscale or Wi-Fi'), t('No cloud copy')])}</div>
        <div className="pl-card pl-pick"><div className="pl-head"><b>{t('Rex Desk Plus')}</b><span className="pl-badge pl-badge-accent">{t('Recommended')}</span></div><p className="pl-price"><s>{usd(prices.full[offer])}</s><b>{usd(launch)}</b><small>{yearly ? t('a year') : t('a month')}</small></p><p className="pl-code">{yearly ? t`${usd(withCode)} for the first year with a promo code` : t`${usd(withCode)} a month for the first year with a promo code`}</p>{list([t('Use Rex Desk on your phone: open your live desk in any phone browser, nothing to set up'), t('A notification on your phone when an agent needs you or replies, tap it to open the chat'), t('The same desk on every computer you sign in on, in step within seconds'), t('Your agents, chats, tasks and settings in a private cloud database only your account can open'), t('A new computer or a reinstall gets everything back when you sign in'), t('1 GB for pictures and files; add 5 GB for $1 a month')])}<button type="button" className="btn primary pl-cta" disabled={busy} onClick={() => void pay(offer)}>{t('Get Rex Desk Plus')}</button></div>
      </div>
      <div className="pl-card pl-faq"><div className="pl-head"><b>{t('Questions')}</b></div>
        <details open><summary>{t('What is the phone web app?')}</summary><p className="pl-sub">{t('Open a web page on your phone, sign in, and your live desk is right there, the same chats and agents as on your computer. On the free plan you can reach your desk from your phone yourself over Tailscale or the same Wi-Fi.')}</p></details>
        <details><summary>{t('What happens if I cancel?')}</summary><p className="pl-sub">{t('Rex Desk Plus keeps working until the end of the period you paid for. After that nothing new goes up, and everything stays on your computer.')}</p></details>
        <details><summary>{t('Who handles my card?')}</summary><p className="pl-sub">{t('Stripe. Rex Desk never sees or keeps your card number.')}</p></details>
      </div>
    </>;
  }
  const files = space.files || {}, share = files.limit ? Math.min(1, files.used / files.limit) : 0, gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(bytes >= 1024 ** 3 ? 1 : 2);
  const yearly = space.interval === 'year', date = space.renews ? day(space.renews) : '';
  const packCost = space.packAmount || 0, total = space.amount ?? (space.interval ? (yearly ? 24 : 2.99) + packCost : 0);
  const amount = space.interval ? usd(space.nextAmount ?? total).slice(1) : '';
  const status = space.status === 'past_due' ? [t('Payment problem'), 'bad'] : space.endsAtPeriodEnd ? [t('Cancelled'), 'warn'] : [t('Active'), 'good'];
  const next = space.status === 'past_due' ? t('Your last payment did not go through. Update your card in Manage billing to keep Rex Desk Plus.')
    : space.endsAtPeriodEnd ? (date ? t`Rex Desk Plus ends on ${date}. Everything stays on your computer.` : '')
      : date && amount ? t`Next payment ${`$${amount}`} on ${date}` : '';
  const db = space.database?.limit ? { share: Math.min(1, space.database.used / space.database.limit), mb: (bytes: number) => Math.round(bytes / 1024 ** 2) } : null;
  const manage = () => void pay(), first = inFirstMonth(billing.offer, space);
  return <>
    {first && Date.now() - Date.parse(billing.offer.paidAt) < DAY ? <FullPower /> : billingJustPaid ? <div className="pl-done" role="status">{TICK}<span><b>{t('You are on Rex Desk Plus')}</b><small>{t('Thank you. Your desk is backing up to the cloud now.')}</small></span></div> : null}
    {first ? <FirstMonth offer={billing.offer} space={space} busy={busy} manage={manage} /> : null}
    <div className={`pl-card pl-current${share >= 0.95 ? ' full' : share >= 0.8 ? ' high' : ''}`}>
      {first ? <div className="pl-head"><b>{t('Cloud space')}</b></div> : <><div className="pl-head"><b>{t('Rex Desk Plus')}</b><span className={`pl-badge pl-${status[1]}`}>{status[0]}</span></div>
      <p className="pl-price"><b>{space.interval ? usd(Math.max(0, total - packCost)) : '$0'}</b><small>{space.interval ? (yearly ? t('a year') : t('a month')) : t('given by Rex Desk')}</small></p>
      {next ? <p className="pl-sub">{next}</p> : null}</>}
      <div className="pl-usage"><div className="pl-usage-row"><span>{t('Pictures and files')}</span><span>{t`${gb(files.used || 0)} of ${gb(files.limit || 0)} GB`}</span></div><progress className="pl-meter" max="100" value={Math.max(1, Math.round(share * 100))} aria-label={t('Cloud space used')}></progress>
        {db ? <><div className="pl-usage-row pl-usage-db"><span>{t('Chats and settings')}</span><span>{t`${db.mb(space.database.used)} of ${db.mb(space.database.limit)} MB`}</span></div><progress className={`pl-meter${db.share >= 0.8 ? ' pl-meter-high' : ''}`} max="100" value={Math.max(1, Math.round(db.share * 100))} aria-label={t('Database space used')}></progress></> : null}
        {space.database?.limit && space.database.used > space.database.limit ? <small className="pl-sub" role="status">{t('Your chats and settings take more cloud space than your plan has. Everything stays on this computer, but the cloud may be slow or stop taking new changes. To make room, choose how long to keep chat history in Settings, Storage.')}</small> : null}
        {space.packs ? <small className="pl-sub">{t`Includes ${space.packs * 5} GB of extra space`}</small> : null}
        {share >= 0.95 ? <small className="pl-sub">{t('Almost full. Chats and changes keep syncing; new files wait on this computer until there is room.')}</small> : null}</div>
      <div className="pl-actions"><button type="button" className={`btn${share >= 0.8 ? ' primary' : ''}`} disabled={busy} onClick={() => void pack()}>{t('Add 5 GB')}</button>{first ? null : <><button type="button" className="btn" disabled={busy} onClick={manage}>{yearly ? t('Switch to monthly') : t('Switch to yearly')}</button><button type="button" className="btn" disabled={busy} onClick={manage}>{t('Manage billing')}</button></>}</div>
      {refused ? <div ref={intoSight} className="pl-no" role="alert"><span>{refused.card ? <b>{t('Nothing was charged')}</b> : null}{refused.text}</span>{refused.card ? <button type="button" className="btn" disabled={busy} onClick={manage}>{t('Change card')}</button> : null}</div> : null}
    </div>
    <div className="pl-card"><div className="pl-head"><b>{t('Payment method')}</b><button type="button" className="btn small" disabled={busy} onClick={manage}>{t('Change')}</button></div>
      <p className="pl-sub">{billing.card ? <><b className="pl-cardname">{String(billing.card.brand || '').replace(/^./, (ch: string) => ch.toUpperCase())} •••• {String(billing.card.last4 || '').replace(/\D/g, '')}</b> · {t`expires ${String(billing.card.expMonth).padStart(2, '0')}/${billing.card.expYear}`}</> : t('Kept by Stripe. Change it in Manage billing.')}</p></div>
    <div className="pl-card"><div className="pl-head"><b>{t('Billing history')}</b></div>
      {(billing.invoices || []).length ? <ul className="pl-bills">{billing.invoices.map((item: any, index: number) => <li key={index}><span>{day(item.date)}</span><span>{'$' + Number(item.amount).toFixed(2)}</span><span className={`pl-badge pl-${item.status === 'paid' ? 'good' : item.status === 'open' ? 'warn' : 'bad'}`}>{item.status === 'paid' ? t('Paid') : item.status === 'open' ? t('Due') : t('Not paid')}</span>{item.url ? <a href={item.url} target="_blank" rel="noopener">{t('Receipt')}</a> : <span></span>}</li>)}</ul> : <p className="pl-sub">{space.interval ? t('New payments show up here after a few minutes.') : t('No payments yet.')}</p>}</div>
  </>;
}

export default function Backup() {
  const { snap, go } = useSt();
  const client = useQueryClient();
  const extra = useSettings(state => state.extra);
  const billing = useQuery({ queryKey: ['billing'], queryFn: () => api<any>('/billing').catch(() => ({ signedIn: false })) }).data;
  const database = snap.database || {}, account = database.account, hosted = Boolean(account && account.url === database.url);
  const plan = usePlan(billing, database);
  const act = (work: () => Promise<unknown>) => () => { void work().catch((error: Error) => toast(error.message, true)); };
  const turnOn = act(async () => {
    put({ account: t('Opening the Rex Desk sign-in…') });
    try {
      const { url } = await api<any>('/database/account-start', { method: 'POST' }); if (url) window.open(url, '_blank', 'noopener');
      put({ account: url ? t('Waiting for you to sign in in the browser…') : t('Turning cloud backup on…') });
      // Asked short and repeated: a Mac's webview cuts one long request at about a minute.
      let status: any; for (let misses = 0; !status || status.waiting;) { try { status = await api('/database/account-finish', { method: 'POST' }); misses = 0; } catch (error) { if ((error as Error).name !== 'TypeError' || ++misses > 6) throw error; await new Promise(resolve => setTimeout(resolve, 1000)); } }
      toast(status.state === 'connected' ? (status.created ? t('Cloud backup is on. Your private database was made and your history was uploaded.') : t('Cloud backup is on. This computer is connected to your backup.')) : t`Signed in. The backup is ${status.state}; changes wait and upload later.`, status.state !== 'connected');
      await refresh();
    } finally { put({ account: '' }); }
  });
  const everywhere = act(async () => {
    if (extra.everywhere || !await askConfirm(t('Sign out everywhere? Every phone, browser and computer signed in to this Rex Desk account is signed out, this one too. Open phone screens close within a few minutes. Cloud backup pauses until you sign in again here. Chats and files on this computer stay.'))) return;
    put({ everywhere: true });
    try {
      const result = await proven(() => api<any>('/account/sign-out-everywhere', { method: 'POST' }), t('This signs out every device, so we check it is really you.')); if (!result) return;
      const said: Record<string, string> = { ended: t('This computer was already signed out. Sign in again, then use Sign out everywhere.'), partial: t('Your sign-ins ended everywhere, but Rex Desk could not confirm that the backup keys stopped. Sign in again and use Sign out everywhere once more.'), unreachable: t('Nothing was signed out. Rex Desk could not reach its account service. Try again.') };
      toast(result.done ? t('Signed out everywhere. Sign in again here to turn cloud backup back on.') : said[result.outcome] || said.unreachable, !result.done);
    } catch (error) { toast((error as Error).message || t('Nothing was signed out. Rex Desk could not reach its account service. Try again.'), true); }
    finally { put({ everywhere: false }); }
    await refresh();
  });
  const signOut = act(async () => {
    if (!await askConfirm(t('Sign this computer out of your Rex Desk account? The backup keeps working for up to 30 days, then stops until you sign in again.'))) return;
    const phone = await signOutPhone(api);
    await api('/database/account-signout', { method: 'POST' }); toast(phone.left || t('Signed out of your Rex Desk account on this computer.'), Boolean(phone.left)); await refresh();
  });
  const off = act(async () => {
    if (!await askConfirm(t('Stop copying to this cloud database? Everything stays on this computer and nothing is deleted in the cloud. You can then turn on the Rex Desk account backup.'))) return;
    try { await api('/database/disconnect', { method: 'POST' }); client.removeQueries({ queryKey: ['billing'] }); toast(t('This computer no longer copies to that database.')); } catch (error) { toast((error as Error).message, true); }
    await refresh();
  });
  const sync = (event: React.MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget; button.disabled = true; button.textContent = t('Uploading…');
    act(async () => {
      try { const result = await api<any>('/database/sync', { method: 'POST' }); if (result.stillGoing) toast(t('Still uploading. It keeps going by itself; check again later.')); else toast(result.matched ? t`Everything on this computer is in the cloud: ${result.localRecords} records and ${result.localEvents} messages.` : t`${result.missingRecords} records and ${result.missingEvents} messages from this computer did not reach the cloud. Check the connection and try again.`, !result.matched); }
      finally { button.disabled = false; button.textContent = t('Upload now and check'); await refresh(); }
    })();
  };
  // A backup part saves at once; turning one off asks first, because it deletes that part from the cloud.
  const part = async (event: React.ChangeEvent<HTMLInputElement>, id: string, name: string) => {
    const box = event.target, on = box.checked;
    if (!on && !await askConfirm(t`Stop backing up ${name.toLowerCase()}? It is deleted from the cloud and stays on this computer.`)) { box.checked = true; return; }
    try { await api('/database/parts', { method: 'PUT', data: { [id]: on } }); await refresh(); toast(on ? t`${name} is backed up again. Uploading it now.` : t`${name} stays on this computer only. Its cloud copy is being deleted.`); }
    catch (error) { box.checked = !on; toast((error as Error).message, true); }
  };
  const share = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const box = event.target, on = box.checked;
    try { await api('/config', { method: 'PUT', data: { ...snapNow().config, shareUsage: on } }); await refresh(); toast(on ? t('Usage counts are on.') : t('Usage counts are off. Nothing is sent.')); }
    catch (error) { box.checked = !on; toast((error as Error).message, true); }
  };
  const said = (hosted ? { connected: t('Backed up with your Rex Desk account.'), syncing: t('Uploading your backup…'), connecting: t('Connecting to your backup…'), offline: t('Your backup is offline; changes wait and upload later.'), error: t('Your backup needs attention.') } : { connected: t('Copied to your Turso database.'), syncing: t('Uploading to Turso…'), connecting: t('Connecting to Turso…'), offline: t('Turso is offline; changes wait and upload later.'), error: t('Turso needs attention.') } as Record<string, string>)[database.state as 'connected'] || t('Your desk is kept on this computer only.');
  const parts = database.parts || {};
  // The plan is not known and there is no backup to speak of: the card above says what is wrong.
  const away = Boolean(billing?.signedIn && billing.error && !billing.space && !database.space && !database.configured);
  return (
    <Panel>
      <h2>{t('Account and backup')}</h2>
      <Tip id="backup" text={t('Sign in with your Rex Desk account to back up, and your agents and chats follow you to your other computers.')} />
      {billing?.signedIn ? plan : null}
      {away ? null : <p>{said}{database.pending ? t` ${Number(database.pending)} changes waiting.` : ''}</p>}
      {database.still ? <p className="error-text" role="status">{t`Nothing has gone up for ${Number(database.still)} minutes. Your changes are safe on this computer, and Rex Desk keeps trying by itself.`}</p> : null}
      {database.stuck ? <p className="muted" role="status">{t`${Number(database.stuck)} of them did not go through several times. They are kept on this computer and tried again later; everything else keeps uploading.`}</p> : null}
      {account ? <div className="st-account st-cloud-account"><span className="si-avatar">{(account.name || account.email || '?')[0].toUpperCase()}</span><span><b>{account.name || account.email}</b><small>{hosted ? account.name ? account.email : t('Rex Desk account') : t`Rex Desk account${account.name ? ` · ${account.email}` : ''}. Signed in, but the backup uses another database.`}</small></span><button type="button" className="btn small" onClick={signOut}>{t('Sign out')}</button></div> : null}
      {account || billing?.signedIn ? <LockRow database={database} /> : null}
      {account || billing?.signedIn ? <SigningRow /> : null}
      {account || billing?.signedIn ? <div className="st-account st-everywhere"><span><b>{t('Every device')}</b><small>{t('Lost a phone or signed in somewhere you should not have? This ends the sign-in on every phone, browser and computer, this one too.')}</small></span><button type="button" className="btn small" disabled={extra.everywhere} onClick={everywhere}>{extra.everywhere ? t('Signing out everywhere…') : t('Sign out everywhere')}</button></div> : null}
      {database.configured ? null : <div className="st-cloud"><svg className="st-cloud-art" viewBox="0 0 220 96" width="220" height="96" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{CLOUD_ART}</svg><div className="st-cloud-head"><b>{t('Back up with your Rex Desk account')}</b><small>{t('Your whole desk, kept safe in the cloud and ready on every computer you sign in on.')}</small></div>
        <ul className="st-cloud-why">{CLOUD_WHY().map(([icon, title, text]) => <li key={title}><span className="st-cloud-why-ic" aria-hidden="true"><Svg inner={icon} width={1.9} /></span><span><b>{title}</b><small>{text}</small></span></li>)}</ul>
        {billing?.signedIn ? (billing.space?.paid ? <button type="button" className="btn primary" disabled={Boolean(extra.account)} onClick={turnOn}>{extra.account || t('Turn on cloud backup')}</button> : <><button type="button" className="btn primary" onClick={() => go('plan')}>{t('See plans')}</button><p className="st-cloud-fine">{t`Cloud backup comes with Rex Desk Plus, from ${usd((billing?.space?.offer || OFFER).launch.month)} a month.`}</p></>)
          : <><button type="button" className="btn primary" disabled={Boolean(extra.account)} onClick={turnOn}>{extra.account || t('Sign in with Rex Desk')}</button><p className="st-cloud-fine">{t('New here? Signing in also makes your account.')}</p></>}</div>}
      {database.accountNote ? <p className="error-text" role="alert">{database.accountNote}</p> : null}
      {database.configured ? <>
        <div className="st-actions"><button type="button" className="btn" onClick={sync}>{t('Upload now and check')}</button><button type="button" className="btn" onClick={off}>{t('Stop using this database')}</button></div>
        <h3>{t('What goes to the cloud')}</h3><p className="muted">{t('Changes save at once. Turning one off deletes it from the cloud; turning it on sends it back.')}</p>
        <label className="st-check"><input type="checkbox" defaultChecked disabled /><span><b>{t('Agents, rooms, projects and settings')}</b><small>{t('Always backed up: they are what makes your desk follow you to another computer.')}</small></span></label>
        {BACKUP_PARTS().map(([id, title, help]) => <label className="st-check" key={id}><input type="checkbox" data-st-part={id} defaultChecked={parts[id] !== false} onChange={event => void part(event, id, title)} /><span><b>{title}</b><small>{help}</small></span></label>)}
        <p className="muted">{t('To keep one whole project out of the cloud, use Settings, Projects.')}</p>
      </> : null}
      {database.configured && !hosted ? <p className="muted">{t('Pictures and files stay on this computer: only a Rex Desk account backup keeps them in the cloud.')}</p> : null}
      {database.error ? <p className="error-text" role="alert">{database.error}</p> : null}
      <h3>{t('Privacy')}</h3>
      <label className="st-check"><input type="checkbox" data-share-usage defaultChecked={snap.config?.shareUsage !== false} onChange={event => void share(event)} /><span><b>{t('Share usage counts')}</b><small>{t('Sent to us with your account: how many agents, tasks and messages, which AI, app version and system, how long the app takes to open, and how often something goes wrong. Never a name, a chat or a file. Each computer has its own switch.')}</small></span></label>
    </Panel>
  );
}
