import { t } from './i18n.js';
import { askConfirm } from './confirm.js';
import { skeletonHtml } from './chat-skeleton.js';
import { pickerHtml, setPickActions } from './chat-pick.js';
// Market (L434): a store of what agents can use. Ready-made AI teams (Team packs), what is on this computer (Installed) and what
// can be added with one click (Get more), each as a card with its name, one line and what it is. Every item is on for all teams
// or for only one team (a team is the agents of one project), and each card says which AIs can use it. Search and the kind
// chips filter the cards in place; the add box at the bottom takes an install line, a skill file, a command or a hook.

const KINDS = [['', t('All')], ['pack', t('Team packs')], ['skill', t('Skills')], ['command', t('Commands')], ['hook', t('Hooks')], ['mcp', t('MCP')], ['connector', t('API')]];
const TAG = item => item.kind === 'pack' ? t('Team pack') : item.kind === 'mcp' ? t('MCP') : item.kind === 'connector' ? t('API') : item.kind === 'skill' ? (item.file ? t('Skill file') : t('Skill')) : item.kind === 'command' ? t('Command') : t('Hook');
// What Rex Agent is asked when the person presses "What is this?" or "Ask AI" (an agent prompt, so it stays in English).
const KIND_ASK = { mcp: 'an MCP server', connector: 'an API connection (a connector that uses a key)', skill: 'a skill', command: 'a slash command', hook: 'a hook', pack: 'a team pack (a ready-made AI team)' };
const WHAT = { pack: t('What is a team pack?'), skill: t('What is a skill?'), command: t('What is a command?'), hook: t('What is a hook?'), mcp: t('What is an MCP server?'), connector: t('What is an API connection?') };
const GROUPS = { work: t('Tasks and boards'), chat: t('Messages and mail'), code: t('Code and pull requests'), docs: t('Docs and files'), tools: t('Developer tools'), tasks: t('Tasks') };
const ADD_TABS = [['line', t('Install line')], ['skill-file', t('Skill file')], ['command', t('Command')], ['hook', t('Hook')]];
const HOOK_EVENTS = [['PreToolUse', t('Before a tool runs')], ['PostToolUse', t('After a tool runs')], ['UserPromptSubmit', t('When you send a message')], ['Stop', t('When the agent finishes')], ['SessionStart', t('When a chat starts')], ['Notification', t('When the agent needs you')]];
// The ready-made skills and the team pack come from the server in English; these lines give each of them its translation.
export const SERVER_TEXT = () => [t('Read, fill, split and merge PDF files'), t('Create and edit Word documents'), t('Build and edit Excel spreadsheets with formulas'), t('Make and edit slide decks'),
  t('Design polished web pages and app screens'), t('Test a web app in a real browser'), t('Build a new MCP server step by step'), t('Write a new skill of your own'), t('Write a document together, section by section'),
  t('Web app team'), t('A planner, a builder and a tester that ship a web app feature together'), t('Planner'), t('Turns a request into small tasks'), t('Builder'), t('Writes the code and its tests'),
  t('Tester'), t('Checks it in a real browser'), t('Plan'), t('Build'), t('Test'), t('Review'), t('Ship'), t('Pick the folder it works in, and the team is ready.')];
const AI_NAMES = { claude: 'Claude Code', openrouter: 'OpenRouter', codex: 'Codex', gemini: 'Gemini', local: t('Local AI') };
const svg = body => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  pack: svg('<circle cx="8" cy="8" r="3"/><circle cx="16.5" cy="9.5" r="2.5"/><path d="M3 19c0-3 2.2-5 5-5s5 2 5 5M13.5 19c.2-2.4 1.5-4 3-4s3 1.4 3.5 4"/>'),
  skill: svg('<path d="M5 4h10l4 4v12H5z"/><path d="M15 4v4h4M8.5 13h7M8.5 16.5h5"/>'),
  command: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M14 8.5l-4 7"/>'),
  hook: svg('<path d="M13 3 6 13.5h5.5L10.5 21 18 10h-5.5z"/>'),
  mcp: svg('<path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5"/>'),
  connector: svg('<circle cx="8" cy="12" r="3.5"/><path d="M11.5 12H21M17.5 12v3M20.5 12v2.5"/>'),
};
const PLUS = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const key = item => `${item.kind}:${item.kind === 'hook' ? item.id : item.name}`;
const searchText = item => `${item.name} ${item.description || ''} ${TAG(item)}`.toLowerCase();
const shown = (item, query, kind) => (!kind || item.kind === kind) && (!query || searchText(item).includes(query));

