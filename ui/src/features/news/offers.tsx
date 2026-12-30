import { useState } from 'react';
import { t } from '../../lib/i18n';
import { useUi } from '../../lib/ui-store';
import { useNews, useStamp, wantOffers } from './data';

/** "Show me offers": in the settings of Notifications, and under an offer. */
export function OffersSwitch() {
  const known = useNews(useStamp()), [next, setNext] = useState<boolean | null>(null);
  const turn = async (on: boolean) => {
    setNext(on);
    try { await wantOffers(on); } catch (error) { useUi.getState().say((error as Error).message, true); }
    setNext(null);
  };
  return (
    <label className="nt-switch news-offers"><input type="checkbox" checked={next ?? known?.offers ?? true} disabled={!known} onChange={event => { void turn(event.target.checked); }} />
      <span className="nt-track" aria-hidden="true" /><span className="nt-lbl">{t('Show me offers')}<small>{t('Updates, news and guides still come.')}</small></span></label>
  );
}

/** Says in the tab "Rex Desk" why no offer is there. */
export function OffersOff() {
  return useNews(useStamp())?.offers === false ? <p className="news-off" role="status">{t('Offers are off. Turn them on again in Settings.')}</p> : null;
}
