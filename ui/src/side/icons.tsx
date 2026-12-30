import type { ReactNode } from 'react';

// The small picture before the name of a widget that comes with the app, drawn like the ones on the left side. A phone leaves it out.
const SHAPES: Record<string, ReactNode> = {
  messages: <><path d="M4 5h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3.5V15H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" /><path d="M21 9.500v7a2 2 0 0 1-2 2v2.500L16 18.500h-4" /></>,
  gallery: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.5" cy="9.5" r="1.7" /><path d="m4 18 5.5-5 3.5 3 3-2.5 5 4.5" /></>,
  files: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  terminal: <><rect x="2.5" y="4" width="19" height="16" rx="3" /><path d="m7 9.5 3 2.5-3 2.500M12.5 15H17" /></>,
  about: <><circle cx="12" cy="8" r="4" /><path d="M4.5 21a7.5 7.5 0 0 1 15 0" /></>,
};
export const Icon = ({ type }: { type: string }) => SHAPES[type]
  ? <svg className="b-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true">{SHAPES[type]}</svg> : null;
