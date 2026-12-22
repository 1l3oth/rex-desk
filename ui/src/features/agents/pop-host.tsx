import { useEffect, useState } from 'react';
import { loaded, loadAgent } from '../../classic/open';
import { useSnapshot } from '../../lib/query';
import { t } from '../../lib/i18n';
import { useUi } from '../../lib/ui-store';
import { useProfilePop } from './store';

// Light: the profile drawing loads only the first time a profile popup opens.
export function ProfilePopHost() {
  const id = useProfilePop(state => state.id), kept = Boolean(useSnapshot().data?.kept);
  // Its forms would show the last desk's cut texts: it opens once the real desk is here.
  useEffect(() => { if (id && kept) { useProfilePop.getState().close(); useUi.getState().say(t('Rex Desk is still opening. Nothing was changed. Try again in a moment.'), true); } }, [id, kept]);
  const [, ready] = useState(0);
  useEffect(() => { if (id && !loaded.agent) void loadAgent().then(() => ready(n => n + 1)); }, [id]);
  const Pop = loaded.agent?.ProfilePop;
  return id && Pop && !kept ? <Pop /> : null;
}
