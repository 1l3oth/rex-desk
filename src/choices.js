import { aiProvider } from './codex.js';
import { modelName } from './store.js';
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const MODES = [
  { id: 'bypassPermissions', label: 'Dangerous' },
  { id: 'manual', label: 'Manual' },
  { id: 'auto', label: 'Auto' },
  { id: 'plan', label: 'Plan' },
  { id: 'acceptEdits', label: 'Accept edits' },
];

const localModels = store => { const items = store?.get?.('models', 'local')?.items; return Array.isArray(items) ? items : []; };
// Empty until that AI has listed its models: never filled from the code, so an old name cannot show.
export const listedModels = (store, provider = 'claude') => { const saved = store?.get?.('models', provider === 'claude' ? 'list' : provider)?.items; return Array.isArray(saved) ? saved : []; };
export const modelList = (store, provider = 'claude') => provider === 'claude' ? [...listedModels(store, provider), ...localModels(store)] : listedModels(store, provider);
const TYPED = /^[\w~][\w.\-:/~[\]]{0,119}$/;
// The model id to use for what was picked, or typed while the AI has not listed its models yet; '' when it is not offered.
export function offeredModel(store, provider, model) {
  const text = String(model || '').trim();
  if (modelList(store, provider).some(item => item.id === text)) return text;
  if (text.startsWith('local:') || listedModels(store, provider).length) return '';
  const id = modelName(provider, text); return TYPED.test(id) ? id : '';
}
export const pickerModels = (store, provider = 'claude') => { const refused = store?.get?.('models', provider === 'claude' ? 'list' : provider)?.refusedItems || []; return [...modelList(store, provider), ...refused.map(item => ({ ...item, hint: 'Not on your plan: it needs a higher one', disabled: true }))]; };
export const GEMINI_MODES = [
  { id: 'bypassPermissions', label: 'Skip permissions', hint: 'Approves every tool request without asking' },
  { id: 'manual', label: 'Default', hint: 'Asks before edits and commands' },
  { id: 'acceptEdits', label: 'Accept edits', hint: 'Approves file edits in the workspace without asking' },
  { id: 'auto', label: 'Auto', hint: 'Approves edits and safe commands; asks before anything that cannot be undone. Uses Accept edits where this computer cannot run Auto' },
  { id: 'plan', label: 'Plan', hint: 'Plans carefully before it does anything' },
];
export const GEMINI_EFFORTS = ['low', 'medium', 'high', 'xhigh'];
export const CODEX_MODES = [
  { id: 'manual', label: 'Workspace', hint: 'Edits files in its folder; asks you before going online or outside it' },
  { id: 'auto', label: 'Auto-review', hint: 'Like Workspace, but a Codex reviewer approves safe requests instead of asking you' },
  { id: 'plan', label: 'Read only', hint: 'Reads files and answers; changes nothing' },
  { id: 'bypassPermissions', label: 'Full access', hint: 'Edits and runs anything, online too, without asking' },
];
// Auto is left out: it needs Anthropic safety check on every request, which OpenRouter non-Claude models do not give back.
export const OPENROUTER_MODES = [
  { id: 'bypassPermissions', label: 'Full access', hint: 'Edits and runs anything without asking' },
  { id: 'manual', label: 'Ask first', hint: 'Asks you before each edit and command' },
  { id: 'acceptEdits', label: 'Accept edits', hint: 'Edits files freely, asks before commands' },
  { id: 'plan', label: 'Plan', hint: 'Plans only, changes nothing' },
];
export const defaultModeFor = (provider, wanted) => { const ids = modesFor(provider).map(item => item.id), mode = wanted || 'auto'; return ids.includes(mode) ? mode : 'manual'; };
export const effortsFor = provider => provider === 'gemini' ? GEMINI_EFFORTS : EFFORTS;
export const modesFor = provider => provider === 'gemini' ? GEMINI_MODES : provider === 'codex' ? CODEX_MODES : provider === 'openrouter' ? OPENROUTER_MODES : MODES;

export function runOptions(input = {}, store) {
  const provider = aiProvider(input.provider || store?.config?.().provider || 'claude');
  const out = input.provider ? { provider } : {};
  if (input.model) { out.model = offeredModel(store, provider, input.model); if (!out.model) throw new Error('Choose one of the listed models.'); }
  if (input.effort) { if (!effortsFor(provider).includes(input.effort)) throw new Error(`Choose ${effortsFor(provider).join(', ')} effort.`); out.effort = input.effort; }
  if (input.permissionMode) { if (!modesFor(provider).some(item => item.id === input.permissionMode)) throw new Error(`Choose ${modesFor(provider).map(item => item.label).join(', ')}.`); out.permissionMode = input.permissionMode; }
  return out;
}
