import { useLayoutEffect, useRef, useState } from 'react';
import { t } from '../lib/i18n';
import { hereComputer } from '../lib/computers';

// On a phone: which computer is open. A tap goes back to the "Which computer?" page of the relay.
export function ComputerChip() {
  const [here] = useState(hereComputer);
  const chip = useRef<HTMLButtonElement>(null);
  // A name that does not fit whole is left out and the picture stands alone; the label keeps the name.
  useLayoutEffect(() => {
    const button = chip.current, row = button?.parentElement; if (!button || !row) return;
    const fit = () => {
      if (!row.offsetWidth) return;
      button.classList.remove('only'); const name = button.querySelector('span')!;
      button.classList.toggle('only', name.scrollWidth > name.clientWidth);
    };
    fit(); const watch = new ResizeObserver(fit); watch.observe(row); document.fonts.addEventListener('loadingdone', fit);
    return () => { watch.disconnect(); document.fonts.removeEventListener('loadingdone', fit); };
  }, []);
  if (!here) return null;
  return <button ref={chip} type="button" data-feature="computer-chip" className="m-computer" onClick={() => location.assign('/__rd/')} aria-label={t`${here.name}. Open another computer`}>
    <img src={here.src} alt="" width="24" height="24" /><span>{here.name}</span>
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
  </button>;
}
