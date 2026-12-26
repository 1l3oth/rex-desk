import { useState } from 'react';
import { nameList, t } from '../../lib/i18n';
import { day } from '../../lib/signing';
import { BRANDS } from '../signin/parts';
import { Group } from './bits';
import { Do, Foot, Inner, Row, useRun, type LineName } from './inner';
import { change, Marked, newCodes, undoIt, type Left, type PageProps } from './signing-do';

type Key = { id: string; line?: LineName; mark?: React.ReactNode; title: string; madeAt: string; here?: boolean; no: () => Promise<unknown> };

/** After "It was not me": is every key that is left really this person's? */
export function LeftKeys({ now, go, left }: PageProps & { left: Left }) {
  const { busy, run } = useRun(), [said, setSaid] = useState<Record<string, 'yes' | 'no'>>({});
  const say = (id: string, answer: 'yes' | 'no') => setSaid(before => ({ ...before, [id]: answer }));
  const keys: Key[] = [
    ...left.passkeys.map(({ id, name, madeAt, here }): Key => ({ id, line: 'passkey', title: name, madeAt, here, no: () => change('passkeyRemove', { id }) })),
    ...(left.code ? [{ id: 'code', line: 'phone' as const, title: t('Code from your phone'), ...left.code, no: () => change('codeRemove') }] : []),
    ...(left.backup ? [{ id: 'backup', line: 'list' as const, title: t('Backup codes'), ...left.backup, no: () => newCodes(go, { then: { at: 'left', left: { ...left, backup: null } } }) }] : []),
    ...left.accounts.map(({ id, provider, madeAt }): Key => ({ id, line: 'lock', mark: provider === 'google' || provider === 'github' ? BRANDS[provider].mark : undefined, title: Marked[provider] || t('Password of your account'), madeAt, no: () => change('accountRemove', { id }) })),
  ];
  const { code, backup, passkeys } = left.removed, gone = [code && t('the code from your phone'), backup && t('your backup codes'), passkeys.length ? t('passkeys that were added') : ''].filter(Boolean) as string[];
  return (
    <Inner feature="signing-left" back={t('Signing in')} onBack={() => go({ at: 'home' })} title={keys.length ? t('Are these yours?') : t('Everyone else is signed out')}
      lead={!keys.length ? t('There is no key left. You sign in with a code by mail, and you can add your own keys again.') : left.kept ? t('Everyone else is signed out. We took no key away, because we cannot tell which ones are yours. Look at each one.') : t('Everyone else is signed out. These keys are left. Look at each one.')}>
      {left.undo && now.undo ? <Group><Row line="shield" title={t('Did somebody else turn the second step on?')} text={t('Then turn it off again first, with a code we send to your mail.')}><Do id="undo" busy={busy} onClick={run(() => undoIt({ now, go }))}>{t('Turn it off again')}</Do></Row></Group> : null}
      {keys.length ? <Group>{keys.map(({ id, line, mark, title, madeAt, here, no }) => <Row key={id} line={line} mark={mark} title={title} text={here ? t`Added on this computer on ${day(madeAt)}` : t`Added on ${day(madeAt)}`}>
        {said[id] ? <small className="in-said" role="status">{said[id] === 'yes' ? t('Yours') : t('Taken away')}</small>
          : <><Do id={`yes-${id}`} label={t`Yes, ${title} is mine`} onClick={() => say(id, 'yes')}>{t('Yes')}</Do><Do id={`no-${id}`} label={t`No, ${title} is not mine`} busy={busy} onClick={run(async () => { if (await no()) say(id, 'no'); })}>{t('No')}</Do></>}</Row>)}</Group> : null}
      {gone.length ? <p>{t`Taken away: ${nameList(gone)}. Set up your own again.`}</p> : null}
      <Foot><button type="button" className="btn primary" data-do="done" onClick={() => go({ at: 'home' })}>{t('Done')}</button></Foot>
    </Inner>
  );
}
