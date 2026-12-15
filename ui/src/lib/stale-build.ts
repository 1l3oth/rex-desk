// A phone page left open (an installed iPhone app resumes, it does not reload) kept the old build after the desk updated.
type Doc = Pick<Document, 'documentElement'>;
type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function staleBuild(served: string | undefined, doc: Doc = document, store: Store = sessionStorage, reload = () => location.reload()) {
  const mine = doc.documentElement.dataset.rexBuild || '';
  if (!mine || !served || mine === served) return false;
  // Once per build: a page that still comes back old must not reload in a loop.
  const key = `rex-reloaded-${served}`;
  try { if (store.getItem(key)) return false; store.setItem(key, '1'); } catch { return false; }
  reload();
  return true;
}
