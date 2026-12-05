import { aiProvider } from './codex.js';
// What the person can pick in the chat input for an agent: the model, how hard it thinks, and how it handles permissions.
// These apply when the agent starts or resumes; a running terminal session keeps the choices it started with.
export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
  { id: 'claude-fable-5-1', label: 'Fable 5.1' },
];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Dangerous runs tools without asking; Auto (a checker decides what is safe) is what new Rex Desk agents start with. Manual asks for each one in the chat. dontAsk is not offered.
export const MODES = [
  { id: 'bypassPermissions', label: 'Dangerous' },
  { id: 'manual', label: 'Manual' },
  { id: 'auto', label: 'Auto' },
  { id: 'plan', label: 'Plan' },
  { id: 'acceptEdits', label: 'Accept edits' },
];

// The models offered: the list the signed-in Claude Code reported (kept in the store), or the built-in one until it has.
// Claude Code also offers the models on this computer (Local AI: Ollama or another local server), after its own.
const localModels = store => { const items = store?.get?.('models', 'local')?.items; return Array.isArray(items) ? items : []; };
export const modelList = (store, provider = 'claude') => { const saved = store?.get?.('models', provider === 'claude' ? 'list' : provider)?.items; const own = Array.isArray(saved) && saved.length ? saved : provider === 'claude' ? MODELS : []; return provider === 'claude' ? [...own, ...localModels(store)] : own; };
// The pickers also show the models this account refused (a higher plan only), greyed out, so the person sees why one is missing.
export const pickerModels = (store, provider = 'claude') => { const refused = store?.get?.('models', provider === 'claude' ? 'list' : provider)?.refusedItems || []; return [...modelList(store, provider), ...refused.map(item => ({ ...item, hint: 'Not on your plan: it needs a higher one', disabled: true }))]; };
// Gemini's own four modes, in agy's own words and order (session/new over ACP: default, accept-edits, auto, plan), plus Skip
// permissions, agy's --dangerously-skip-permissions, which approves every tool request.
export const GEMINI_MODES = [
  { id: 'bypassPermissions', label: 'Skip permissions', hint: 'Approves every tool request without asking' },
  { id: 'manual', label: 'Default', hint: 'Asks before edits and commands' },
  { id: 'acceptEdits', label: 'Accept edits', hint: 'Approves file edits in the workspace without asking' },
  { id: 'auto', label: 'Auto', hint: 'Approves edits and safe commands; asks before anything that cannot be undone. Uses Accept edits where this computer cannot run Auto' },
  { id: 'plan', label: 'Plan', hint: 'Plans carefully before it does anything' },
];
// agy's thinking levels (its thought_level option: Low, Medium, High, Extra). It has no Max.
export const GEMINI_EFFORTS = ['low', 'medium', 'high', 'xhigh'];
// The mode an agent starts in when nobody picked one: the person's choice in Settings (Auto unless they change it).
// An AI that does not have that mode gets its asking mode, never a looser one.
// Codex's own permission levels, in Codex's own words (its permission profiles :workspace, :read-only, :danger-full-access, and
// its auto-review approvals reviewer). The ids are Rex Desk's shared ones, so a chat keeps its pick; codexPermissions maps them.
export const CODEX_MODES = [
  { id: 'manual', label: 'Workspace', hint: 'Edits files in its folder; asks you before going online or outside it' },
  { id: 'auto', label: 'Auto-review', hint: 'Like Workspace, but a Codex reviewer approves safe requests instead of asking you' },
  { id: 'plan', label: 'Read only', hint: 'Reads files and answers; changes nothing' },
  { id: 'bypassPermissions', label: 'Full access', hint: 'Edits and runs anything, online too, without asking' },
];
// OpenRouter runs through Claude Code, so its modes are Claude Code's, named plainly. Auto is left out: it needs Anthropic's own
// safety check on every request, which OpenRouter's non-Claude models do not give back.
export const OPENROUTER_MODES = [
  { id: 'bypassPermissions', label: 'Full access', hint: 'Edits and runs anything without asking' },
  { id: 'manual', label: 'Ask first', hint: 'Asks you before each edit and command' },
  { id: 'acceptEdits', label: 'Accept edits', hint: 'Edits files freely, asks before commands' },
  { id: 'plan', label: 'Plan', hint: 'Plans only, changes nothing' },
];
export const defaultModeFor = (provider, wanted) => { const ids = modesFor(provider).map(item => item.id), mode = wanted || 'auto'; return ids.includes(mode) ? mode : 'manual'; };
export const effortsFor = provider => provider === 'gemini' ? GEMINI_EFFORTS : EFFORTS;
export const modesFor = provider => provider === 'gemini' ? GEMINI_MODES : provider === 'codex' ? CODEX_MODES : provider === 'openrouter' ? OPENROUTER_MODES : MODES;

// Only values from the lists above are accepted; anything else is refused instead of being passed to the CLI.
export function runOptions(input = {}, store) {
  const provider = aiProvider(input.provider || store?.config?.().provider || 'claude');
  const out = input.provider ? { provider } : {};
  if (input.model) { if (!modelList(store, provider).some(item => item.id === input.model)) throw new Error('Choose one of the listed models.'); out.model = input.model; }
  if (input.effort) { if (!effortsFor(provider).includes(input.effort)) throw new Error(`Choose ${effortsFor(provider).join(', ')} effort.`); out.effort = input.effort; }
  if (input.permissionMode) { if (!modesFor(provider).some(item => item.id === input.permissionMode)) throw new Error(`Choose ${modesFor(provider).map(item => item.label).join(', ')}.`); out.permissionMode = input.permissionMode; }
  return out;
}
