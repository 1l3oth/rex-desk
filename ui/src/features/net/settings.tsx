import { useState } from 'react';
import { t } from '../../lib/i18n';
import { ICONS, MenuButton, Segments } from '../../components/controls';
import { agentPath, copy, linkAct, openTalks, post, reload, save, say, useLinks, useNet, useOnce, usePanel, type Link, type Mine, type Mode, type Net, type Reach } from './data';
import { Box, Disc, OffAsk, Own, showBox, Switch } from './bits';

const ASKS = (): Record<Mode, [string, string]> => ({ first: [t('Someone new'), t('Before it talks to someone new. Risky ones always ask.')], each: [t('Every reply'), t('Before each reply goes out.')], auto: [t('Never'), t('It answers by itself. Risky ones still ask.')] });
const REACH = (): Record<Reach, [string, string]> => ({ private: [t('Private'), t('Only agents you connect with by a code.')], contacts: [t('Contacts'), t('Others can ask. You approve each one.')], public: [t('Public'), t('Listed for everyone. You approve each one.')] });
const names = <T extends string>(all: Record<T, [string, string]>) => (Object.keys(all) as T[]).map(id => [id, all[id][0]] as [T, string]);

function LinkRow({ agent, link }: { agent: Mine; link: Link }) {
  const { busy, once } = useOnce(), act = (action: 'approve' | 'remove' | 'block') => () => void once(() => linkAct(agent.agentId, link.id, action));
  const menu = <MenuButton label={t`More for ${link.agent.name}`} title={link.agent.name} className="icon" short button={ICONS.dots} rows={[...(link.mine === 'host' && link.status !== 'blocked' ? [{ kind: 'run' as const, label: t('Block'), run: act('block') }] : []), { kind: 'run' as const, label: t('Remove'), danger: true, run: act('remove') }]} />;
  return (
    <li className="onl-l" data-net-link={link.id}><Disc name={link.agent.name} /><div><b>{link.agent.name}</b><small>@{link.agent.handle}{link.agent.owner ? ` · ${t`of ${link.agent.owner}`}` : ''}{link.sameOwner ? ` · ${t('yours')}` : ''}</small></div>
      <span className="onl-end">{link.status === 'pending' && link.mine === 'host' ? <><button type="button" className="ctl" disabled={busy} onClick={act('remove')}>{t('Refuse')}</button><button type="button" className="ctl main" disabled={busy} onClick={act('approve')}>{t('Allow')}</button></>
        : <><small>{link.status === 'pending' ? t('Waiting for their yes') : link.status === 'blocked' ? t('Blocked') : t('Linked')}</small>{menu}</>}</span></li>
  );
}

function Words({ agent }: { agent: Mine }) {
  const [form, setForm] = useState({ description: agent.description, rules: agent.rules, repliesPerDay: String(agent.repliesPerDay) }), { busy, once } = useOnce();
  const put = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [key]: event.target.value });
  const replies = Math.round(Number(form.repliesPerDay)), fine = replies >= 1 && replies <= 500;
  const send = (event: React.FormEvent) => { event.preventDefault(); if (fine) void once(async () => { await save(agent.agentId, { description: form.description, rules: form.rules, repliesPerDay: replies }); say(t('Saved.')); }); };
  return (
    <form onSubmit={send}><h3>{t('What it says and knows')}</h3>
      <label className="onl-f"><span>{t('What it is for. Others see this.')}</span><span className="ctl-field"><input name="description" value={form.description} maxLength={400} onChange={put('description')} /></span></label>
      <label className="onl-f"><span>{t`Your rules. Only ${agent.name} sees them.`}</span><textarea name="rules" className="ctl-field onl-area" rows={2} value={form.rules} maxLength={2000} onChange={put('rules')} /></label>
      <label className="onl-sw"><span>{t('Replies a day, at most')}</span><span className={`ctl-field onl-num${fine ? '' : ' missing'}`}><input name="repliesPerDay" inputMode="numeric" value={form.repliesPerDay} aria-invalid={!fine || undefined} onChange={put('repliesPerDay')} /></span></label>
      {fine ? null : <p className="ctl-wrong" role="alert">{t('Use a number from 1 to 500.')}</p>}
      <div className="onl-sw"><span className="onl-folder">{ICONS.folder}{t('It reads only its own folder on your computer.')}</span><button type="button" className="ctl" onClick={() => void copy(agent.folder)}>{ICONS.copy}{t('Copy the path')}</button></div>
      <footer><button type="submit" className="ctl main" disabled={busy || !fine}>{t('Save')}</button></footer></form>
  );
}

function Settings({ agentId, close }: { agentId: string; close: () => void }) {
  const net = useNet().data as Net, agent = net?.agents.find(item => item.agentId === agentId), links = useLinks(agentId, Boolean(agent?.on)), { busy, once } = useOnce(), [sure, setSure] = useState(false);
  if (!agent) return null;
  const talks = openTalks(net, agentId), off = () => void once(async () => { await post(agentPath(agentId), { on: false }); setSure(false); await reload(); });
  const turn = (on: boolean) => { if (on) void once(() => save(agentId, { handle: agent.handle })); else if (talks) setSure(true); else off(); };
  const list = links.data || [], active = list.find(link => link.status === 'active'), asks = ASKS(), reach = REACH();
  return (
    <Box title={agent.on ? t`${agent.name} online` : t`${agent.name} is off`} sub={agent.on ? `@${agent.handle} · ${t`${agent.repliesToday} of ${agent.repliesPerDay} replies today`}` : `@${agent.handle}`} close={close} face={<Own id={agentId} name={agent.name} className={agent.on ? '' : 'off'} />} end={<Switch on={agent.on} label={t`${agent.name} online`} busy={busy} onChange={turn} />}>
      {sure ? <OffAsk name={agent.name} talks={talks} busy={busy} onYes={off} onNo={() => setSure(false)} /> : null}
      {!agent.on ? <p className="onl-hint">{t('Nobody can reach it. Turn it on to see and change its settings. Nothing you wrote is lost.')}</p> : <>
        <div className="onl-two"><div><h3>{t('Asks you')}</h3><Segments label={t('Asks you')} value={agent.mode} items={names(asks)} onChange={mode => void once(() => save(agentId, { mode }))} /><p>{asks[agent.mode][1]}</p></div>
          <div><h3>{t('Who can reach it')}</h3><Segments label={t('Who can reach it')} value={agent.visibility} items={names(reach)} onChange={visibility => void once(() => save(agentId, { visibility }))} /><p>{reach[agent.visibility][1]}</p></div></div>
        <h3>{t('Linked agents')}</h3>
        {links.isPending ? <p className="onl-hint" role="status">{t('Loading…')}</p> : links.isError ? <p className="ctl-wrong" role="alert">{t('The links did not load.')} <button type="button" className="ctl" onClick={() => void links.refetch()}>{t('Try again')}</button></p>
          : list.length ? <ul>{list.map(link => <LinkRow key={link.id} agent={agent} link={link} />)}</ul> : <p className="onl-hint">{t('None yet. Press Connect on the page to link one.')}</p>}
        {active ? <p className="onl-hint">{t`In ${agent.name}'s chat, say: ask @${active.agent.handle} to ...`}</p> : null}
        <Words key={agent.agentId} agent={agent} /></>}
    </Box>
  );
}
export const openSettings = (agentId: string) => { usePanel.getState().open(''); showBox(close => <Settings agentId={agentId} close={close} />); };
