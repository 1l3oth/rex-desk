import { useEffect, useState, type ReactNode } from 'react';
import { nav } from '../../classic/open';
import { t } from '../../lib/i18n';
import { Box, showBox } from '../net/bits';
import { Strong } from './bits';
import { claim, money, nextMonths, priced, useBilling, useClaim, type Priced } from './offer';
import '../../styles/offer.css';

const Icon = ({ children }: { children: ReactNode }) => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
const PHONE = <Icon><rect x="7" y="2.5" width="10" height="19" rx="2.2" /><path d="M11 18.5h2" /></Icon>;
const BELL = <Icon><path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z" /><path d="M10 20a2.2 2.2 0 0 0 4 0" /></Icon>;
const SCREENS = <Icon><path d="M10 13H4a1.5 1.5 0 0 1-1.5-1.5v-6A1.5 1.5 0 0 1 4 4h10a1.5 1.5 0 0 1 1.5 1.500V7M6 17h4" /><rect x="13" y="10" width="8.5" height="7" rx="1.3" /><path d="M12.5 20h9.5" /></Icon>;
const CLOUD = <Icon><path d="M7 18a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18 10.5a3.8 3.8 0 0 1-.6 7.500z" /><path d="m9.5 13.5 2 2 3.5-3.5" /></Icon>;
const PICTURE = <Icon><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.5" /><path d="m4 17 5-4 3.5 2.500L16 12l4.5 4" /></Icon>;
const TAG = <Icon><path d="M3.5 11V4.500a1 1 0 0 1 1-1H11l9.5 9.5-7.5 7.500z" /><circle cx="8" cy="8" r="1.2" /></Icon>;

// Why a try gave no plan. Nothing was charged in any of these.
function why(reason: string, first: string, month: string): [string, string] {
  const normal = t`Nothing was charged. You can get Plus for ${month} a month.`;
  switch (reason) {
    case 'used': case 'twice': return [t`The ${first} month was used before`, normal];
    case 'card': return [t`This card already had its ${first} month`, normal];
    case 'card_refused': return [t('Your bank did not accept the card'), t('Nothing was charged. Try again, or use another card.')];
    case 'full': return [t('Rex Desk Plus is full right now'), t('Nothing was charged. Try again tomorrow.')];
    case 'off': return [t`The ${first} month has ended`, normal];
    default: return [t('That did not work'), t('Nothing was charged. Try again in a minute.')];
  }
}
const Said = ({ words: [title, text] }: { words: [string, string] }) => <div className="ofr-said" role="status"><b>{title}</b><span>{text}</span></div>;

function Pay({ offer }: { offer: Priced }) {
  const { at, url, busy, error } = useClaim(), [from, pays] = nextMonths(offer);
  const first = money(offer.first), month = money(offer.month), open = offer.state === 'open';
  const waiting = Boolean(at) || offer.last?.state === 'charging', ended = !waiting && offer.last && ['refused', 'failed'].includes(offer.last.state) ? offer.last.reason || 'busy' : '';
  const said = offer.state === 'full' ? why('full', first, month) : offer.state === 'used' ? why('used', first, month) : ended ? why(ended, first, month) : null;
  const plain = () => nav.open?.('settings', 'plan');
  return (
    <section className="ofr-pay" aria-label={t('Price')}>
      <dl>
        <div><dt>{t('Rex Desk Plus, 1 month')}</dt><dd>{month}</dd></div>
        {open ? <><div className="ofr-code"><dt>{TAG}{t`Code ${offer.code} added`}</dt><dd>−{money(offer.off)}</dd></div>
          <div className="ofr-today"><dt>{t('Pay today')}</dt><dd>{first}</dd></div>
          <div className="ofr-then"><dt>{from}</dt><dd>{pays}</dd></div></> : null}
      </dl>
      {said ? <Said words={said} /> : null}
      {waiting ? <div className="ofr-wait" role="status"><span className="pl-spin" aria-hidden="true"></span><span><b>{t('Waiting for your payment')}</b><small>{t('Finish paying on the Stripe page in your browser. Rex Desk Plus turns on here by itself.')}</small></span></div> : null}
      {waiting && url ? <a className="ctl" href={url} target="_blank" rel="noopener">{t('Open the payment page again')}</a> : null}
      {open && !waiting ? <button type="button" className="ctl main ofr-go" disabled={busy} onClick={() => void claim()}>{t`Unlock full power for ${first}`}</button> : null}
      {offer.state === 'used' || ended && ended !== 'full' && open ? <button type="button" className={`ctl ${open ? '' : 'main ofr-go'}`} onClick={plain}>{t`Get Plus for ${month} a month`}</button> : null}
      {error && !said ? <p className="ofr-error" role="alert">{error}</p> : null}
      {open ? <p>{t`Cancel any time. We remind you before the first ${month}. One time per person. You pay on Stripe's page.`}</p> : null}
    </section>
  );
}

function Claim({ close }: { close: () => void }) {
  // The prices can be missing from an answer for a moment: the window then keeps the ones it has.
  const billing = useBilling(), sent = priced(billing?.offer), [kept, keep] = useState(sent), offer = sent || (billing && !billing.offer && !billing.space?.paid ? kept : null), done = Boolean(billing && !offer);
  if (sent && sent !== kept) keep(sent);
  useEffect(() => { if (done) close(); }, [done, close]);
  if (!offer) return null;
  const first = money(offer.first);
  const rows: [ReactNode, string, string][] = [
    [PHONE, t('Your desk on your phone'), t('Any phone browser, while your computer is on.')],
    [BELL, t('Alerts on your phone'), t('When an agent needs you or answers you.')],
    [SCREENS, t('All your computers in step'), t('The same agents, chats and tasks.')],
    [CLOUD, t('A private cloud copy'), t('New computer? Sign in and it is all back.')],
    [PICTURE, t('1 GB for pictures and files'), t('You can add more any time.')],
  ];
  return (
    <Box className="ofr" title={t('Use Rex Desk like its creator.')} close={close}
      sub={offer.state === 'open' ? <Strong text={t`Full power: your phone, all your computers, one team. First month ${first}.`} price={first} /> : t('Full power: your phone, all your computers, one team.')}>
      <div className="ofr-two">
        <div><h3>{t('What you get')}</h3><ul className="ofr-get">{rows.map(([icon, title, text]) => <li key={title}><span className="ofr-ic">{icon}</span><span><b>{title}</b><small>{text}</small></span></li>)}</ul></div>
        <Pay offer={offer} />
      </div>
    </Box>
  );
}

let shown = false;
export function showClaim() {
  if (shown) return; shown = true; useClaim.setState({ error: '' });
  showBox(close => <Claim close={() => { shown = false; close(); }} />);
}