export const MARKET_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M17.5 14v7M14 17.5h7"/></svg>';

export async function loadMarket(ctx) {
  const { ui, api } = ctx;
  ui.market = await api('/market');
  // The toolbox check also asks each MCP server for its tools; once done, the list again so each server shows its tools.
  if (!ui.marketBox) void api('/toolbox').then(async box => { ui.marketBox = box; ui.market = await api('/market').catch(() => ui.market); ctx.renderAll(); }).catch(() => { ui.marketBox = { servers: [], skills: [], commands: [] }; });
}

// Which AIs can use it, in a few words.
// Said only when some AI cannot use it (hooks, and MCP tools for Local AI): everything else works with every AI.
function aiLine(item) {
  const list = item.ai || [];
  const names = list.map(id => AI_NAMES[id] || id);
  return list.length >= 5 ? '' : t`Works with ${names.length > 2 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(' and ')} only`;
}
const aiHtml = (ctx, item) => { const line = aiLine(item); return line ? `<span class="mk-ai">${ctx.esc(line)}</span>` : ''; };

const teamItems = teams => [{ value: '', label: t('All teams') }, ...teams.map(team => ({ value: team.id, label: t`Only ${team.name}`, hint: team.agents === 1 ? t('1 agent') : t`${team.agents} agents` }))];
const teamName = (teams, id) => teams.find(team => team.id === id)?.name || id;

// Whether Rex Desk may remove it (the same rule the old list used).
function removable(ui, item) {
  if (item.kind === 'hook') return 'remove-hook';
  const box = ui.marketBox; if (!box) return '';
  if (item.kind === 'skill') return box.skills.find(entry => entry.name === item.name)?.removable ? 'remove-skill' : '';
  if (item.kind === 'mcp') return box.servers.find(entry => entry.name === item.name)?.removable ? 'remove-server' : '';
  if (item.kind === 'command') return box.commands.some(entry => entry.name === item.name) ? 'remove-command' : '';
  return '';
}

function icon(ctx, item) {
  if (item.icon) return `<span class="mk-ico app"><img src="/connectors/${ctx.esc(item.icon)}" alt="" width="20" height="20" loading="lazy" decoding="async"></span>`;
  return `<span class="mk-ico k-${item.kind}">${ICONS[item.kind] || ICONS.skill}</span>`;
}

function card(ctx, item, { foot, query, kind, extra = '' }) {
  const { esc } = ctx, name = item.kind === 'command' ? `/${item.name}` : item.name;
  return `<li class="mk-card${item.error ? ' bad' : ''}" data-mk="${esc(searchText(item))}" data-kind="${item.kind}"${shown(item, query, kind) ? '' : ' hidden'}${extra}>
    <div class="mk-card-top">${icon(ctx, item)}<div class="mk-text"><span class="mk-name"><b title="${esc(name)}">${esc(name)}</b><span class="mk-tag">${esc(TAG(item))}</span></span>
    ${item.error ? `<span class="mk-bad">${esc(t`Not working: ${item.error}`)}</span>` : `<span class="mk-desc">${esc(item.about ?? item.description ?? '')}</span>`}</div></div>
    <div class="mk-card-foot">${foot}</div></li>`;
}

