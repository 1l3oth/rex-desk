import { useEffect, useState } from 'react';
import { loaded, loadAgent } from '../../classic/open';
import { useProfilePop } from './store';

// Light: the profile drawing loads only the first time a profile popup opens.
export function ProfilePopHost() {
  const id = useProfilePop(state => state.id);
  const [, ready] = useState(0);
  useEffect(() => { if (id && !loaded.agent) void loadAgent().then(() => ready(n => n + 1)); }, [id]);
  const Pop = loaded.agent?.ProfilePop;
  return id && Pop ? <Pop /> : null;
}
