import { useSnapshot } from '../../lib/query';
import type { LockState } from '../../lib/lock';
import { useSettings } from './ctx';
import { LockManage } from './lock-manage';
import { LockSetup } from './lock-setup';
import '../../styles/lock.css';

/** The page behind the lock's row: the way to turn it on, or what there is to look after once it is on. */
export default function LockPage() {
  const { data } = useSnapshot(), again = useSettings(state => Boolean(state.extra.again)), on = Boolean((data as { database?: { lock?: LockState } } | undefined)?.database?.lock?.on);
  return on && !again ? <LockManage /> : <LockSetup again={again} />;
}
