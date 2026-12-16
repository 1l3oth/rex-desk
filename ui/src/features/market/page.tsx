/* eslint-disable @typescript-eslint/no-explicit-any */
import { queryOptions, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { askConfirm } from '../../components/files/confirm';
import { Picker } from '../../components/picker';
import { Stage } from '../../classic/stage';
import { nav } from '../../classic/open';
import { useMarketUi } from './store';

const KINDS = () => [['', t('All')], ['pack', t('Team packs')], ['skill', t('Skills')], ['command', t('Commands')], ['hook', t('Hooks')], ['mcp', t('MCP')], ['connector', t('API')]];
const TAG = (item: any) => item.kind === 'pack' ? t('Team pack') : item.kind === 'mcp' ? t('MCP') : item.kind === 'connector' ? t('API') : item.kind === 'skill' ? (item.file ? t('Skill file') : t('Skill')) : item.kind === 'command' ? t('Command') : t('Hook');
const KIND_ASK: Record<string, string> = { mcp: 'an MCP server', connector: 'an API connection (a connector that uses a key)', skill: 'a skill', command: 'a slash command', hook: 'a hook', pack: 'a team pack (a ready-made AI team)' };
const WHAT = (): Record<string, string> => ({ pack: t('What is a team pack?'), skill: t('What is a skill?'), command: t('What is a command?'), hook: t('What is a hook?'), mcp: t('What is an MCP server?'), connector: t('What is an API connection?') });
const GROUPS = (): Record<string, string> => ({ work: t('Tasks and boards'), chat: t('Messages and mail'), code: t('Code and pull requests'), docs: t('Docs and files'), tools: t('Developer tools'), tasks: t('Tasks') });
const ADD_TABS = () => [['line', t('Install line')], ['skill-file', t('Skill file')], ['command', t('Command')], ['hook', t('Hook')]];
const HOOK_EVENTS = () => [['PreToolUse', t('Before a tool runs')], ['PostToolUse', t('After a tool runs')], ['UserPromptSubmit', t('When you send a message')], ['Stop', t('When the agent finishes')], ['SessionStart', t('When a chat starts')], ['Notification', t('When the agent needs you')]];
const AI_NAMES: Record<string, string> = { claude: 'Claude Code', openrouter: 'OpenRouter', codex: 'Codex', gemini: 'Gemini', get local() { return t('Local AI'); } };
const ADDS: Record<string, string> = { 'skill-file': 'add-skill-file', command: 'add-command', hook: 'add-hook' };

const Svg = ({ children }: { children: React.ReactNode }) => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
const ICONS: Record<string, React.ReactNode> = {
  pack: <Svg><circle cx="8" cy="8" r="3" /><circle cx="16.5" cy="9.5" r="2.5" /><path d="M3 19c0-3 2.2-5 5-5s5 2 5 5M13.5 19c.2-2.4 1.5-4 3-4s3 1.4 3.5 4" /></Svg>,
  skill: <Svg><path d="M5 4h10l4 4v12H5z" /><path d="M15 4v4h4M8.5 13h7M8.5 16.5h5" /></Svg>,
  command: <Svg><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M14 8.5l-4 7" /></Svg>,
  hook: <Svg><path d="M13 3 6 13.5h5.5L10.5 21 18 10h-5.5z" /></Svg>,
  mcp: <Svg><path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5" /></Svg>,
  connector: <Svg><circle cx="8" cy="12" r="3.5" /><path d="M11.5 12H21M17.5 12v3M20.5 12v2.5" /></Svg>,
};
const PLUS = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;

const itemKey = (item: any) => `${item.kind}:${item.kind === 'hook' ? item.id : item.name}`;
const searchText = (item: any) => `${item.name} ${item.description || ''} ${TAG(item)}`.toLowerCase();
const shown = (item: any, query: string, kind: string) => (!kind || item.kind === kind) && (!query || searchText(item).includes(query));
const teamItems = (teams: any[]) => [{ value: '', label: t('All teams') }, ...teams.map(team => ({ value: team.id, label: t`Only ${team.name}`, hint: team.agents === 1 ? t('1 agent') : t`${team.agents} agents` }))];
const teamName = (teams: any[], id: string) => teams.find(team => team.id === id)?.name || id;
const toast = (text: string, bad = false) => useUi.getState().say(text, bad);

const marketQuery = queryOptions({ queryKey: ['market'], queryFn: () => api<any>('/market', { timeout: 20_000 }) });
// The toolbox check also asks each MCP server for its tools; once done, the list is read again so each server shows its tools.
const toolboxQuery = queryOptions({
  queryKey: ['toolbox'], staleTime: Infinity,
  queryFn: async () => { const box = await api<any>('/toolbox').catch(() => ({ servers: [], skills: [], commands: [] })); await queryClient.refetchQueries({ queryKey: ['market'], exact: true }); return box; },
});
const reload = async () => { queryClient.setQueryData(['market'], await api('/market')); };
const toolbox = async (data: Record<string, unknown>) => { const box = await api<any>('/toolbox', { method: 'POST', data }); queryClient.setQueryData(['toolbox'], box); return box; };

function removable(box: any, item: any) {
  if (item.kind === 'hook') return 'remove-hook';
  if (!box) return '';
  if (item.kind === 'skill') return box.skills?.find((entry: any) => entry.name === item.name)?.removable ? 'remove-skill' : '';
  if (item.kind === 'mcp') return box.servers?.find((entry: any) => entry.name === item.name)?.removable ? 'remove-server' : '';
  if (item.kind === 'command') return box.commands?.some((entry: any) => entry.name === item.name) ? 'remove-command' : '';
  return '';
}
function aiLine(item: any) {
  const names = (item.ai || []).map((id: string) => AI_NAMES[id] || (id === 'local' ? t('Local AI') : id));
  return names.length >= 5 ? '' : t`Works with ${names.length > 2 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(' and ')} only`;
}
const Ai = ({ item }: { item: any }) => { const line = aiLine(item); return line ? <span className="mk-ai">{line}</span> : null; };

async function askMain(text: string) {
  const snap = queryClient.getQueryData<any>(['state']) || {};
  const run = (snap.runs || []).find((item: any) => item.role === 'coordinator' && item.main && !item.roomAgent && item.computer === snap.computer) || (snap.runs || []).find((item: any) => item.main);
  if (run) await api(`/runs/${run.id}/say`, { method: 'POST', data: { text } }); else await api('/main', { method: 'POST', data: { prompt: text } });
  nav.open?.('main');
}
const explain = (kind: string, name = '', tag = '') => {
  const what = name ? `the ${tag} "${name}" in my Market (${KIND_ASK[kind] || 'a tool'})` : KIND_ASK[kind] || 'this';
  askMain(`What is ${what}? What does it do, and how do I use it in Rex Desk? Explain it like I am five with the eli5 skill, so I learn while I use it.`).catch(error => toast(error.message, true));
};
const manage = () => nav.open?.('settings', 'connectors');

async function getItem(install: string, team: string, name: string) {
  const ui = useMarketUi.getState();
  ui.set({ getting: name });
  try {
    const result = await toolbox({ what: 'install', text: install, ...(team ? { team } : {}) }); await reload();
    const bad = (result.check || []).find((item: any) => !item.ok);
    if (bad) toast(`${bad.name}: ${bad.error ? t(bad.error) : ''}`, true);
    else toast(team ? t`${name} is on for ${teamName(queryClient.getQueryData<any>(['market'])?.teams || [], team)}.` : t`${name} is on for all teams.`);
  } catch (error) { toast((error as Error).message, true); }
  finally { useMarketUi.getState().set({ getting: '' }); }
}

function Card({ item, about, foot, open = false }: { item: any; about: string; foot: React.ReactNode; open?: boolean }) {
  const name = item.kind === 'command' ? `/${item.name}` : item.name;
  return (
    <li className={`mk-card${item.error ? ' bad' : ''}`} data-kind={item.kind} data-open-pack={open ? '' : undefined}>
      <div className="mk-card-top">
        {item.icon ? <span className="mk-ico app"><img src={`/connectors/${item.icon}`} alt="" width="20" height="20" loading="lazy" decoding="async" /></span> : <span className={`mk-ico k-${item.kind}`}>{ICONS[item.kind] || ICONS.skill}</span>}
        <div className="mk-text"><span className="mk-name"><b title={name}>{name}</b><span className="mk-tag">{TAG(item)}</span></span>
          {item.error ? <span className="mk-bad">{t`Not working: ${item.error}`}</span> : <span className="mk-desc">{about}</span>}</div>
      </div>
      <div className="mk-card-foot">{foot}</div>
    </li>
  );
}

function Installed({ item, teams, box }: { item: any; teams: any[]; box: any }) {
  const name = item.kind === 'command' ? `/${item.name}` : item.name, remove = removable(box, item);
  const drop = async () => {
    if (!await askConfirm(t`Remove ${name}?`)) return;
    try { await toolbox({ what: remove, name: item.kind === 'hook' ? item.id : item.name }); await reload(); toast(t('Removed.')); } catch (error) { toast((error as Error).message, true); }
  };
  const where = async (team: string) => { try { queryClient.setQueryData(['market'], await api('/market/team', { method: 'POST', data: { key: itemKey(item), team } })); } catch (error) { toast((error as Error).message, true); } };
  const connected = item.orbit && (item.orbit.signedIn || item.orbit.goals);
  const control = item.remote ? <><span className="mk-state">{t('Not connected yet')}</span><button type="button" className="btn small" onClick={manage}>{t('Connect')}</button></>
    : item.orbit ? <><span className="mk-state">{connected ? t('Connected') : t('Not connected yet')}</span><button type="button" className="btn small" onClick={manage}>{connected ? t('Manage') : t('Connect')}</button></>
    : item.kind === 'connector' ? <><span className="mk-state">{item.enabled ? t('Connected') : t('Paused')}</span><button type="button" className="btn small" onClick={manage}>{t('Manage')}</button></>
    : item.fixed ? <span className="mk-state">{t('Always on for every team')}</span>
    : !teams.length ? <span className="mk-state">{t('On for all teams')}</span>
    : <span className="mk-where" title={t`Where ${name} is on`}><Picker compact label={t`Where ${name} is on`} items={teamItems(teams)} value={item.team || ''} onChange={value => void where(value)} /></span>;
  const about = item.orbit ? [item.orbit.signedIn || !item.orbit.goals ? t('Your goals, notes and knowledge') : '', item.orbit.goals === 1 ? t('Tasks of 1 goal') : item.orbit.goals ? t`Tasks of ${item.orbit.goals} goals` : ''].filter(Boolean).join(' · ')
    : item.remote ? t`Sign in with your ${item.name} account` : item.kind === 'mcp' && item.tools ? t`${item.tools} tools: ${item.description}` : item.description;
  return <Card item={item} about={about ?? ''} foot={<>
    <div className="mk-foot-main">{control}</div>
    <div className="mk-foot-side"><Ai item={item} />{item.team ? <span className="mk-team">{t`Only ${teamName(teams, item.team)}`}</span> : null}
      <button type="button" className="mk-link" onClick={() => explain(item.kind, name, TAG(item))}>{t('Ask AI')}</button>
      {remove ? <button type="button" className="mk-link mk-remove" onClick={() => void drop()}>{t('Remove')}</button> : null}</div>
  </>} />;
}

function Pick({ item, teams }: { item: any; teams: any[] }) {
  const getting = useMarketUi(state => state.getting);
  const get = getting === item.name ? <button type="button" className="btn small primary" disabled>{t('Getting…')}</button>
    : item.app ? <button type="button" className="btn small primary" onClick={manage}>{t('Get')}</button>
    : teams.length ? <span className="mk-get"><Picker compact label={t`Get ${item.name}`} placeholder={t('Get')} value="-" items={teamItems(teams).map(entry => ({ ...entry, label: entry.value ? entry.label : t('For all teams') }))} onChange={team => void getItem(item.install, team, item.name)} /></span>
    : <button type="button" className="btn small primary" onClick={() => void getItem(item.install, '', item.name)}>{t('Get')}</button>;
  return <Card item={item} about={item.app ? GROUPS()[item.group] || '' : t(item.description)} foot={<><div className="mk-foot-main">{get}</div><div className="mk-foot-side"><Ai item={item} /></div></>} />;
}

function PackDetail({ pack }: { pack: any }) {
  return (
    <section className="mk-pack" aria-label={t(pack.name)}>
      <div className="mk-pack-head"><span className={`mk-ico k-${pack.kind}`}>{ICONS.pack}</span><div className="mk-text"><span className="mk-name"><b>{t(pack.name)}</b><span className="mk-tag">{t('Team pack')}</span></span><span className="mk-desc">{t(pack.description)}</span></div>
        <button type="button" className="btn primary" disabled title={t('Team packs are coming soon')}>{t('Get')} · {t('Coming soon')}</button></div>
      <div className="mk-pack-body">
        <div><h4>{t('Agents and roles')}</h4><ul>{pack.agents.map(([name, role]: string[]) => <li key={name}><b>{t(name)}</b><span>{t(role)}</span></li>)}</ul></div>
        <div><h4>{t('Playbook')}</h4><ol className="mk-steps">{pack.playbook.map((step: string) => <li key={step}>{t(step)}</li>)}</ol></div>
        <div><h4>{t('Skills')}</h4><p>{pack.skills.map((name: string, index: number) => <span key={name}>{index ? ' ' : ''}<code>{name}</code></span>)}</p></div>
        <div><h4>{t('Setup')}</h4><p>{t(pack.setup)}</p></div>
      </div>
      <p className="mk-hint">{t('Team packs are made and checked by Rex Desk. Nothing is sold between users.')}</p>
    </section>
  );
}

function AddOwn({ teams }: { teams: any[] }) {
  const ui = useMarketUi(), { busy, result, addTab: tab, draft, set } = ui;
  const keep = (name: string) => ({ name, value: draft[name] || '', disabled: busy, onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set({ draft: { ...useMarketUi.getState().draft, [name]: event.target.value } }) });
  const field = (label: string, control: React.ReactNode) => <label className="mk-field"><span>{label}</span>{control}</label>;
  const name = (placeholder: string) => field(t('Name'), <input type="text" maxLength={60} autoComplete="off" spellCheck={false} placeholder={placeholder} {...keep('mk-name')} />);
  const forTeam = teams.length ? <span className="mk-for"><span>{t('For')}</span><Picker id="mk-add-team" compact label={t('Which teams')} items={teamItems(teams)} value={ui.addTeam} onChange={addTeam => set({ addTeam })} /></span> : null;
  const team = ui.addTeam ? { team: ui.addTeam } : {};
  const add = async () => {
    const text = (draft['mk-text'] || '').trim();
    set({ busy: true, result: null });
    try { const box = await toolbox({ what: ADDS[tab], name: (draft['mk-name'] || '').trim(), text, command: text, matcher: (draft['mk-matcher'] || '').trim(), event: ui.hookEvent, ...team }); set({ result: [{ ok: true, name: box.added }], draft: {} }); await reload(); }
    catch (error) { set({ result: [{ ok: false, name: t('Not added'), error: (error as Error).message }] }); }
    finally { set({ busy: false }); }
  };
  const install = async () => {
    const text = ui.line.trim();
    if (!text) { (document.querySelector('[name="mk-install"]') as HTMLElement | null)?.focus(); return; }
    set({ busy: true, result: null });
    try { const box = await toolbox({ what: 'install', text, ...team }); set({ result: box.check || [], ...((box.check || []).every((item: any) => item.ok) ? { line: '' } : {}) }); await reload(); }
    catch (error) { set({ result: [{ ok: false, name: t('Install'), error: (error as Error).message }] }); }
    finally { set({ busy: false }); }
  };
  const upload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; if (!file) return;
    void file.text().then(text => {
      const now = useMarketUi.getState().draft, guess = file.name.replace(/\.md$/i, '').replace(/^skill$/i, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
      set({ draft: { ...now, 'mk-text': text, ...(!now['mk-name'] && guess ? { 'mk-name': guess } : {}) } });
    });
  };
  const foot = (left: React.ReactNode, label: string) => <div className="mk-add-foot">{left || <span />}<span className="mk-add-go">{forTeam}<button type="button" className="btn primary small" disabled={busy} onClick={() => void add()}>{busy ? t('Adding…') : label}</button></span></div>;
  const body = tab === 'skill-file' ? <>
      <p className="mk-hint">{t('A skill can be just one SKILL.md file: steps an agent follows. Paste it or upload it, and give it a name.')}</p>{name('release-notes')}
      <textarea rows={6} spellCheck={false} aria-label={t('SKILL.md text')} placeholder={'---\nname: release-notes\ndescription: Write short release notes from the commits\n---'} {...keep('mk-text')} />
      {foot(<label className="btn small mk-upload">{t('Upload SKILL.md')}<input type="file" accept=".md,text/markdown,text/plain" hidden disabled={busy} onChange={upload} /></label>, t('Add skill'))}
    </> : tab === 'command' ? <>
      <p className="mk-hint">{t('A command is a saved message. Type / and its name in any chat, and the agent does what it says.')}</p>{name('review')}
      <textarea rows={4} spellCheck={false} aria-label={t('What the command says')} placeholder={t('Review my last change and list any bugs.')} {...keep('mk-text')} />
      {foot(null, t('Add command'))}
    </> : tab === 'hook' ? <>
      <p className="mk-hint">{t('A hook runs a command on this computer by itself at a set moment, like after every file an agent edits. Hooks work with Claude Code and OpenRouter.')}</p>
      <div className="mk-pair">{field(t('When'), <Picker id="mk-hook-event" compact label={t('When')} items={HOOK_EVENTS().map(([value, label]) => ({ value, label }))} value={ui.hookEvent} onChange={hookEvent => set({ hookEvent })} />)}{field(t('Only for tool'), <input type="text" maxLength={80} autoComplete="off" spellCheck={false} placeholder={t('Any tool, or e.g. Edit|Write')} {...keep('mk-matcher')} />)}</div>
      {field(t('Command'), <input type="text" autoComplete="off" spellCheck={false} placeholder="npx prettier --write ." {...keep('mk-text')} />)}
      {foot(null, t('Add hook'))}
    </> : <>
      <textarea name="mk-install" rows={2} spellCheck={false} autoComplete="off" aria-label={t('Install command')} placeholder="claude mcp add notion --transport http https://mcp.notion.com/mcp" value={ui.line} disabled={busy} onChange={event => set({ line: event.target.value })} />
      <div className="mk-add-foot"><span className="tb-kinds">{['claude mcp add …', 'npx skills add owner/repo', '{ "mcpServers": … }', t('a GitHub link or folder')].map(item => <code key={item}>{item}</code>)}</span><span className="mk-add-go">{forTeam}<button type="button" className="btn primary small" disabled={busy} onClick={() => void install()}>{busy ? t('Installing…') : t('Install')}</button></span></div>
    </>;
  return (
    <details className="mk-add" open={ui.addOpen} onToggle={event => set({ addOpen: (event.currentTarget as HTMLDetailsElement).open })}>
      <summary><span className="mk-plus">{PLUS}</span><span className="mk-text"><b>{t('Add your own')}</b><span className="mk-desc">{t('Paste an install line, a SKILL.md file, a command or a hook')}</span></span></summary>
      <div className="mk-add-body">
        <div className="mk-seg mk-add-tabs" role="tablist" aria-label={t('What to add')}>{ADD_TABS().map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => set({ addTab: id, result: null, draft: {} })}>{label}</button>)}</div>
        {body}
        {result ? <ul className="mk-result" role="status">{result.map((item, index) => <li key={index} className={item.ok ? 'ok' : 'bad'}>{item.ok ? t`${item.name}: installed, agents can find it` : `${item.name}: ${item.error ? t(item.error) : ''}`}</li>)}</ul> : null}
      </div>
    </details>
  );
}