// An installed item: where it is on (all teams or one), which AIs can use it, Ask AI and Remove.
function installedCard(ctx, item, teams, query, kind) {
  const { esc, ui } = ctx, name = item.kind === 'command' ? `/${item.name}` : item.name, remove = removable(ui, item);
  const ask = `<button type="button" class="mk-link" data-action="mk-explain" data-kind="${item.kind}" data-name="${esc(name)}" data-tag="${esc(TAG(item))}">${t`Ask AI`}</button>`;
  const removeButton = remove ? `<button type="button" class="mk-link mk-remove" data-action="mk-remove" data-what="${remove}" data-name="${esc(item.kind === 'hook' ? item.id : item.name)}" data-label="${esc(name)}">${t`Remove`}</button>` : '';
  let control;
  if (item.remote) control = `<span class="mk-state">${t`Not connected yet`}</span><button type="button" class="btn small" data-action="mk-manage" data-pick="${esc(item.remote)}">${t`Connect`}</button>`;
  else if (item.orbit) control = `<span class="mk-state">${item.orbit.signedIn || item.orbit.goals ? t('Connected') : t('Not connected yet')}</span><button type="button" class="btn small" data-action="mk-manage" data-orbit>${item.orbit.signedIn || item.orbit.goals ? t`Manage` : t`Connect`}</button>`;
  else if (item.kind === 'connector') control = `<span class="mk-state">${item.enabled ? t('Connected') : t('Paused')}</span><button type="button" class="btn small" data-action="mk-manage">${t`Manage`}</button>`;
  else if (item.fixed) control = `<span class="mk-state">${t`Always on for every team`}</span>`;
  else if (!teams.length) control = `<span class="mk-state">${t`On for all teams`}</span>`;
  else control = `<span class="mk-where" title="${esc(t`Where ${name} is on`)}">${pickerHtml(ctx, { id: `mk-where-${btoa(unescape(encodeURIComponent(key(item)))).replace(/[^A-Za-z0-9]/g, '')}`, label: t`Where ${name} is on`, items: teamItems(teams).map(entry => ({ ...entry, value: JSON.stringify([key(item), entry.value]) })), value: JSON.stringify([key(item), item.team || '']), action: 'mk-where', compact: true })}</span>`;
  const about = item.orbit ? [item.orbit.signedIn || !item.orbit.goals ? t('Your goals, notes and knowledge') : '', item.orbit.goals === 1 ? t('Tasks of 1 goal') : item.orbit.goals ? t`Tasks of ${item.orbit.goals} goals` : ''].filter(Boolean).join(' · ')
    : item.remote ? t`Sign in with your ${item.name} account` : item.kind === 'mcp' && item.tools ? t`${item.tools} tools: ${item.description}` : item.description;
  const where = item.team ? `<span class="mk-team">${esc(t`Only ${teamName(teams, item.team)}`)}</span>` : '';
  return card(ctx, { ...item, about }, { query, kind, foot: `<div class="mk-foot-main">${control}</div><div class="mk-foot-side">${aiHtml(ctx, item)}${where}${ask}${removeButton}</div>` });
}

// Something to get: a ready-made skill installs at once (for all teams or one); an app opens its connect form.
function pickCard(ctx, item, teams, query, kind) {
  const { esc, ui } = ctx, busy = ui.marketGetting === item.name;
  const get = busy ? `<button type="button" class="btn small primary" disabled>${t`Getting…`}</button>`
    : item.app ? `<button type="button" class="btn small primary" data-action="mk-manage" data-pick="${esc(item.app)}">${t`Get`}</button>`
    : teams.length ? `<span class="mk-get">${pickerHtml(ctx, { id: `mk-get-${esc(item.name)}`, label: t`Get ${item.name}`, placeholder: t('Get'), items: teamItems(teams).map(entry => ({ ...entry, label: entry.value ? entry.label : t('For all teams'), value: JSON.stringify([item.install, entry.value, item.name]) })), action: 'mk-get', compact: true })}</span>`
    : `<button type="button" class="btn small primary" data-action="mk-get-now" data-install="${esc(item.install)}" data-name="${esc(item.name)}">${t`Get`}</button>`;
  const about = item.app ? GROUPS[item.group] || '' : t(item.description);
  return card(ctx, { ...item, about }, { query, kind, foot: `<div class="mk-foot-main">${get}</div><div class="mk-foot-side">${aiHtml(ctx, item)}</div>` });
}

function packCard(ctx, pack, query, kind) {
  const { esc, ui } = ctx, open = ui.marketPack === pack.name;
  return card(ctx, { ...pack, description: t(pack.description) }, { query, kind, extra: open ? ' data-open-pack' : '',
    foot: `<div class="mk-foot-main"><button type="button" class="btn small" data-action="mk-pack" data-name="${esc(pack.name)}" aria-expanded="${open}">${open ? t`Hide details` : t`See what is inside`}</button></div><div class="mk-foot-side"><span class="mk-soon">${t`Coming soon`}</span></div>` });
}

