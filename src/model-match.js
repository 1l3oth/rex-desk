import { modelList } from './choices.js';
import { providerTitle } from './codex.js';

export const MODEL_PROVIDERS = ['claude', 'codex', 'gemini', 'openrouter'];
const listKey = provider => provider === 'claude' ? 'list' : provider;
const words = text => String(text || '').toLowerCase().split(/[\s\-_/:,()]+/).filter(Boolean);

// "astra 6.3" finds gpt-6.3-astra: every word the person said is in the model's id or name, in any order; fewer extra words wins.
export function matchIn(list, text) {
  const said = String(text || '').trim().toLowerCase(), want = words(said); if (!want.length) return null;
  const exact = list.find(item => item.id.toLowerCase() === said || String(item.label || '').toLowerCase() === said); if (exact) return exact;
  let best = null, size = Infinity;
  for (const item of list) {
    const have = new Set([...words(item.id), ...words(item.label)]);
    if (want.every(word => have.has(word)) && have.size < size) { best = item; size = have.size; }
  }
  return best;
}

// Which AI and model a name means, across every AI here. The agent's own AI wins; OpenRouter (which resells the others) only when nothing else has it.
export function findModel(store, text, { current = '', only = '', openrouter = false } = {}) {
  const providers = (only ? [only] : MODEL_PROVIDERS).filter(provider => provider !== 'openrouter' || openrouter || only === 'openrouter');
  const hits = [], off = [];
  for (const provider of providers) {
    const item = matchIn(modelList(store, provider), text); if (item) hits.push({ provider, model: item.id, label: item.label || item.id });
    const refused = matchIn(store.get('models', listKey(provider))?.refusedItems?.filter(Boolean) || [], text); if (refused && !item) off.push({ provider, model: refused.id, label: refused.label || refused.id });
  }
  const mine = hits.find(hit => hit.provider === current); if (mine) return mine;
  const native = hits.filter(hit => hit.provider !== 'openrouter');
  if (native.length === 1) return native[0];
  if (native.length > 1) { const error = new Error(`"${text}" is offered by more than one AI: ${native.map(hit => `${hit.label} on ${providerTitle(hit.provider)}`).join(' and ')}. Say which AI (provider) to use.`); error.ambiguous = native; throw error; }
  if (hits.length) return hits[0];
  if (off.length) { const error = new Error(`${off[0].label} is not available on this ${providerTitle(off[0].provider)} account: ${providerTitle(off[0].provider)} refused it earlier because the plan does not include it. A higher plan, or another model on this AI, would work.`); error.refused = off[0]; error.provider = off[0].provider; throw error; }
  const family = words(text).filter(word => /^[a-z]+$/.test(word) && word !== 'gpt'), kin = family.length && providers.map(provider => ({ provider, item: (store.get('models', listKey(provider))?.refusedItems || []).filter(Boolean).find(item => family.every(word => words(`${item.id} ${item.label}`).includes(word))) })).find(hit => hit.item);
  if (kin) { const error = new Error(`${providerTitle(kin.provider)} on this account does not offer "${text}", and it refused ${kin.item.label || kin.item.id} earlier because the plan does not include it. A higher plan would likely be needed; the models it offers now are ${modelList(store, kin.provider).map(item => item.label || item.id).join(', ') || 'none'}.`); error.refused = kin.item; error.provider = kin.provider; throw error; }
  const error = new Error(`No AI signed in here offers a model called "${text}" (checked ${providers.map(providerTitle).join(', ')} just now). If it is brand new, that AI's app may need an update first, or it may not be on this plan.`); error.missing = true; throw error;
}
