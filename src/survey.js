// The welcome questions (age range, where the person heard about Rex Desk). An answer is kept on this computer until the
// account service has it, and the service says when an account owes an answer for the current round.
export function createSurvey({ store: current, token: signIn, base, fetcher = fetch }) {
  const call = (token, route, options = {}) => fetcher(`${base}/v1/survey${route}`, { ...options, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000) });
  let sending = null;
  // Tried on every start, after every sign-in and every 5 minutes: an answer is never dropped.
  const send = () => sending ||= (async () => {
    const store = current(), saved = store?.get('survey', 'main');
    // An answer saved before the "sent" mark existed goes once more (the service keeps one row per person and round).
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
  // Should the window ask now? Never when nobody is signed in, an answer is still waiting to go, the service cannot say, or
  // the person skipped this round.
  const status = async () => {
    await send();
    const store = current(), token = signIn(), waiting = store?.get('survey', 'main');
    if (!store || !token || (waiting && waiting.sent !== true)) return { needed: false };
    try {
      const reply = await call(token, '/status');
      const found = reply.ok ? await reply.json() : null, round = Number(found?.round) || 0;
      if (found?.needed !== true || !round) return { needed: false };
      const skipped = store.get('survey', 'skip');
      // Left empty in the welcome tour, before the round was known: that counts as skipping the round that is on now.
      if (skipped && skipped.round === 0) { store.put('survey', 'skip', { round }); return { needed: false, round }; }
      return { needed: skipped?.round !== round, round };
    } catch { return { needed: false }; }
  };
  const skip = round => current()?.put('survey', 'skip', { round: Math.max(0, Math.trunc(Number(round)) || 0) });
  return { send, status, skip };
}
