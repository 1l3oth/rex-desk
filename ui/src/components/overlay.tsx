import { Fragment, useEffect, type ReactNode } from 'react';
import { create } from 'zustand';
import { useSnapshot } from '../lib/query';

// Dialogs and menus opened from a click anywhere (a right click on an agent, a menu item): each is a React element drawn here, above the page.
type Entry = { id: number; render: (close: () => void) => ReactNode };
const useOverlays = create<{ list: Entry[] }>(() => ({ list: [] }));
let next = 0;
const closeOf = (id: number) => () => useOverlays.setState(state => ({ list: state.list.filter(entry => entry.id !== id) }));
export function showOverlay(render: (close: () => void) => ReactNode) {
  const id = ++next; useOverlays.setState(state => ({ list: [...state.list, { id, render }] }));
  return closeOf(id);
}
export function OverlayHost() {
  const list = useOverlays(state => state.list), kept = Boolean(useSnapshot().data?.kept);
  // A dialog filled from the last desk closes when the real one comes, so nothing cut is saved from it.
  useEffect(() => { if (kept) return () => useOverlays.setState({ list: [] }); }, [kept]);
  return <>{list.map(entry => <Fragment key={entry.id}>{entry.render(closeOf(entry.id))}</Fragment>)}</>;
}
