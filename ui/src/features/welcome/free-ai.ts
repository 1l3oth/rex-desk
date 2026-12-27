// What the first job can run on. No imports, so a test reads it as it is.
export type Pull = { setup?: boolean; state?: string; completed?: number; total?: number; error?: string };
export interface Ai { model: string; here: boolean; signedIn: boolean; found: boolean; pull?: Pull; kept: boolean }
export type Step = { do: 'go' | 'use-free' | 'stopped'; error?: string } | { do: 'wait'; percent: number | null };

// model: the one agents get now. It can be the free one while that still downloads. here: that free one is on this computer.
// found: any free one is. pull: its download. kept: the job waited for it before.
export function aiStep({ model, here, signedIn, found, pull, kept }: Ai): Step {
  const free = model.startsWith('local:');
  if (free ? here : signedIn) return { do: 'go' };
  if (found) return { do: 'use-free' };
  if (pull && pull.state !== 'failed') return { do: 'wait', percent: pull.total ? Math.floor((pull.completed || 0) / pull.total * 100) : null };
  return pull || kept || free ? { do: 'stopped', error: pull?.error || '' } : { do: 'go' };
}
