import { useSnapshot } from './query';

/** Whether the account server allows a feature here. On until the server says off, so offline or a new install hides nothing. */
export function useFlag(key: string): boolean {
  const { data: snap } = useSnapshot();
  return snap?.flags?.[key] !== false;
}
