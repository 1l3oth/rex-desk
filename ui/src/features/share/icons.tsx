import type { ReactNode } from 'react';
import type { Device } from './data';

const line = (shape: ReactNode, width = 2) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shape}</svg>
);
export const DEVICE: Record<Device, ReactNode> = {
  phone: line(<><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 18h2" /></>),
  laptop: line(<><rect x="5" y="5" width="14" height="10" rx="2" /><path d="M3 19h18" /></>),
  tablet: line(<><rect x="4.5" y="4" width="15" height="16" rx="2.5" /><path d="M11 17h2" /></>),
};
export const SHARE = line(<path d="M12 15V4M8 7.5 12 3.5l4 4M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />);
export const LESS = line(<path d="M6 12h12" />, 2.4), MORE = line(<path d="M12 6v12M6 12h12" />, 2.4);