// A pack's detail: its agents and roles, the playbook it follows, its skills and how it is set up. Get is a placeholder for now.
function packDetail(ctx, pack) {
  const { esc } = ctx;
  return `<section class="mk-pack" aria-label="${esc(t(pack.name))}"><div class="mk-pack-head">${icon(ctx, pack)}<div class="mk-text"><span class="mk-name"><b>${esc(t(pack.name))}</b><span class="mk-tag">${t`Team pack`}</span></span><span class="mk-desc">${esc(t(pack.description))}</span></div>
      <button type="button" class="btn primary" disabled title="${t`Team packs are coming soon`}">${t`Get`} · ${t`Coming soon`}</button></div>
    <div class="mk-pack-body">
      <div><h4>${t`Agents and roles`}</h4><ul>${pack.agents.map(([name, role]) => `<li><b>${esc(t(name))}</b><span>${esc(t(role))}</span></li>`).join('')}</ul></div>
      <div><h4>${t`Playbook`}</h4><ol class="mk-steps">${pack.playbook.map(step => `<li>${esc(t(step))}</li>`).join('')}</ol></div>
      <div><h4>${t`Skills`}</h4><p>${pack.skills.map(name => `<code>${esc(name)}</code>`).join(' ')}</p></div>
      <div><h4>${t`Setup`}</h4><p>${esc(t(pack.setup))}</p></div>
    </div><p class="mk-hint">${t`Team packs are made and checked by Rex Desk. Nothing is sold between users.`}</p></section>`;
}

// The add box: an install line, a SKILL.md pasted or uploaded and named, a slash command, or a hook, for all teams or one team.
function addHtml(ctx, teams) {
  const { ui, esc } = ctx, busy = ui.marketBusy, result = ui.marketResult, tab = ui.marketAddTab || 'line', off = busy ? ' disabled' : '';
  const tabs = `<div class="mk-seg mk-add-tabs" role="tablist" aria-label="${t`What to add`}">${ADD_TABS.map(([id, label]) => `<button type="button" role="tab" aria-selected="${tab === id}" class="${tab === id ? 'on' : ''}" data-action="mk-add-tab" data-tab="${id}">${label}</button>`).join('')}</div>`;
  const draft = ui.marketDraft || {}, keep = name => ` value="${esc(draft[name] || '')}"`;
  const field = (label, control) => `<label class="mk-field"><span>${label}</span>${control}</label>`;
  const name = placeholder => field(t('Name'), `<input name="mk-name" type="text" maxlength="60" autocomplete="off" spellcheck="false" placeholder="${placeholder}"${keep('mk-name')}${off}>`);
  const forTeam = teams.length ? `<span class="mk-for"><span>${t`For`}</span>${pickerHtml(ctx, { id: 'mk-add-team', label: t('Which teams'), items: teamItems(teams), value: ui.marketAddTeam || '', compact: true })}</span>` : '';
  const foot = (left, action, label) => `<div class="mk-add-foot">${left || '<span></span>'}<span class="mk-add-go">${forTeam}<button type="button" class="btn primary small" data-action="${action}"${off}>${busy ? t('Adding…') : label}</button></span></div>`;
  const body = tab === 'skill-file' ? `<p class="mk-hint">${t`A skill can be just one SKILL.md file: steps an agent follows. Paste it or upload it, and give it a name.`}</p>${name('release-notes')}
      <textarea name="mk-text" rows="6" spellcheck="false" aria-label="${t`SKILL.md text`}" placeholder="---&#10;name: release-notes&#10;description: Write short release notes from the commits&#10;---"${off}>${esc(draft['mk-text'] || '')}</textarea>
      ${foot(`<label class="btn small mk-upload">${t`Upload SKILL.md`}<input type="file" accept=".md,text/markdown,text/plain" data-mk-upload hidden${off}></label>`, 'mk-add-skill-file', t('Add skill'))}`
    : tab === 'command' ? `<p class="mk-hint">${t`A command is a saved message. Type / and its name in any chat, and the agent does what it says.`}</p>${name('review')}
      <textarea name="mk-text" rows="4" spellcheck="false" aria-label="${t`What the command says`}" placeholder="${esc(t('Review my last change and list any bugs.'))}"${off}>${esc(draft['mk-text'] || '')}</textarea>
      ${foot('', 'mk-add-command', t('Add command'))}`
    : tab === 'hook' ? `<p class="mk-hint">${t`A hook runs a command on this computer by itself at a set moment, like after every file an agent edits. Hooks work with Claude Code and OpenRouter.`}</p>
      <div class="mk-pair">${field(t('When'), pickerHtml(ctx, { id: 'mk-hook-event', label: t('When'), items: HOOK_EVENTS.map(([value, label]) => ({ value, label })), value: ui.marketHookEvent || 'PostToolUse', compact: true }))}${field(t('Only for tool'), `<input name="mk-matcher" type="text" maxlength="80" autocomplete="off" spellcheck="false" placeholder="${esc(t('Any tool, or e.g. Edit|Write'))}"${keep('mk-matcher')}${off}>`)}</div>
      ${field(t('Command'), `<input name="mk-text" type="text" autocomplete="off" spellcheck="false" placeholder="npx prettier --write ."${keep('mk-text')}${off}>`)}
      ${foot('', 'mk-add-hook', t('Add hook'))}`
    : `<textarea name="mk-install" rows="2" spellcheck="false" autocomplete="off" aria-label="${t`Install command`}" placeholder="claude mcp add notion --transport http https://mcp.notion.com/mcp"${off}>${esc(ui.marketText || '')}</textarea>
      <div class="mk-add-foot"><span class="tb-kinds">${['claude mcp add …', 'npx skills add owner/repo', '{ "mcpServers": … }', t`a GitHub link or folder`].map(item => `<code>${esc(item)}</code>`).join('')}</span><span class="mk-add-go">${forTeam}<button type="button" class="btn primary small" data-action="mk-install"${off}>${busy ? t('Installing…') : t('Install')}</button></span></div>`;
  return `<details class="mk-add"${ui.marketAddOpen ? ' open' : ''}><summary data-action="mk-add-toggle"><span class="mk-plus">${PLUS}</span><span class="mk-text"><b>${t`Add your own`}</b><span class="mk-desc">${t`Paste an install line, a SKILL.md file, a command or a hook`}</span></span></summary>
    <div class="mk-add-body">${tabs}${body}
    ${result ? `<ul class="mk-result" role="status">${result.map(item => `<li class="${item.ok ? 'ok' : 'bad'}">${esc(item.ok ? t`${item.name}: installed, agents can find it` : `${item.name}: ${item.error ? t(item.error) : ''}`)}</li>`).join('')}</ul>` : ''}</div></details>`;
}

