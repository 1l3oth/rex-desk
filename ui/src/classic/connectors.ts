// @ts-nocheck
/* eslint-disable */
// An agent's own Telegram bot (the side panel's Connectors tab): the classic panel (public/chat.js connectorsPanel), copied as it is.
import { esc } from '../../../public/html.js';
import { askConfirm } from '../../../public/confirm.js';
import { t } from '../lib/i18n';
import { live } from './live';

const ui = live.ui, api = live.api, toast = live.toast, renderAll = () => live.renderAll();
export function connectorsPanel(agent) {
  const bot = ui.agentBots?.[agent.id];
  if (!bot) {
    if (!ui.agentBotsLoading?.[agent.id]) { ui.agentBotsLoading = { ...(ui.agentBotsLoading || {}), [agent.id]: true }; void api(`/agents/${encodeURIComponent(agent.id)}/telegram`).then(status => { ui.agentBots = { ...(ui.agentBots || {}), [agent.id]: status }; }, () => { ui.agentBots = { ...(ui.agentBots || {}), [agent.id]: { connected: false } }; }).finally(() => { delete ui.agentBotsLoading[agent.id]; renderAll(); }); }
    return `<div class="side-body aps"><p class="muted">${t`Loading…`}</p></div>`;
  }
  // Keep the status fresh while this tab is open (pairing and group requests arrive from Telegram, not from a click).
  if (!ui.agentBotsTimer) ui.agentBotsTimer = setInterval(() => {
    if (ui.chatTab !== 'connectors') { clearInterval(ui.agentBotsTimer); ui.agentBotsTimer = null; ui.agentBotsFor = null; ui.agentBotDraft = {}; return; }
    if (document.hidden) return;
    const open = ui.agentBotsFor; if (!open) return;
    void api(`/agents/${encodeURIComponent(open)}/telegram`).then(status => { if (JSON.stringify(status) !== JSON.stringify(ui.agentBots?.[open])) { ui.agentBots = { ...(ui.agentBots || {}), [open]: status }; if (!document.activeElement?.matches?.('[data-ab-token]')) renderAll(); } }, () => {});
  }, 4000);
  // A token typed for one agent is never shown in another agent's form.
  if (ui.agentBotsFor !== agent.id) { ui.agentBotsFor = agent.id; ui.agentBotDraft = {}; }
  const id = esc(agent.id), draft = ui.agentBotDraft || {};
  const about = `<section class="aps-sec"><h3>${t`What this is`}</h3><p class="cn-note">${t`A connector gives ${esc(agent.name)} its own Telegram bot. People message the bot and ${esc(agent.name)} answers, like a chat in this app.`}</p>
    <ul class="cn-note cn-steps"><li>${t`Make a bot with @BotFather and paste its token.`}</li><li>${t`Send the pairing code to the bot to make yourself its owner. The owner chats with it privately.`}</li><li>${t`Allow the bot in groups. Members of an allowed group can mention the bot or reply to its messages.`}</li></ul></section>`;
  const head = `<div class="cn-head"><b>Telegram</b>${bot.connected ? sharedState(bot.readBy || bot.why) : ''}</div>`;
  if (!bot.connected) {
    return `<div class="side-body aps cn">${about}
      <section class="aps-sec">${head}<p class="cn-note">${t`Give ${esc(agent.name)} its own Telegram bot, so people can talk to it there. Make one with @BotFather and paste its token here.`}</p>
        <input class="cn-input" data-ab-token data-agent="${id}" type="password" autocomplete="off" spellcheck="false" placeholder="123456:ABC-..." value="${esc(draft.token || '')}" aria-label="${t`Bot token`}">
        <button type="button" class="btn small primary cn-wide" data-action="ab-connect" data-agent="${id}" aria-label="${t`Connect agent bot`}">${t`Connect bot`}</button></section></div>`;
  }
  const groupRow = (group, button) => `<li class="cn-row"><span class="cn-text"><b>${esc(group.title || t('Group'))}</b><small>${esc(String(group.id))}</small></span>${button}</li>`;
  const owner = bot.ownerLinked
    ? `<div class="aps-row"><span>${t`Owner`}</span><div>${esc(bot.owner || t('Linked'))}</div></div><button type="button" class="btn small quiet cn-wide" data-action="ab-code" data-agent="${id}">${t`Link another owner`}</button>`
    : `<p class="cn-note">${bot.pairCode ? t`Open @${esc(bot.botUsername)} in Telegram and send it this code to make you its owner:` : t`Make a new code, then send it to the bot in Telegram.`}</p>${bot.pairCode ? `<p class="cn-code">${esc(bot.pairCode)}</p>` : `<button type="button" class="btn small cn-wide" data-action="ab-code" data-agent="${id}">${t`Make a code`}</button>`}`;
  const groups = `<section class="aps-sec"><h3>${t`Allow in groups`}</h3><p class="cn-note">${t`The bot works only in groups you allow. Mention or reply to it there, or link one allowed group in a room's Chat info for two-way text sync.`}</p>
    ${bot.pending.length ? `<ul class="cn-list">${bot.pending.map(group => groupRow(group, `<button type="button" class="btn small" data-action="ab-allow" data-agent="${id}" data-gid="${esc(String(group.id))}" data-title="${esc(group.title || '')}">${t`Allow`}</button>`)).join('')}</ul>` : ''}
    ${bot.groups.length ? `<ul class="cn-list">${bot.groups.map(group => groupRow(group, `<button type="button" class="btn small quiet danger" data-action="ab-remove" data-agent="${id}" data-gid="${esc(String(group.id))}">${t`Remove`}</button>`)).join('')}</ul>` : (bot.pending.length ? '' : `<p class="cn-note">${t`No groups yet.`}</p>`)}</section>`;
  return `<div class="side-body aps cn">${about}
    <section class="aps-sec">${head}${bot.why ? tokenFix(bot, id, draft) : sharedNote(bot.readBy)}<div class="aps-row"><span>${t`Bot`}</span><div>@${esc(bot.botUsername)}</div></div>${owner}
      <button type="button" class="btn small quiet danger cn-wide" data-action="ab-disconnect" data-agent="${id}">${t`Disconnect`}</button></section>
    ${groups}</div>`;
}
// A bot saved in two places is read by one only (src/bot-use.js); disconnecting the other is the fix, and it takes over by itself.
const sharedState = readBy => readBy ? `<span class="cn-state"><span class="dot warn"></span>${t`Not reading`}</span>` : `<span class="cn-state"><span class="dot good"></span>${t`Connected`}</span>`;
const readerName = readBy => readBy.kind === 'personal' ? t`your personal Telegram bot` : readBy.name ? t`${readBy.name}'s own bot` : t`another agent's own bot`;
// Saved token missing or unreadable here (broken or foreign seal): pasting the same bot's token fixes it (agent-bots.js replaceToken).
// refused: Telegram turned the saved token down (it was revoked or made again in @BotFather).
const tokenWhy = why => why === 'missing' ? t`This bot's token is no longer saved on this computer, so its messages don't reach this agent.`
  : why === 'refused' ? t`Telegram turned down this bot's token. It was probably revoked or made again in @BotFather, so its messages don't reach this agent.`
  : t`Rex Desk can't read this bot's saved token on this computer, so its messages don't reach this agent.`;
const tokenFix = (bot, id, draft) => { const error = ui.agentBotError?.[ui.agentBotsFor] || ''; return `<p class="cn-note">${tokenWhy(bot.why)} ${t`Paste the token of @${esc(bot.botUsername)} from @BotFather. The owner and groups stay.`}</p>
  <label class="cn-label" for="ab-token-${id}">${t`Bot token`}</label>
  <input class="cn-input" id="ab-token-${id}" data-ab-token data-agent="${id}" type="password" autocomplete="off" spellcheck="false" placeholder="123456:ABC-..." value="${esc(draft.token || '')}"${error ? ` aria-invalid="true" aria-describedby="ab-error-${id}"` : ''}>
  ${error ? `<p class="cn-error" id="ab-error-${id}" role="alert">${esc(error)}</p>` : ''}
  <button type="button" class="btn small primary cn-wide" data-action="ab-token" data-agent="${id}">${t`Save token`}</button>`; };
const sharedNote = readBy => readBy ? `<p class="cn-note">${t`This bot is also saved as ${esc(readerName(readBy))}, which reads its messages. Disconnect one of them; this one takes over by itself.`}</p>` : '';
document.addEventListener('visibilitychange', () => { if (!document.hidden && ui.chatTab === 'connectors') { ui.agentBots = {}; renderAll(); } });
document.addEventListener('input', event => { if (event.target.matches?.('[data-ab-token]')) { ui.agentBotDraft = { token: event.target.value }; if (ui.agentBotError) ui.agentBotError = {}; } ui.agentBotsFor = event.target.dataset.agent || ui.agentBotsFor; });
document.addEventListener('click', async event => {
  const target = event.target.closest?.('[data-action^="ab-"]'); if (!target) return;
  event.stopPropagation();
  const agentId = target.dataset.agent, base = `/agents/${encodeURIComponent(agentId)}/telegram`, set = status => { ui.agentBots = { ...(ui.agentBots || {}), [agentId]: status }; renderAll(); };
  try {
    switch (target.dataset.action) {
      case 'ab-token': { const token = document.querySelector('[data-ab-token]')?.value.trim() || ''; if (!token) return toast(t('Paste the bot token first.'), true); target.disabled = true; try { set(await api(`${base}/token`, { method: 'POST', data: { botToken: token } })); } catch (error) { target.disabled = false; ui.agentBotError = { [agentId]: error.message }; renderAll(); document.querySelector('[data-ab-token]')?.focus(); break; } ui.agentBotDraft = {}; ui.agentBotError = {}; toast(t('Token saved.')); break; }
      case 'ab-connect': { const token = document.querySelector('[data-ab-token]')?.value.trim() || ''; if (!token) return toast(t('Paste the bot token first.'), true); target.disabled = true; set(await api(`${base}/connect`, { method: 'POST', data: { botToken: token } })); ui.agentBotDraft = {}; toast(t('Bot connected.')); break; }
      case 'ab-disconnect': if (await askConfirm(t`Disconnect this bot?

The agent stops getting messages from it.`, { ok: t('Disconnect') })) set(await api(`${base}/disconnect`, { method: 'POST', data: {} })); break;
      case 'ab-code': set(await api(`${base}/code`, { method: 'POST', data: {} })); break;
      case 'ab-allow': set(await api(`${base}/groups`, { method: 'POST', data: { id: target.dataset.gid, title: target.dataset.title } })); break;
      case 'ab-remove': set(await api(`${base}/groups/remove`, { method: 'POST', data: { id: target.dataset.gid } })); break;
    }
  } catch (error) { target.disabled = false; toast(error.message, true); }
}, true);
