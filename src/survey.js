export function createSurvey({ store: current, token: signIn, base, fetcher = fetch }) {
  const call = (token, route, options = {}) => fetcher(`${base}/v1/survey${route}`, { ...options, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000) });
  let sending = null;
  const send = () => sending ||= (async () => {
    const store = current(), saved = store?.get('survey', 'main');
    if (!saved || saved.sent === true) return false;
    const token = signIn();
    if (!token) return false;
    const { sent, tries, error, ...answer } = saved;
    const unchanged = () => store.get('survey', 'main')?.at === saved.at;
    try {
      const reply = await call(token, '', { method: 'POST', body: JSON.stringify(answer) });
      if (!reply.ok) throw new Error(`The account service answered ${reply.status}.`);
      if (unchanged()) store.put('survey', 'main', { ...answer, sent: true, sentAt: new Date().toISOString() });
      return true;
    } catch (failure) {
      if (unchanged()) store.put('survey', 'main', { ...saved, tries: (tries || 0) + 1, error: String(failure.message || failure).slice(0, 200) });
      return false;
    }
  })().finally(() => { sending = null; });
  const status = async () => {
    await send();
    const store = current(), token = signIn(), waiting = store?.get('survey', 'main');
    if (!store || !token || (waiting && waiting.sent !== true)) return { needed: false };
    try {
      const reply = await call(token, '/status');
      const found = reply.ok ? await reply.json() : null, round = Number(found?.round) || 0;
      if (found?.needed !== true || !round) return { needed: false };
      const skipped = store.get('survey', 'skip');
      if (skipped && skipped.round === 0) { store.put('survey', 'skip', { round }); return { needed: false, round }; }
      return { needed: skipped?.round !== round, round };
    } catch { return { needed: false }; }
  };
  const skip = round => current()?.put('survey', 'skip', { round: Math.max(0, Math.trunc(Number(round)) || 0) });
  return { send, status, skip };
}
