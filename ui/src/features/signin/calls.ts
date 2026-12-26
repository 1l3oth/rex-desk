import { t } from '../../lib/i18n';

// A no of the app's server: a short code the screens know, and its numbers.
export interface No extends Error { code: string; left?: number; retryAfter?: number; by?: string[]; reason: string }

export async function post<Answer = Record<string, unknown>>(path: string, data: unknown = {}): Promise<Answer> {
  const response = await fetch(`/api/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify(data) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error ? t(body.error) : t`Request failed (${response.status})`), { code: body.code || '', left: body.left, retryAfter: body.retryAfter, by: body.by, reason: body.reason || '' });
  return body;
}
// The server answers in about 20 s with { waiting: true }; ask again, since a Mac webview cuts one long request at about a minute.
export async function waitForBrowser<Answer>(waiting: () => boolean, path = 'account-finish'): Promise<Answer | null> {
  for (let misses = 0; waiting(); ) {
    try { const answer = await post<Answer & { waiting?: boolean }>(path); if (!answer.waiting) return answer; misses = 0; }
    catch (error) { if ((error as Error).name !== 'TypeError' || ++misses > 6) throw error; await new Promise(resolve => setTimeout(resolve, 1000)); }
  }
  return null;
}
