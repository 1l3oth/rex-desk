import path from 'node:path';

// Claude Code talks to OpenRouter's Anthropic-compatible API: ANTHROPIC_AUTH_TOKEN holds the key and ANTHROPIC_API_KEY must be empty.
export const OPENROUTER_API = 'https://openrouter.ai/api';
// Claude Code's own background helpers ask for its Haiku and Sonnet roles; on OpenRouter they map to these rolling aliases.
const ROLE_MODELS = {
  ANTHROPIC_DEFAULT_OPUS_MODEL: '~anthropic/claude-opus-latest',
  ANTHROPIC_DEFAULT_SONNET_MODEL: '~anthropic/claude-sonnet-latest',
  ANTHROPIC_DEFAULT_HAIKU_MODEL: '~anthropic/claude-haiku-latest',
};
export const openrouterHome = dataDirectory => path.join(dataDirectory, 'openrouter-claude');

export function openrouterEnvironment(env, key, home) {
  const result = { ...env, REX_AI_PROVIDER: 'openrouter', REX_AGENT_API_KEY: '1', ANTHROPIC_BASE_URL: OPENROUTER_API, ANTHROPIC_AUTH_TOKEN: key || '', ANTHROPIC_API_KEY: '' };
  if (home) result.CLAUDE_CONFIG_DIR = home;
  for (const [name, value] of Object.entries(ROLE_MODELS)) if (!result[name]) result[name] = value;
  // No model picked: Sonnet, not Claude Code's default (Opus), which costs far more.
  if (!result.ANTHROPIC_MODEL) result.ANTHROPIC_MODEL = ROLE_MODELS.ANTHROPIC_DEFAULT_SONNET_MODEL;
  delete result.REX_OPENROUTER_HOME;
  return result;
}

// The dollars still there: the limit set on the key or the credit of the account, whichever ends first. OpenRouter tells the credit only to
// some keys: then null, never a guess.
async function creditOf(info, ask) {
  const sums = [[info.limit_remaining, info.limit]];
  try { const response = await ask('/v1/credits'), { data } = response.ok ? await response.json() : {}; if (data) sums.push([data.total_credits - data.total_usage, data.total_credits]); } catch { /* the limit of the key alone */ }
  const [least] = sums.filter(([left, of]) => Number.isFinite(left) && of > 0).sort((one, other) => one[0] - other[0]);
  return least ? { left: Math.max(0, least[0]), of: least[1] } : null;
}

export async function checkOpenRouterKey(key, { fetcher = fetch, timeoutMs = 15000 } = {}) {
  const value = String(key || '').trim();
  if (!value) return { ok: false, error: 'No OpenRouter key yet.' };
  try {
    const ask = where => fetcher(`${OPENROUTER_API}${where}`, { headers: { Authorization: `Bearer ${value}` }, signal: AbortSignal.timeout(timeoutMs) });
    const response = await ask('/v1/key');
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: response.status === 401 ? 'OpenRouter did not accept this key. Check it and try again.' : `OpenRouter answered ${response.status}. Try again in a moment.` };
    const info = data?.data || {};
    return { ok: true, label: String(info.label || ''), freeTier: Boolean(info.is_free_tier), credit: await creditOf(info, ask) };
  } catch (error) { return { ok: false, error: `Could not reach OpenRouter: ${error.message}` }; }
}

// Every model with its price, public and without a key. Without the tools filter: the rolling "latest" names are listed only here.
export async function openrouterList({ fetcher = fetch, timeoutMs = 20000 } = {}) {
  const response = await fetcher(`${OPENROUTER_API}/v1/models`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`OpenRouter did not list its models (${response.status}).`);
  const { data } = await response.json();
  if (!Array.isArray(data)) throw new Error('OpenRouter did not list its models.');
  return data;
}
const priceLists = new WeakMap();
// Dollars for a million tokens of one model, as OpenRouter lists it; null when it lists none. The dearest tier counts.
export async function openrouterPrice(model, { fetcher = fetch, timeoutMs = 10000, now = Date.now } = {}) {
  let list = priceLists.get(fetcher);
  if (!list || now() - list.at > 3600_000) {
    try {
      list = { at: now(), prices: new Map((await openrouterList({ fetcher, timeoutMs })).map(item => [item.id, item.pricing])) };
    } catch { return null; }
    priceLists.set(fetcher, list);
  }
  const listed = list.prices.get(model);
  if (!listed || !(Number(listed.prompt) >= 0) || !(Number(listed.completion) >= 0)) return null;
  const rate = key => Math.max(...[listed, ...(listed.overrides || [])].map(tier => Number(tier[key]) || 0)) * 1e6;
  return { in: Math.max(rate('prompt'), rate('input_cache_write')), stored: rate('input_cache_read') || rate('prompt'), out: rate('completion') };
}

// Claude models first (Claude Code works best with them); a model that does not think gets no effort.
export const openrouterEfforts = item => !(item.supported_parameters || []).includes('reasoning') ? [] : String(item.id).startsWith('anthropic/') ? ['low', 'medium', 'high', 'xhigh', 'max'] : ['low', 'medium', 'high'];
const isFree = item => Number(item.pricing?.prompt) === 0 && Number(item.pricing?.completion) === 0;
export async function openrouterModels({ fetcher = fetch, timeoutMs = 20000, limit = 80 } = {}) {
  const response = await fetcher(`${OPENROUTER_API}/v1/models?supported_parameters=tools`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`OpenRouter did not list its models (${response.status}).`);
  const data = await response.json();
  const items = (Array.isArray(data?.data) ? data.data : []).filter(item => item?.id && (item.supported_parameters || []).includes('tools'));
  const rank = item => item.id.startsWith('anthropic/') ? 0 : isFree(item) ? 1 : 2;
  items.sort((a, b) => rank(a) - rank(b) || (Number(b.created) || 0) - (Number(a.created) || 0));
  const price = item => { const prompt = Number(item.pricing?.prompt), completion = Number(item.pricing?.completion); return Number.isFinite(prompt) && Number.isFinite(completion) ? (isFree(item) ? 'Free' : `$${+(prompt * 1e6).toFixed(2)} in, $${+(completion * 1e6).toFixed(2)} out per million tokens`) : ''; };
  const kept = items.filter((item, index) => rank(item) < 2 || index < limit);
  return kept.map(item => ({ id: String(item.id), label: String(item.name || item.id), hint: price(item), efforts: openrouterEfforts(item) }));
}
