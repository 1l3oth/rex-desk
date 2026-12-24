import { useEffect, useState, type ReactNode } from 'react';
import { nav } from '../../classic/open';
import { t } from '../../lib/i18n';
import { Box, showBox } from '../net/bits';
import { Strong } from './bits';
import { again, claim, money, nextMonths, priced, useBilling, useClaim, type Priced } from './offer';
import '../../styles/offer.css';

const Icon = ({ children }: { children: ReactNode }) => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
const PHONE = <Icon><rect x="7" y="2.5" width="10" height="19" rx="2.2" /><path d="M11 18.5h2" /></Icon>;
const BELL = <Icon><path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z" /><path d="M10 20a2.2 2.2 0 0 0 4 0" /></Icon>;
const SCREENS = <Icon><path d="M10 13H4a1.5 1.5 0 0 1-1.5-1.5v-6A1.5 1.5 0 0 1 4 4h10a1.5 1.5 0 0 1 1.5 1.500V7M6 17h4" /><rect x="13" y="10" width="8.5" height="7" rx="1.3" /><path d="M12.5 20h9.5" /></Icon>;
const CLOUD = <Icon><path d="M7 18a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18 10.5a3.8 3.8 0 0 1-.6 7.500z" /><path d="m9.5 13.5 2 2 3.5-3.5" /></Icon>;
const PICTURE = <Icon><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.5" /><path d="m4 17 5-4 3.5 2.500L16 12l4.5 4" /></Icon>;
const TAG = <Icon><path d="M3.5 11V4.500a1 1 0 0 1 1-1H11l9.5 9.5-7.5 7.500z" /><circle cx="8" cy="8" r="1.2" /></Icon>;

// The offer in the window, also after it was switched off while the window was open.
type Shown = Omit<Priced, 'state'> & { state: Priced['state'] | 'off' };
// Why a try gave no plan. Nothing was charged in any of these.
function why(reason: string, first: string, month: string): [string, string] {
  const normal = t`Nothing was charged. You can get Plus for ${month} a month.`;
  switch (reason) {
    case 'twice': return [t('You already have it'), t('Rex Desk Plus is on for this account. Nothing more was charged.')];
    case 'used': return [t`The ${first} month was used before`, normal];
    case 'card': return [t`This card already had its ${first} month`, normal];
    case 'card_refused': return [t('Your bank did not accept the card'), t('Nothing was charged. Try again, or use another card.')];
    case 'full': return [t('Rex Desk Plus is full right now'), t('Nothing was charged. Try again tomorrow.')];
    case 'off': return [t`The ${first} month has ended`, normal];
    default: return [t('That did not work'), t('Nothing was charged. Try again in a minute.')];
  }
}
const lines = (text: string) => text.split(/(?<=[.។]) +/);
// One sentence to a line, so no line ends inside a price or a word.
const Said = ({ words: [title, text] }: { words: [string, string] }) => <div className="ofr-said" role="status"><b>{title}</b>{lines(text).map(line => <span key={line}>{line}</span>)}</div>;

// Where the claim stands. deal: the first month's price shows only while this person can still get it.
function standing(offer: Shown, { at, busy, error }: { at: string; busy: boolean; error: string }) {
  const open = offer.state === 'open';
  const last = offer.last, over = last && ['refused', 'failed'].includes(last.state) && (!at || last.at === at) ? last.reason || 'busy' : '';
  const checking = last?.state === 'charging', waiting = offer.state !== 'off' && !over && (Boolean(at) || checking);
  // What stands in the way now comes before how the last try ended. A reason that is gone again is not named.
  const reason = waiting ? '' : !open ? offer.state : error && over !== 'twice' ? 'busy' : ['full', 'off'].includes(over) || (busy && over === 'card') ? '' : over;
  return { reason, checking, waiting, deal: open && !['card', 'twice'].includes(reason) };
}

