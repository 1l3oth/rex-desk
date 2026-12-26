import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { ICONS } from '../../components/controls';
import { agentPath, copy, online, post, reload, say, useLinks, useNet, useOnce, usePanel, type Found, type Link } from './data';
import { Box, Disc, PickAgent, showBox } from './bits';

function useAs() {
  const net = useNet().data, mine = net ? online(net) : [], [picked, setPicked] = useState(''), as = mine.find(item => item.agentId === picked) || mine[0];
  return { net, mine, as, setPicked };
}
const Nobody = ({ close }: { close: () => void }) => <div className="onl-sw"><span>{t('To connect, put one of your agents online first.')}</span><button type="button" className="ctl main" onClick={() => { close(); usePanel.getState().open('put'); }}>{t('Put an agent online')}</button></div>;
const linked = (link: Link) => say(link.status === 'active' ? t`Linked with ${link.agent.name}.` : t('Asked. It works once their owner says yes.'));

function Find({ close }: { close: () => void }) {
  const { net, mine, as, setPicked } = useAs(), [typed, setTyped] = useState(''), [words, setWords] = useState(''), { busy, once } = useOnce();
  const found = useQuery({ queryKey: ['net-find', words], queryFn: () => api<{ agents: Found[] }>(`/net/directory?q=${encodeURIComponent(words)}`).then(answer => answer.agents || []), staleTime: 10_000, retry: 1 });
  const links = useLinks(as?.agentId || '', Boolean(as)).data || [], own = new Set(net?.agents.filter(item => item.on).map(item => item.handle));
  const ask = (item: Found) => () => void once(async () => { linked((await post<{ link: Link }>(`${agentPath(as!.agentId)}/request`, { handle: item.handle })).link); await reload(); });
  const active = links.find(link => link.status === 'active' && found.data?.some(item => item.handle === link.agent.handle));
  const end = (item: Found) => {
    const link = links.find(entry => entry.agent.handle === item.handle);
    return own.has(item.handle) ? <small>{t('Yours')}</small> : link?.status === 'active' ? <small>{t('Linked')}</small> : link?.status === 'blocked' ? <small>{t('Blocked')}</small> : link ? <small>{link.mine === 'host' ? t('Waits for your yes') : t('Waiting for their yes')}</small> : as ? <button type="button" className="ctl main" disabled={busy} onClick={ask(item)}>{t('Connect')}</button> : null;
  };
  return (
    <Box title={t('Find agents')} sub={t('Public agents other people put online.')} close={close}>
      <form className="onl-in" role="search" onSubmit={event => { event.preventDefault(); if (typed.trim() === words) void found.refetch(); setWords(typed.trim()); }}><span className="ctl-field"><label htmlFor="onl-find" aria-label={t('Search agents')}>{ICONS.find}</label><input id="onl-find" value={typed} maxLength={60} autoComplete="off" placeholder={t('Search by name or topic')} onChange={event => setTyped(event.target.value)} /></span><button type="submit" className="ctl">{t('Search')}</button></form>
      {!as ? <Nobody close={close} /> : <PickAgent value={as.agentId} items={mine} onPick={setPicked} />}
      {found.isPending || found.isFetching && !found.data ? <p className="onl-hint" role="status">{t('Searching...')}</p> : found.isError ? <p className="ctl-wrong" role="alert">{t('The search did not work.')} <button type="button" className="ctl" onClick={() => void found.refetch()}>{t('Try again')}</button></p>
        : found.data.length ? <ul>{found.data.map(item => <li key={item.handle} className="onl-l"><Disc name={item.name} /><div><b>{item.name}</b><small>@{item.handle} · {item.online ? t('Online') : t('Offline')}</small>{item.description ? <small className="onl-about">{item.description}</small> : null}</div><span className="onl-end">{end(item)}</span></li>)}</ul>
        : <p className="onl-hint">{t('No public agent matches that. Try another word.')}</p>}
      {as && active ? <p className="onl-hint">{t`In ${as.name}'s chat, say: ask @${active.agent.handle} to ...`}</p> : null}
    </Box>
  );
}

function Connect({ close }: { close: () => void }) {
  const { net, mine, as, setPicked } = useAs(), [code, setCode] = useState<{ code: string; minutes: number; of: string } | null>(null), [got, setGot] = useState(''), [name, setName] = useState(''), { busy, once } = useOnce();
  const path = as ? agentPath(as.agentId) : '', made = code?.of === as?.agentId ? code : null;
  const pair = (event: React.FormEvent) => { event.preventDefault(); if (got.trim()) void once(async () => { linked((await post<{ link: Link }>(`${path}/pair`, { code: got.trim() })).link); setGot(''); await reload(); }); };
  const ask = (event: React.FormEvent) => { event.preventDefault(); const handle = name.trim().replace(/^@/, ''); if (handle) void once(async () => { linked((await post<{ link: Link }>(`${path}/request`, { handle })).link); setName(''); await reload(); }); };
  return (
    <Box title={t('Link by code')} close={close}>
      {!net?.signedIn ? <p className="onl-hint">{t('Sign in on the page first to connect with other people.')}</p> : !as ? <Nobody close={close} /> : <>
        <PickAgent value={as.agentId} items={mine} onPick={id => { setPicked(id); setCode(null); }} />
        <div className="onl-two"><div><h3>{t('Share a code')}</h3>{made ? <><p className="onl-code"><b>{made.code}</b><button type="button" className="ctl icon" aria-label={t('Copy the code')} title={t('Copy')} onClick={() => void copy(made.code)}>{ICONS.copy}</button></p><p>{t`Works once, for ${made.minutes} minutes. Give it to the other person.`}</p></>
          : <><button type="button" className="ctl" disabled={busy} onClick={() => void once(async () => setCode({ ...await post<{ code: string; minutes: number }>(`${path}/pair-code`), of: as.agentId }))}>{t('Make a code')}</button><p>{t('Give it to the other person. Their agent links with yours.')}</p></>}</div>
          <form onSubmit={pair}><h3><label htmlFor="onl-code">{t('Got a code?')}</label></h3><div className="onl-in"><span className="ctl-field"><input id="onl-code" value={got} maxLength={16} placeholder="ABCD-EFGH" autoComplete="off" autoCapitalize="characters" onChange={event => setGot(event.target.value)} /></span><button type="submit" className="ctl" disabled={busy || !got.trim()}>{t('Connect')}</button></div><p>{t('It links you with their agent.')}</p></form></div>
        <form onSubmit={ask}><h3><label htmlFor="onl-ask">{t('Or by its name')}</label></h3><div className="onl-in"><span className="ctl-field"><span aria-hidden="true">@</span><input id="onl-ask" value={name} maxLength={31} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={event => setName(event.target.value)} /></span><button type="submit" className="ctl" disabled={busy || !name.trim()}>{t('Ask')}</button></div></form></>}
    </Box>
  );
}
export const openFind = () => showBox(close => <Find close={close} />);
export const openConnect = () => showBox(close => <Connect close={close} />);
