// A small fixed icon set, drawn inline (no icon font, no emoji). 24-unit grid, 1.75 stroke.
const paths = {
  desk: 'M4 5h16v11H4zM9 20h6M12 16v4',
  chat: 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 9.5h8M8 12.5h5',
  agents: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19c0-3 2.7-5 6-5s6 2 6 5M16 5.5a3 3 0 0 1 0 5.5M18 14c2 .6 3 2.3 3 5',
  tasks: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
  rooms: 'M4 5h12v9H8l-4 3zM20 9v9l-3-2h-7',
  market: 'M4 8h16l-1 11H5zM8 8a4 4 0 0 1 8 0',
  files: 'M4 6a1 1 0 0 1 1-1h5l2 2h7a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2 .3-1.4-1.4L17 5l-3-1-1 2h-2l-1-2-3 1 .4 2-1.4 1.4L4 8 3 11l2 1v2l-2 1 1 3 2-.4 1.4 1.4L7 21l3 1 1-2h2l1 2 3-1-.4-2 1.4-1.4 2 .4 1-3-2-1z',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z',
  back: 'M15 18l-6-6 6-6',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6',
  inbox: 'M4 13h4l1.5 3h5L16 13h4M5 6h14l1 7v5H4v-5z',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c0-3.3 3.6-6 8-6s8 2.7 8 6',
  split: 'M4 5h16v14H4zM12 5v14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, label }: { name: IconName; label?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path d={paths[name]} />
    </svg>
  );
}

export function Mark() {
  return (
    <svg viewBox="0 0 64 64" width="24" height="24" aria-hidden="true">
      <rect x="2" y="2" width="60" height="60" rx="16" />
      <g><rect x="16" y="16" width="14" height="14" rx="3" /><rect x="34" y="16" width="14" height="14" rx="3" /><rect x="16" y="34" width="14" height="14" rx="3" /><rect x="34" y="34" width="14" height="14" rx="3" opacity=".45" /></g>
    </svg>
  );
}