function Pay({ offer }: { offer: Shown }) {
  const now = useClaim(), { url, busy, still } = now, { reason, checking, waiting, deal } = standing(offer, now), [from, pays] = nextMonths(offer);
  const first = money(offer.first), month = money(offer.month);
  const [title = '', ...rest] = lines(t('Still full. Try again tomorrow.'));
  const said: [string, string] | null = reason === 'full' && still ? [title, rest.join(' ')] : reason ? why(reason, first, month) : null, normal = ['used', 'off', 'card'].includes(reason);
  const plain = () => nav.open?.('settings', 'plan');
  return (
    <section className="ofr-pay" aria-label={t('Price')}>
      <dl>
        <div><dt>{t('Rex Desk Plus, 1 month')}</dt><dd>{month}</dd></div>
        {deal ? <><div className="ofr-code"><dt>{TAG}{t`Code ${offer.code} added`}</dt><dd>−{money(offer.off)}</dd></div>
          <div className="ofr-today"><dt>{t('Pay today')}</dt><dd>{first}</dd></div>
          <div className="ofr-then"><dt>{from}</dt><dd>{pays}</dd></div></> : null}
      </dl>
      {said ? <Said words={said} /> : null}
      {waiting ? <div className="ofr-wait" role="status"><span className="pl-spin" aria-hidden="true"></span>{checking ? <span><b>{t('Almost done')}</b><small>{t('Your card is being checked. The result shows here in a moment.')}</small></span>
        : <span><b>{t('Waiting for your payment')}</b><small>{t('Finish paying on the Stripe page in your browser. Rex Desk Plus turns on here by itself.')}</small></span>}</div> : null}
      {waiting && url && !checking ? <a className="ctl" href={url} target="_blank" rel="noopener">{t('Open the payment page again')}</a> : null}
      {normal ? <button type="button" className="ctl main ofr-go" onClick={plain}>{t`Get Plus for ${month} a month`}</button> : null}
      {deal && !waiting ? <button type="button" className="ctl main ofr-go" disabled={busy} onClick={() => void claim()}>{t`Unlock full power for ${first}`}</button> : null}
      {reason === 'card' ? <button type="button" className="ctl" onClick={() => void claim()}>{t('Try another card')}</button> : null}
      {reason === 'full' ? <button type="button" className="ctl main ofr-go" disabled={busy} onClick={() => void again()}>{t('Try again')}</button> : null}
      {deal ? <p>{t`Cancel any time. We remind you before the first ${month}. One time per person. You pay on Stripe's page.`}</p> : null}
    </section>
  );
}

function Claim({ close }: { close: () => void }) {
  // The window keeps the prices it has when an answer comes without them for a moment, and when the offer is switched off meanwhile.
  const billing = useBilling(), now = useClaim(), sent = priced(billing?.offer), [kept, keep] = useState(sent);
  const offer: Shown | null = sent || (kept && billing?.signedIn && !billing.space?.paid ? { ...kept, state: billing.offer?.state === 'off' ? 'off' : kept.state } : null), done = Boolean(billing && !offer);
  if (sent && sent !== kept) keep(sent);
  useEffect(() => { if (done) close(); }, [done, close]);
  if (!offer) return null;
  const first = money(offer.first), { deal } = standing(offer, now);
  const rows: [ReactNode, string, string][] = [
    [PHONE, t('Your desk on your phone'), t('Any phone browser, while your computer is on.')],
    [BELL, t('Alerts on your phone'), t('When an agent needs you or answers you.')],
    [SCREENS, t('All your computers in step'), t('The same agents, chats and tasks.')],
    [CLOUD, t('A private cloud copy'), t('New computer? Sign in and it is all back.')],
    [PICTURE, t('1 GB for pictures and files'), t('You can add more any time.')],
  ];
  return (
    <Box className="ofr" title={t('Use Rex Desk like its creator.')} close={close}
      sub={deal ? <Strong text={t`Full power: your phone, all your computers, one team. First month ${first}.`} price={first} /> : t('Full power: your phone, all your computers, one team.')}>
      <div className="ofr-two">
        <div><h3>{t('What you get')}</h3><ul className="ofr-get">{rows.map(([icon, title, text]) => <li key={title}><span className="ofr-ic">{icon}</span><span><b>{title}</b><small>{text}</small></span></li>)}</ul></div>
        <Pay offer={offer} />
      </div>
    </Box>
  );
}

let shown = false;
export function showClaim() {
  if (shown) return; shown = true; useClaim.setState({ error: '', still: false });
  showBox(close => <Claim close={() => { shown = false; close(); }} />);
}
