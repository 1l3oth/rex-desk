import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import type { Run, Snapshot } from '../../lib/types';
import '../../styles/chat-extra.css';

// Local extensions of the snapshot until the shared types gain these fields (see the notes).
export type Choice = { id: string; label: string; hint?: string; disabled?: boolean; efforts?: string[]; follows?: string; pinned?: boolean };
export type Choices = { models: Choice[]; efforts: string[]; modes: Choice[]; modelsError?: string; providers?: Record<string, Choices> };
export type OptionRun = Run & { effort?: string; permissionMode?: string; sessionId?: string };
export type OptionSnap = Snapshot & { choices?: Choices; config?: { provider?: string; models?: Record<string, string>; defaultMode?: string; localLight?: boolean } };
export type SentOptions = { provider?: string; model?: string; effort?: string; permissionMode?: string };
export type ChatOptions = { provider: string; model: string; effort: string; permissionMode: string; choices: Choices; payload: () => SentOptions; localNeedsSetup: boolean; sent: () => void };

export const LOCAL = 'local';
const DEFAULT_MODE = 'auto', SENT_PICK_MS = 120000;
const FIELDS = ['model', 'effort', 'permissionMode'] as const;
type Field = typeof FIELDS[number];
type Mine = Partial<Record<Field, string>> & { sentAt?: number; before?: Partial<Record<Field, string>> };
type Pick = { provider?: string; modelPicked?: string; mine?: Mine };

const isLocalId = (id?: string) => String(id || '').startsWith('local:');
export const sentProvider = (provider: string) => (provider === LOCAL ? 'claude' : provider);
export const EFFORT_LABEL: Record<string, string> = { low: t('Low'), medium: t('Medium'), high: t('High'), xhigh: t('Extra high'), max: t('Max') };
export const EFFORT_HINT: Record<string, string> = { low: t('Fast, light thinking'), medium: t('Balanced'), high: t('Thinks longer'), xhigh: t('Thinks a lot longer'), max: t('Longest thinking, slowest') };
export const MODE_HINT: Record<string, string> = { bypassPermissions: t('Runs tools without asking'), manual: t('Asks you for each tool, in the chat'), auto: t('A checker decides what is safe'), plan: t('Plans only, runs nothing'), acceptEdits: t('Edits files freely, asks for the rest') };

// Each chat remembers its own pick for the session; a page-wide pick once made Gemini show in every chat.
type Picks = {
  byKey: Record<string, Pick>;
  pickProvider: (key: string, value: string) => void;
  pickField: (key: string, field: Field, value: string) => void;
  markSent: (key: string, run?: OptionRun | null) => void;
  settle: (key: string) => void;
};
export const useChatPicks = create<Picks>(set => ({
  byKey: {},
  pickProvider: (key, value) => set(state => ({ byKey: { ...state.byKey, [key]: { provider: value } } })),
  pickField: (key, field, value) => set(state => {
    const was = state.byKey[key] || {};
    return { byKey: { ...state.byKey, [key]: { ...was, mine: { ...was.mine, [field]: value }, ...(field === 'model' ? { modelPicked: value } : {}) } } };
  }),
  markSent: (key, run) => set(state => {
    const was = state.byKey[key]; if (!was?.mine) return state;
    const before = { model: run?.model || '', effort: run?.effort || '', permissionMode: run?.permissionMode || '' };
    return { byKey: { ...state.byKey, [key]: { ...was, mine: { ...was.mine, sentAt: Date.now(), before } } } };
  }),
  settle: key => set(state => {
    const was = state.byKey[key]; if (!was) return state;
    const { mine: _mine, modelPicked: _model, ...rest } = was;
    return { byKey: { ...state.byKey, [key]: rest } };
  }),
}));

function providerOf(snap: OptionSnap | undefined, run: OptionRun | null | undefined, pick: Pick): string {
  if (pick.provider) return pick.provider;
  const own = run?.provider || snap?.config?.provider || 'claude';
  return own === 'claude' && isLocalId(run ? run.model : snap?.config?.models?.claude) ? LOCAL : own;
}

