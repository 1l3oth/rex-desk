const QUIET_MS = 1500;

/** Loads one part after the other, the first after a while, each only when nobody has pressed or typed for a moment: a press never waits behind them. */
export async function loadQuietly(parts: (() => Promise<unknown>)[], after = 0) {
  let from = performance.now() + after;
  const busy = () => { from = Math.max(from, performance.now() + QUIET_MS); }, events = ['pointerdown', 'keydown'] as const;
  for (const event of events) addEventListener(event, busy, { capture: true, passive: true });
  try {
    for (const part of parts) {
      for (let left = from - performance.now(); left > 0; left = from - performance.now()) await new Promise(done => setTimeout(done, left));
      await new Promise<unknown>(done => 'requestIdleCallback' in window ? requestIdleCallback(done, { timeout: 2000 }) : setTimeout(done, 50));
      await part().catch(() => {});
    }
  } finally { for (const event of events) removeEventListener(event, busy, { capture: true }); }
}