const Section = ({ id, title, count, hint, children }: { id: string; title: string; count?: number; hint?: React.ReactNode; children: React.ReactNode }) => (
  <section className="mk-sec" data-sec={id}><h3><span>{title}{count === undefined ? null : <> <span className="cnt">{count}</span></>}</span>{hint}</h3>{children}</section>
);

export function MarketPage() {
  const { data } = useQuery(marketQuery), box = useQuery(toolboxQuery).data;
  const { query: typed, kind, pack: openPack, set } = useMarketUi();
  const head = { title: t('Market'), meta: t('Skills, commands, hooks, MCP servers and apps your agents can use'), top: true };
  if (!data) return <Stage {...head}><div data-feature="market" className="page mk"><div className="st-box st-skel" role="status" aria-busy="true" aria-label={t('Loading')}>{Array.from({ length: 6 }, (_, index) => <div className="st-skel-row" key={index}><i className="st-skel-a" style={{ width: `${[38, 52, 30, 46, 40][index % 5]}%` }} /><i className="st-skel-b" style={{ width: `${[64, 48, 72, 56, 60][index % 5]}%` }} /></div>)}</div></div></Stage>;
  const teams = data.teams || [], query = typed.trim().toLowerCase(), items = data.items || [], picks = data.picks || [], packs = data.packs || [];
  const open = packs.find((pack: any) => pack.name === openPack);
  const fit = (list: any[]) => list.filter(item => shown(item, query, kind));
  const [packsShown, itemsShown, picksShown] = [fit(packs), fit(items), fit(picks)];
  return (
    <Stage {...head} meta={data.computer ? t`On ${data.computer}. Each of your computers has its own list.` : head.meta}>
      <div data-feature="market" className="page mk">
        <div className="mk-bar"><input type="search" className="mk-search" data-mk-search placeholder={t('Search skills, commands, apps and more')} aria-label={t('Search the market')} value={typed} autoComplete="off" onChange={event => set({ query: event.target.value })} /></div>
        <div className="mk-filters"><div className="mk-seg" role="tablist" aria-label={t('Show')}>{KINDS().map(([id, label]) => <button key={id} type="button" role="tab" data-action="mk-kind" data-kind={id} aria-selected={kind === id} className={kind === id ? 'on' : ''} onClick={() => set({ kind: id })}>{label}</button>)}</div>
          {kind ? <button type="button" className="mk-link" onClick={() => explain(kind)}>{WHAT()[kind]}</button> : null}</div>
        <div className="mk-secs">
          {packsShown.length ? <Section id="packs" title={t('Team packs')} hint={<span className="mk-sub">{t('Ready-made AI teams: agents, a playbook, skills and setup')}</span>}>
            <ul className="mk-grid">{packsShown.map((pack: any) => <Card key={pack.name} item={pack} about={t(pack.description)} open={openPack === pack.name} foot={<>
              <div className="mk-foot-main"><button type="button" className="btn small" data-action="mk-pack" aria-expanded={openPack === pack.name} onClick={() => set({ pack: openPack === pack.name ? '' : pack.name })}>{openPack === pack.name ? t('Hide details') : t('See what is inside')}</button></div>
              <div className="mk-foot-side"><span className="mk-soon">{t('Coming soon')}</span></div></>} />)}</ul>
            {open ? <PackDetail pack={open} /> : null}
          </Section> : null}
          {itemsShown.length ? <Section id="installed" title={t('Installed')} count={items.length}><ul className="mk-grid">{itemsShown.map((item: any) => <Installed key={itemKey(item)} item={item} teams={teams} box={box} />)}</ul></Section> : null}
          {picksShown.length ? <Section id="get" title={t('Get more')} count={picks.length} hint={<span className="mk-sub">{t('One click to add it')}</span>}><ul className="mk-grid">{picksShown.map((item: any) => <Pick key={item.name} item={item} teams={teams} />)}</ul></Section> : null}
        </div>
        {packsShown.length || itemsShown.length || picksShown.length ? null : <p className="muted mk-none">{t('Nothing matches.')}</p>}
        <AddOwn teams={teams} />
      </div>
    </Stage>
  );
}