function choicesFor(snap: OptionSnap | undefined, provider: string): Choices {
  const all = snap?.choices || { models: [], efforts: [], modes: [] };
  if (provider !== LOCAL && provider !== 'claude') return all.providers?.[provider] || all;
  const claude = all.providers?.claude || all, local = provider === LOCAL;
  const models = claude.models.filter(item => isLocalId(item.id) === local);
  // A local model in light mode gets only Rex Desk's own tools: no effort levels or permission modes.
  const own = local ? { efforts: [], modes: snap?.config?.localLight === false ? claude.modes : [] } : {};
  const none: Choice = { id: '', label: t('No models yet'), hint: t('Open Settings, Local AI, and press Set up: it installs Ollama and a starter model.'), disabled: true };
  return { ...claude, ...own, models: models.length || !local ? models : [none] };
}

// A Codex model lists its own effort levels (one has Max, another stops at Extra high).
export const effortsOf = (choices: Choices, model: string) => {
  const own = choices.models.find(item => item.id === model)?.efforts;
  return Array.isArray(own) ? choices.efforts.filter(id => own.includes(id)).concat(own.filter(id => !choices.efforts.includes(id))) : choices.efforts;
};

// A pick sent from this device shows only until the chat has it, so a change from the phone shows here too.
function settledPick(pick: Pick, run?: OptionRun | null): Mine | null {
  const mine = pick.mine; if (!mine) return {};
  if (!mine.sentAt || !run) return mine;
  const landed = FIELDS.every(field => !mine[field] || run[field] === mine[field]);
  const moved = FIELDS.some(field => (run[field] || '') !== (mine.before?.[field] || ''));
  return !landed && !moved && Date.now() - mine.sentAt < SENT_PICK_MS ? mine : null;
}

function currentOptions(snap: OptionSnap | undefined, run: OptionRun | null | undefined, pick: Pick) {
  const provider = providerOf(snap, run, pick), choices = choicesFor(snap, provider);
  const configured = snap?.config?.models?.[sentProvider(provider)], mine = settledPick(pick, run) || {};
  // A chat switched to another AI starts on that AI's defaults: the old model, effort and mode never carry over.
  const own = run && sentProvider(provider) === (run.provider || snap?.config?.provider || 'claude') ? run : null;
  const ids = choices.models.filter(item => !item.disabled).map(item => item.id);
  // Before that AI has listed its models, a typed or saved name counts as it is.
  const model = [mine.model, own?.model, configured].find(value => value && (ids.includes(value) || (!choices.models.length && !isLocalId(value)))) || ids[0] || '';
  const modeIds = choices.modes.map(item => item.id), wanted = snap?.config?.defaultMode || DEFAULT_MODE;
  const permissionMode = [mine.permissionMode, own?.permissionMode, wanted].find(value => value && modeIds.includes(value)) || (modeIds.includes('manual') ? 'manual' : modeIds[0]) || '';
  const efforts = effortsOf(choices, model);
  const effort = [mine.effort, own?.effort, 'medium'].find(value => value && efforts.includes(value)) || efforts[0] || '';
  return { provider, choices, model, effort, permissionMode };
}

// The picks for one chat and what goes out with its next message: spread payload() into /runs/:id/say, /runs/:id/resume or /main.
export function useChatOptions(chatKey: string, run?: OptionRun | null): ChatOptions {
  const snap = useSnapshot().data as OptionSnap | undefined;
  const pick = useChatPicks(state => state.byKey[chatKey]) || {};
  const { settle, markSent } = useChatPicks.getState();
  const now = useMemo(() => currentOptions(snap, run, pick), [snap, run, pick]);
  // Once the chat has the pick (or it went stale) the pick is forgotten and the chat's own values show.
  useEffect(() => { if (pick.mine && !settledPick(pick, run)) settle(chatKey); }, [pick, run, chatKey, settle]);
  const payload = (): SentOptions => {
    // In an existing chat the model goes out only when picked there: sending the shown default pinned the chat to it for good.
    const model = !run || pick.modelPicked === now.model || pick.provider || isLocalId(now.model) ? now.model : '';
    return { provider: sentProvider(now.provider) || undefined, model: model || undefined, effort: now.effort || undefined, permissionMode: now.permissionMode || undefined };
  };
  return { ...now, payload, localNeedsSetup: now.provider === LOCAL && !payload().model, sent: () => markSent(chatKey, run) };
}

export const aiName = (id: string) => ({ codex: t('Codex'), gemini: t('Gemini'), openrouter: t('OpenRouter'), local: t('Local AI, on this computer') })[id] || t('Claude Code');
