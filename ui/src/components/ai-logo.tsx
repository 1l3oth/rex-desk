import { AI_LOGO } from '../../../public/ai-logos.js';

// An AI's brand mark, drawn from its one path and colour.
export function AiLogo({ id, size = 22, x, y }: { id: string; size?: number; x?: number; y?: number }) {
  const logo = (AI_LOGO as Record<string, { path: string; color: string } | undefined>)[id];
  return logo ? <svg x={x} y={y} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"><path d={logo.path} fill={logo.color} /></svg> : null;
}
export const hasAiLogo = (id: string) => Boolean((AI_LOGO as Record<string, unknown>)[id]);