const section = (id, title, count, body, hint = '') => `<section class="mk-sec" data-sec="${id}"><h3><span>${title}${count === '' ? '' : ` <span class="cnt">${count}</span>`}</span>${hint}</h3>${body}</section>`;

export function marketStage(ctx) {
  const { ui, esc } = ctx, data = ui.market;
  const head = { title: t('Market'), meta: t('Skills, commands, hooks, MCP servers and apps your agents can use'), top: true };
  if (!data) return { ...head, feed: `<div class="page mk">${skeletonHtml(6)}</div>` };
  const teams = data.teams || [], query = String(ui.marketQuery || '').trim().toLowerCase(), kind = ui.marketKind || '';
  const items = data.items || [], picks = data.picks || [], packs = data.packs || [];
  const open = packs.find(pack => pack.name === ui.marketPack);
  const grid = (list, draw) => `<ul class="mk-grid">${list.map(draw).join('')}</ul>`;
  const what = kind ? `<button type="button" class="mk-link" data-action="mk-explain" data-kind="${kind}">${WHAT[kind]}</button>` : '';
  const bar = `<div class="mk-bar"><input type="search" class="mk-search" data-mk-search placeholder="${t`Search skills, commands, apps and more`}" aria-label="${t`Search the market`}" value="${esc(ui.marketQuery || '')}" autocomplete="off"></div>
    <div class="mk-filters"><div class="mk-seg" role="tablist" aria-label="${t`Show`}">${KINDS.map(([id, label]) => `<button type="button" role="tab" aria-selected="${kind === id}" class="${kind === id ? 'on' : ''}" data-action="mk-kind" data-kind="${id}">${label}</button>`).join('')}</div>${what}</div>`;
  const sections = [
    packs.length ? section('packs', t('Team packs'), '', `${grid(packs, pack => packCard(ctx, pack, query, kind))}${open ? packDetail(ctx, open) : ''}`, `<span class="mk-sub">${t`Ready-made AI teams: agents, a playbook, skills and setup`}</span>`) : '',
    section('installed', t('Installed'), items.length, grid(items, item => installedCard(ctx, item, teams, query, kind))),
    picks.length ? section('get', t('Get more'), picks.length, grid(picks, item => pickCard(ctx, item, teams, query, kind)), `<span class="mk-sub">${t`One click to add it`}</span>`) : '',
  ].join('');
  const none = ![...items, ...picks, ...packs].some(item => shown(item, query, kind));
  return { ...head, meta: data.computer ? t`On ${data.computer}. Each of your computers has its own list.` : head.meta,
    feed: `<div class="page mk">${bar}<div class="mk-secs">${sections}</div><p class="muted mk-none"${none ? '' : ' hidden'}>${t`Nothing matches.`}</p>${addHtml(ctx, teams)}</div>` };
}

