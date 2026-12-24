import { useMemo } from 'react';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { ICONS } from '../../components/controls';
import { Strong } from './bits';
import { closeOffer, howLong, longestWait, money, openClaim, priced, useBilling } from './offer';
import '../../styles/offer.css';

// Shown one time, in its own place above the tools of the list. Its button and its X both close it for good.
export function OfferCard() {
  const offer = priced(useBilling()?.offer), on = offer?.state === 'open' && !offer.closed;
  return on ? <Card first={money(offer.first)} /> : null;
}
function Card({ first }: { first: string }) {
  const { data: snap } = useSnapshot();
  const wait = useMemo(() => snap ? longestWait(snap as Parameters<typeof longestWait>[0]) : null, [snap]);
  const title = !wait ? t('Use Rex Desk at full power.') : wait.ok ? t`${wait.name} waited ${howLong(wait.ms)} for your OK.` : t`${wait.name} waited ${howLong(wait.ms)} for your answer.`;
  return (
    <section className="ofr-card" aria-label={title}>
      <button type="button" className="ctl icon" aria-label={t('Close')} title={t('Close')} onClick={closeOffer}>{ICONS.cross}</button>
      <b>{title}</b>
      <p>{wait ? <>{wait.ok ? t('Next time, say yes from your phone.') : t('Next time, answer from your phone.')} </> : null}<Strong text={t`First month ${first}.`} price={first} /></p>
      <button type="button" className="ctl main" onClick={() => { openClaim(); closeOffer(); }}>{t('Show me how')}</button>
    </section>
  );
}
