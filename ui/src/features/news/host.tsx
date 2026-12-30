import { Suspense, lazy, useState } from 'react';
import { detachedHere } from '../../lib/detach';
import { useStamp } from './data';

const Banner = lazy(() => import('./banner'));
const small = detachedHere || document.documentElement.classList.contains('embed');

/** Our own banners pop up in the main window. While there is none, nothing of it is even loaded. */
export function NewsHost() {
  const stamp = useStamp(), [had, setHad] = useState(false);
  // One that stands open stays, also when it was the last there was.
  if (stamp && !had) setHad(true);
  return had && !small ? <Suspense fallback={null}><Banner stamp={stamp} /></Suspense> : null;
}