// Search and the kind chips filter the cards in place, so the box keeps focus while the person types.
export function filterMarket(ctx) {
  const query = String(ctx.ui.marketQuery || '').trim().toLowerCase(), kind = ctx.ui.marketKind || '', page = document.querySelector('.page.mk'); if (!page) return;
  for (const item of page.querySelectorAll('.mk-card')) item.hidden = (Boolean(kind) && item.dataset.kind !== kind) || (Boolean(query) && !item.dataset.mk.includes(query));
  for (const group of page.querySelectorAll('.mk-sec')) group.hidden = ![...group.querySelectorAll('.mk-card')].some(item => !item.hidden);
  const none = page.querySelector('.mk-none'); if (none) none.hidden = [...page.querySelectorAll('.mk-card')].some(item => !item.hidden);
}

const ADDS = { 'mk-add-skill-file': 'add-skill-file', 'mk-add-command': 'add-command', 'mk-add-hook': 'add-hook' };

// One-click get: the same install a pasted line does, for all teams or one.
async function getItem(ctx, install, team, name) {
  const { ui, api, toast, renderAll } = ctx;
  ui.marketGetting = name; renderAll();
  try {
    const result = await api('/toolbox', { method: 'POST', data: { what: 'install', text: install, ...(team ? { team } : {}) } });
    ui.marketBox = result; ui.market = await api('/market');
    const bad = (result.check || []).find(item => !item.ok);
    if (bad) toast(`${bad.name}: ${bad.error ? t(bad.error) : ''}`, true); else toast(team ? t`${name} is on for ${teamName(ui.market.teams || [], team)}.` : t`${name} is on for all teams.`);
  } catch (error) { toast(error.message, true); }
  finally { ui.marketGetting = ''; renderAll(); queueMicrotask(() => filterMarket(ctx)); }
}

