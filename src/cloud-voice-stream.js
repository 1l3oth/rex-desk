export const SCRIBE_REALTIME_MODEL = 'scribe_v3_live';

// Single-use token for the browser WebSocket, minted with the account key (which stays here); the duration cap stops runaway bills.
export async function mintScribeToken(key, { fetcher = fetch, maxSeconds = 120 } = {}) {
  if (!key) throw new Error('ElevenLabs needs its API key. Add it under Voice engine.');
  const url = `https://api.elevenlabs.io/v1/single-use-token/realtime_scribe${maxSeconds ? `?max_session_duration_seconds=${maxSeconds}` : ''}`;
  const response = await fetcher(url, { method: 'POST', headers: { 'xi-api-key': key }, signal: AbortSignal.timeout(15000) });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw new Error('ElevenLabs refused the key. Paste a new one under Voice engine.');
  if (!response.ok || !data.token) throw new Error(`ElevenLabs: ${data.detail?.message || data.detail || `HTTP ${response.status}`}`);
  return { token: data.token, model: SCRIBE_REALTIME_MODEL };
}
