import { useEffect, useReducer } from 'react';
import { t } from '../lib/i18n';
import { api } from '../lib/api';
import { useUi } from '../lib/ui-store';
import { askConfirm } from '../../../public/confirm.js';
import { checkWebPush, hidePhoneCard, loadPhones, onPhone, onWebPush, phoneCardView, phonesView, removePhone, testWebPush, thisPhone, turnOnWebPush, webPushCtx, webPushList, webPushState, webPushView, type WebPushView } from '../lib/webpush';

// Phone notifications: the row with its one button, the account's phones, and the one-time card on a phone.
export function useWebPush() {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onWebPush(redraw), []);
  useEffect(() => { const ctx = webPushCtx(api); if (!webPushState.checked) void checkWebPush(ctx); if (!webPushList.asked) void loadPhones(ctx); }, []);
}
const ctx = () => webPushCtx(api);
const press = (action: string) => {
  const job = action === 'nt-wp-on' ? turnOnWebPush(ctx()) : action === 'nt-wp-test' ? testWebPush(ctx()) : (() => { webPushState.checked = false; webPushState.note = ''; return checkWebPush(ctx()); })();
  void job.catch((error: Error) => useUi.getState().say(error.message, true));
};

function Row({ view }: { view: WebPushView }) {
  const action = view.action;
  return (
    <div className="nt-wp" data-wp-state={view.state}>
      <div className="nt-wp-row"><span className="nt-lbl"><b>{view.title}</b>{view.help ? <small>{view.help}</small> : null}</span>
        {!action ? null : 'busy' in action ? <button type="button" className="btn small" disabled>{action.busy}</button>
          : <button type="button" className={`btn small${action.primary ? ' primary' : ''}`} onClick={() => press(action.action)}>{action.label}</button>}</div>
      {view.steps.length ? <ol className="nt-steps nt-wp-steps">{view.steps.map(step => <li key={step}>{step}</li>)}</ol> : null}
      {view.note ? <p className={`small ${view.note.bad ? 'warn-text' : 'muted'} nt-wp-note`} role="status">{view.note.text}</p> : null}
      {view.desk ? <p className="small warn-text nt-wp-note">{view.desk}</p> : null}
    </div>
  );
}
export const WebPushRow = ({ deskError, seen }: { deskError: string; seen: boolean }) => <Row view={webPushView(deskError, undefined, { seen })} />;

async function remove(id: string, name: string) {
  const mine = id === thisPhone();
  const ask = mine ? `${t('Remove this phone?')}\n\n${t('This phone stops getting Rex Desk notices. You can turn them on again here.')}`
    : `${t`Remove ${name || t('Phone')}?`}\n\n${t('It stops getting Rex Desk notices from every computer. To get them again, turn them on from that phone.')}`;
  if (await askConfirm(ask, { ok: t('Remove') })) await removePhone(ctx(), id);
}
export function Phones() {
  const view = phonesView();
  if (!view) return null;
  if (view.kind === 'signed-out') return <div className="nt-wp-list"><p className="small muted nt-wp-empty">{t('Sign in to Rex Desk to see the phones that get notices.')}</p></div>;
  const head = <p className="nt-wp-head">{t('Phones that get notices')}</p>;
  const note = view.note ? <p className={`small ${view.note.bad ? 'warn-text' : 'muted'} nt-wp-note`} role="status">{view.note.text}</p> : null;
  if (view.kind === 'failed') return <div className="nt-wp-list">{head}<div className="nt-wp-row"><span className="nt-lbl"><small className="warn-text">{t`Could not load your phones: ${view.error}`}</small></span><button type="button" className="btn small" onClick={() => { webPushList.error = ''; void loadPhones(ctx()); }}>{t('Try again')}</button></div>{note}</div>;
  if (view.kind === 'loading') return <div className="nt-wp-list">{head}<p className="small muted nt-wp-empty" role="status">{t('Looking up your phones…')}</p>{note}</div>;
  if (view.kind === 'empty') return <div className="nt-wp-list">{head}<p className="small muted nt-wp-empty">{t('No phone gets notices yet. Turn them on from Rex Desk on the phone.')}</p>{note}</div>;
  return <div className="nt-wp-list">{head}<ul className="nt-wp-phones">{view.phones.map(phone => (
    <li className="nt-wp-phone" data-phone={phone.id} key={phone.id}><span className="nt-lbl"><b>{phone.name}{phone.mine ? <> <span className="nt-wp-me">{t('This phone')}</span></> : null}</b>{phone.added ? <small>{t`Added ${phone.added}`}</small> : null}</span>
      <button type="button" className="btn small quiet danger" disabled={view.locked} onClick={() => void remove(phone.id, phone.name)}>{phone.busy ? t('Removing…') : t('Remove')}</button></li>
  ))}</ul>{note}</div>;
}

// On Rex Agent's chat on a phone, once: Turn on, with its three steps.
// The phone's chat list is where the app opens, so a reinstalled app asks there; computers draw nothing and ask nothing.
export function PhoneListCard() { return onPhone() ? <PhoneCard /> : null; }
export function PhoneCard() {
  useWebPush();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const card = phoneCardView();
  if (!card) return null;
  return (
    <section className="card nt-card nt-wp-card" data-wp-card><h3>{card.title}</h3>
      {card.steps.length ? <ol className="nt-steps nt-wp-steps">{card.steps.map(step => <li key={step}>{step}</li>)}</ol> : null}
      <Row view={card.row} />
      <div className="nt-chips"><button type="button" className="btn small quiet" onClick={() => { hidePhoneCard(); redraw(); }}>{card.close}</button></div>
    </section>
  );
}
