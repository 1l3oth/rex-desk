import { t } from './i18n';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) { super(message); this.status = status; }
}

const etags = new Map<string, string>();
const bodies = new Map<string, unknown>();

type Options = { method?: string; data?: unknown; timeout?: number; etag?: boolean; retried?: boolean };

// Same contract as the classic page: JSON over /api with the x-rex-desk header, plain errors, sign-in on 401.
export async function api<T = unknown>(path: string, { method = 'GET', data, timeout = 0, etag = false, retried = false }: Options = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'x-rex-desk': '1' };
  if (etag && etags.has(path)) headers['If-None-Match'] = etags.get(path)!;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { method, headers, credentials: 'same-origin', ...(data === undefined ? {} : { body: JSON.stringify(data) }), ...(timeout ? { signal: AbortSignal.timeout(timeout) } : {}) });
  } catch (error) {
    const slow = (error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError';
    throw new ApiError(slow ? t('Your computer answered too slowly. Trying again.') : t('Cannot reach your computer. Trying again.'));
  }
  if (etag && response.status === 304 && bodies.has(path)) return bodies.get(path) as T;
  const text = await response.text().catch(() => '');
  let body: Record<string, unknown> = {};
  if (text) {
    try { body = JSON.parse(text); }
    catch {
      if (/text\/html/i.test(response.headers.get('content-type') || '')) { if (response.redirected) location.href = response.url; throw new ApiError(t('Sign in to Rex Desk again on this device.'), 401); }
      throw new ApiError(response.ok ? t('The answer from your computer was cut off. Trying again.') : t`Request failed (${response.status})`, response.status);
    }
  }
  if (response.status === 401 && body.signIn) {
    if (!retried) {
      const auth = await fetch('/api/auth', { headers: { 'x-rex-desk': '1' } }).then(reply => reply.json()).catch(() => null);
      if (auth?.current) return api<T>(path, { method, data, timeout, etag, retried: true });
    }
    // An ended sign-in also stops this phone's notices first, as the classic page did (signOutPhone(null): no account call).
    if (!location.hash.startsWith('#/signin')) { await import('../../../public/chat-webpush.js').then(module => module.signOutPhone(null)).catch(() => {}); location.hash = '#/signin'; }
    throw new ApiError(t('Sign in to Rex Desk.'), 401);
  }
  if (!response.ok) throw new ApiError(typeof body.error === 'string' ? t(body.error) : t`Request failed (${response.status})`, response.status);
  if (etag) { const tag = response.headers.get('etag'); if (tag) { etags.set(path, tag); bodies.set(path, body); } }
  return body as T;
}
