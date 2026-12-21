/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState } from 'react';
import { t } from '../../lib/i18n';
import { useSt } from './ctx';
import { Check, Field, Panel, Pick, Select, Tip } from './bits';

const cloneRaised = (perAgent: unknown, onComputer: unknown) => Number(perAgent) > 3 || Number(onComputer) > 5;
const MODES = (): [string, string][] => [['bypassPermissions', t('Full access: run everything without asking')], ['auto', t('Auto: safe steps run, risky ones ask')], ['acceptEdits', t('Accept edits: edit files freely, ask before commands')], ['manual', t('Ask first: ask before each step')], ['plan', t('Plan: plan only, change nothing')]];
const REACH = (): [string, string, string][] => [['youtube', t('YouTube'), t('Video details, search and subtitles.')], ['github', t('GitHub'), t('Repositories, issues and pull requests.')], ['reddit', t('Reddit'), t('Public posts only. Reddit often blocks reading without a sign-in.')], ['web', t('Web pages'), t('Any public page as plain text, read through the Jina reader service.')]];

function BrowserField() {
  const { snap, config } = useSt();
  const status = snap.agentBrowser || { choice: config().agentBrowser || 'obscura', tools: {} }, mb = (bytes: number) => Math.round((bytes || 0) / 1048576);
  const hint = (id: string) => { const tool = status.tools?.[id]; if (!tool) return ''; if (!tool.available) return t('Not available on this computer'); if (tool.installed) return t`Downloaded, version ${tool.version}`; if (tool.downloading) return t('Downloading now'); return t`${mb(tool.size)} MB download, asked first`; };
  const items = [
    { value: 'obscura', label: t('Obscura: light and fast'), hint: hint('obscura') },
    { value: 'chromium', label: t('Chromium: full browser, recorded videos'), hint: hint('chromium') },
    { value: 'off', label: t('Off: agents do not open web pages') },
  ];
  return <Field label={t('Browser for agents')} help={t('The first time an agent needs it, Needs you asks before it downloads. The download is checked and kept in the Rex Desk data folder.')}><Pick id="st-agent-browser" name="agentBrowser" label={t('Browser for agents')} value={status.choice} items={items} /></Field>;
}

// Called inline so its heading splits the boxes the way the classic panel does.
function useCloneLimits() {
  const { config } = useSt();
  const [raised, setRaised] = useState(cloneRaised(config().clonesPerAgent, config().clonesOnComputer));
  const check = (event: React.FormEvent<HTMLInputElement>) => { const form = event.currentTarget.form; setRaised(cloneRaised((form?.elements.namedItem('clonesPerAgent') as HTMLInputElement)?.value, (form?.elements.namedItem('clonesOnComputer') as HTMLInputElement)?.value)); };
  return <>
    <h3>{t('Shadow Clone')}</h3><p className="muted">{t('An agent can make copies of itself, one per task, so several tasks are worked at the same time.')}</p>
    <Field label={t('Clones per agent')} help={t('How many copies one agent may run at once, from 1 to 10. 3 suits most computers.')}><span className="st-unit"><input name="clonesPerAgent" defaultValue={config().clonesPerAgent ?? 3} type="number" min="1" max="10" step="1" onInput={check} /></span></Field>
    <Field label={t('Clones on this computer')} help={t('How many copies all your agents together may run on this computer at once, from 1 to 20. 5 suits most computers.')}><span className="st-unit"><input name="clonesOnComputer" defaultValue={config().clonesOnComputer ?? 5} type="number" min="1" max="20" step="1" onInput={check} /></span></Field>
    <div className="st-note" data-clone-note hidden={!raised}>{t('Each clone uses about as much memory and AI usage as one more agent. Raise these only on a strong computer and a plan with room to spare.')}</div>
  </>;
}

export default function Agents() {
  const { config } = useSt();
  const c = config();
  return (
    <Panel>
      <h2>{t('Agents')}</h2>
      <Tip id="agents" text={t('Start with Auto and 2 agents at once. Leave the branch name as it is unless your team has a naming rule.')} />
      <Field label={t('New agents and chats start with')} help={t('The permission level a chat uses until you pick one. Each AI shows it in its own words, and an AI without it asks first. You can change it under the message box.')}><Select name="defaultMode" value={c.defaultMode || 'bypassPermissions'} options={MODES()} /></Field>
      <Check name="autonomy" on={c.autonomy !== false} label={t('Let agents act on their own')} help={t('They start work and open draft pull requests without asking you each time. Nothing is ever merged. Off: they ask first.')} />
      <Check name="showChanges" on={c.showChanges !== false} label={t('Show code changes after each change')} help={t('After an agent changes code, it makes a page of the change with plain notes and asks you to OK it. With a code reviewer on the team, it asks after the reviewer approves.')} />
      <Check name="showTaskProgress" on={c.showTaskProgress !== false} label={t('Show task progress at the top')} help={t('While an agent works on a task, a small pill at the top shows which step the task is on. Open it to see the full track and what the agent is doing right now. Off: the pill stays hidden.')} />
      <Check name="skillDrafts" on={c.skillDrafts !== false} label={t('Let agents draft skills')} help={t('After three similar tasks with good scores, an agent writes a skill from them and asks you before it is kept. Off: no more drafts. Skills you already kept stay.')} />
      <Check name="saver" on={c.saver !== false} label={t('Save my Claude usage')} help={t('Room chat and Away mode check-ins run on Sonnet, which uses much less of your Claude plan. Code changes, personal chats and Rex Agent keep the model you chose. An agent with its own model always uses it.')} />
      <Field label={t('Compact a chat at')} help={t('After a reply, a chat holding this many tokens is shortened in place and stays the same chat (Claude and Codex). Smaller uses less of your plan. Off: never.')}><Select name="handoffTokens" value={Number(c.handoffTokens ?? 120000)} options={[[80000, '80k'], [120000, '120k'], [150000, '150k'], [200000, '200k'], [300000, '300k'], [0, t('Off')]]} /></Field>
      <BrowserField />
      {useCloneLimits()}
      <h3>{t('Agent Reach')}</h3><p className="muted">{t('Lets agents read these sites without signing in. It downloads the first time an agent needs it, after you say yes in Needs you.')}</p>
      {REACH().map(([id, label, help]) => <Check key={id} name={`reach.${id}`} on={(c.agentReach || {})[id] !== false} label={label} help={help} />)}
    </Panel>
  );
}
