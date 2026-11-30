// Realtime speech-to-text over a WebSocket (ElevenLabs Scribe v3 Live), so the words show up live while the person talks and
// the final pass fixes misheard words in place when they stop. The browser connects straight to ElevenLabs with a single-use
// token minted here, so the account key never leaves this computer and no audio passes through this server or the relay.
// Audio leaves the computer only when the person picked ElevenLabs as their voice engine, the same promise as the batch path.
export const SCRIBE_REALTIME_MODEL = 'scribe_v3_live';

// A short-lived (15 minute, one-use) token the browser puts in the WebSocket URL. Minted with the account key, which stays
// here. The token type is realtime_scribe; max_session_duration_seconds caps a single dictation so a left-open socket cannot
// run up a bill. Returns { token, model } for the client, or throws a plain message for the box.
export async function mintScribeToken(key, { fetcher = fetch, maxSeconds = 120 } = {}) {
  if (!key) throw new Error('ElevenLabs needs its API key. Add it under Voice engine.');
  const url = `https://api.elevenlabs.io/v1/single-use-token/realtime_scribe${maxSeconds ? `?max_session_duration_seconds=${maxSeconds}` : ''}`;
  const response = await fetcher(url, { method: 'POST', headers: { 'xi-api-key': key }, signal: AbortSignal.timeout(15000) });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw new Error('ElevenLabs refused the key. Paste a new one under Voice engine.');
  if (!response.ok || !data.token) throw new Error(`ElevenLabs: ${data.detail?.message || data.detail || `HTTP ${response.status}`}`);
  return { token: data.token, model: SCRIBE_REALTIME_MODEL };
}