export async function marketAction(ctx, action, target) {
  const { ui, api, toast, renderAll } = ctx;
  if (action === 'mk-kind') { ui.marketKind = target.dataset.kind || ''; renderAll(); queueMicrotask(() => filterMarket(ctx)); return; }
  if (action === 'mk-pack') { ui.marketPack = ui.marketPack === target.dataset.name ? '' : target.dataset.name; renderAll(); queueMicrotask(() => filterMarket(ctx)); return; }
  if (action === 'mk-get-now') { await getItem(ctx, target.dataset.install, '', target.dataset.name); return; }
  if (action === 'mk-add-toggle') { ui.marketAddOpen = !target.closest('details')?.open; return; }
  if (action === 'mk-add-tab') { Object.assign(ui, { marketAddTab: target.dataset.tab, marketResult: null, marketDraft: {} }); renderAll(); return; }
  if (action === 'mk-manage') { ctx.openSettings('connectors', target.dataset.pick ? { connectorPick: target.dataset.pick } : target.hasAttribute('data-orbit') ? { connectorPick: 'orbit' } : {}); return; }
  // "What is this?" for a kind, or "Ask AI" on a card: the question goes to Rex Agent, who explains it simply.
  if (action === 'mk-explain') {
    const kind = target.dataset.kind, what = target.dataset.name ? `the ${target.dataset.tag} "${target.dataset.name}" in my Market (${KIND_ASK[kind] || 'a tool'})` : KIND_ASK[kind] || 'this';
    try { await ctx.askMain(`What is ${what}? What does it do, and how do I use it in Rex Desk? Explain it like I am five with the eli5 skill, so I learn while I use it.`); }
    catch (error) { toast(error.message, true); }
    return;
  }
  const team = ui.marketAddTeam || '';
  if (ADDS[action]) {
    const page = document.querySelector('.page.mk'), value = name => page?.querySelector(`[name="${name}"]`)?.value.trim() || '';
    const text = value('mk-text'), data = { what: ADDS[action], name: value('mk-name'), text, command: text, matcher: value('mk-matcher'), event: ui.marketHookEvent || 'PostToolUse', ...(team ? { team } : {}) };
    Object.assign(ui, { marketBusy: true, marketResult: null }); renderAll();
    try { const result = await api('/toolbox', { method: 'POST', data }); ui.marketBox = result; ui.marketResult = [{ ok: true, name: result.added }]; ui.marketDraft = {}; ui.market = await api('/market'); }
    catch (error) { ui.marketResult = [{ ok: false, name: t('Not added'), error: error.message }]; }
    finally { ui.marketBusy = false; renderAll(); queueMicrotask(() => filterMarket(ctx)); }
    return;
  }
  if (action === 'mk-install') {
    const box = document.querySelector('[name="mk-install"]'), text = box?.value.trim() || '';
    if (!text) { box?.focus(); return; }
    Object.assign(ui, { marketText: text, marketBusy: true, marketResult: null }); renderAll();
    try { const result = await api('/toolbox', { method: 'POST', data: { what: 'install', text, ...(team ? { team } : {}) } }); ui.marketBox = result; ui.marketResult = result.check || []; if ((result.check || []).every(item => item.ok)) ui.marketText = ''; ui.market = await api('/market'); }
    catch (error) { ui.marketResult = [{ ok: false, name: t('Install'), error: error.message }]; }
    finally { ui.marketBusy = false; renderAll(); }
    return;
  }
  if (action === 'mk-remove') {
    const name = target.dataset.name;
    if (!await askConfirm(t`Remove ${target.dataset.label || name}?`)) return;
    try { ui.marketBox = await api('/toolbox', { method: 'POST', data: { what: target.dataset.what, name } }); ui.market = await api('/market'); toast(t('Removed.')); }
    catch (error) { toast(error.message, true); }
    renderAll();
  }
}

export function initMarket(ctx) {
  // The team pickers on the cards act at once: "where" moves an installed item, "get" installs a ready-made one.
  setPickActions({
    'mk-where': async (value, pickCtx) => {
      const { ui, api, toast, renderAll } = pickCtx || ctx;
      try { const [itemKey, team] = JSON.parse(value); ui.market = await api('/market/team', { method: 'POST', data: { key: itemKey, team } }); ui.tools = {}; }
      catch (error) { toast(error.message, true); }
      renderAll(); queueMicrotask(() => filterMarket(ctx));
    },
    'mk-get': async value => { try { const [install, team, name] = JSON.parse(value); await getItem(ctx, install, team, name); } catch (error) { ctx.toast(error.message, true); } },
  });
  document.addEventListener('input', event => {
    // What the person types in the add box is kept, so a redraw (a save, a new message) does not wipe it.
    if (event.target.closest?.('.mk-add-body') && /^mk-(name|text|matcher)$/.test(event.target.name || '')) { (ctx.ui.marketDraft ||= {})[event.target.name] = event.target.value; return; }
    if (!event.target.matches?.('[data-mk-search]')) return;
    ctx.ui.marketQuery = event.target.value; filterMarket(ctx);
  });
  document.addEventListener('change', event => {
    if (event.target.matches?.('#mk-hook-event')) { ctx.ui.marketHookEvent = event.target.value; return; }
    if (event.target.matches?.('#mk-add-team')) { ctx.ui.marketAddTeam = event.target.value; return; }
    // An uploaded SKILL.md fills the text box; its file name fills the name when that is still empty.
    if (event.target.matches?.('[data-mk-upload]')) {
      const file = event.target.files?.[0]; if (!file) return;
      void file.text().then(text => {
        const page = document.querySelector('.page.mk'), box = page?.querySelector('[name="mk-text"]'), name = page?.querySelector('[name="mk-name"]');
        if (box) box.value = text; const draft = (ctx.ui.marketDraft ||= {}); draft['mk-text'] = text;
        const guess = file.name.replace(/\.md$/i, '').replace(/^skill$/i, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
        if (name && !name.value && guess) { name.value = guess; draft['mk-name'] = guess; }
      });
    }
  });
}
