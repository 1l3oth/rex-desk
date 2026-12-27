import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { motion } from 'motion/react';
import NextStepReact, { type CardProps, type Stop } from 'nextstep/NextStepReact.js';
import { NextStepProvider, useNextStep } from 'nextstep/NextStepContext.js';
import { usePanes } from '../../classic/panes';
import { RexCore } from '../../classic/av';
import { t } from '../../lib/i18n';
import { SPRING } from './motion';
import { spotAt, spotBox, type Spot } from './spots';
import './tour.css';

const STOPS: { spot: Spot; side: string; title: string; text: string }[] = [
  { spot: 'rex', side: 'bottom-left', title: t('This is me'), text: t('Tell me what you need. I hand it to the right agent and bring you the result.') },
  { spot: 'say', side: 'top', title: t('Write, or just talk'), text: t('Hold Space and say it. You can add something while I work.') },
  { spot: 'inbox', side: 'bottom-left', title: t('When I need you'), text: t('My questions wait here, and on your phone.') },
  { spot: 'add', side: 'right', title: t('Your own team'), text: t('One agent for each kind of work. I can make it for you.') },
  { spot: 'phone', side: 'top-left', title: t('Your desk on your phone'), text: t('Scan once. The same chats, wherever you are.') },
];
// Not there, or scrolled out of the side list: that stop is left out.
function onScreen(spot: Spot) {
  const box = spotBox(spot), list = box && document.querySelector(spotAt(spot))?.closest('.rail-scroll')?.getBoundingClientRect();
  return Boolean(box && (!list || (box.top >= list.top - 1 && box.bottom <= list.bottom + 1)));
}
// A card beside its place stands in the middle of it, unless that would leave the window.
const sideOf = (spot: Spot, side: string) => {
  const box = spotBox(spot), middle = box ? box.top + box.height / 2 : 0;
  return side !== 'right' ? side : middle < 130 ? 'right-top' : middle > innerHeight - 130 ? 'right-bottom' : side;
};
const stopOf = ({ spot, side, title, text }: typeof STOPS[number]): Stop => ({ icon: null, title, content: text, selector: spotAt(spot), side: sideOf(spot, side), pointerPadding: 10, pointerRadius: 14 });
// nextstepjs's own router adapter writes a line to the console on every draw, and the tour never changes pages.
const stay = () => ({ push: () => {}, getCurrentPath: () => '/' });

function TourCard({ step, currentStep, totalSteps, nextStep, prevStep, skipTour, arrow }: CardProps) {
  const card = useRef<HTMLDivElement>(null), main = useRef<HTMLButtonElement>(null);
  useEffect(() => { main.current?.focus({ preventScroll: true }); }, [currentStep]);
  // The desk under the dimmed page gets no focus. What opens above the tour (the app's own question, search) keeps it.
  useEffect(() => {
    const hold = () => main.current?.focus({ preventScroll: true });
    const taken = (event: FocusEvent) => { if ((event.target as Element).closest?.('.chat-shell')) hold(); };
    const pressed = () => setTimeout(() => { if (document.activeElement === document.body) hold(); });
    document.addEventListener('focusin', taken); document.addEventListener('pointerup', pressed);
    return () => { document.removeEventListener('focusin', taken); document.removeEventListener('pointerup', pressed); };
  }, []);
  const around = (event: KeyboardEvent) => {
    if (event.key !== 'Tab') return;
    const buttons = [...card.current!.querySelectorAll('button')], at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    event.preventDefault(); buttons[(at + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
  };
  return (
    <div ref={card} className="wlc-tc" data-feature="welcome" role="dialog" aria-modal="true" aria-labelledby="wlc-tc-title" aria-describedby="wlc-tc-text" onKeyDown={around}>
      <div className="wlc-tc-top"><RexCore size="sm" /><b id="wlc-tc-title">{step.title}</b></div>
      <p id="wlc-tc-text">{step.content}</p>
      <div className="wlc-tc-foot">
        <div className="wlc-tc-dots" role="img" aria-label={`${currentStep + 1} / ${totalSteps}`}>{Array.from({ length: totalSteps }, (_, index) => <motion.i key={index} layout transition={SPRING} className={index === currentStep ? 'at' : index < currentStep ? 'past' : ''} />)}</div>
        {currentStep ? <button type="button" className="btn quiet" onClick={prevStep}>{t('Back')}</button> : <button type="button" className="btn quiet" onClick={() => skipTour?.()}>{t('Skip')}</button>}
        <button ref={main} type="button" className="btn primary" onClick={nextStep}>{currentStep + 1 === totalSteps ? t('Done') : t('Next')}</button>
      </div>
      {arrow}
    </div>
  );
}

function Stops({ done }: { done: () => void }) {
  const go = useNavigate(), { currentStep, isNextStepVisible, startNextStep } = useNextStep(), [stops, setStops] = useState<Stop[]>([]), shown = useRef(false), end = useRef(done);
  end.current = done;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, narrow = matchMedia('(max-width:760px)');
    void go({ to: '/chat' });
    if (!usePanes.getState().rail) usePanes.getState().toggle('rail');
    let tries = 0;
    // The chat page and the list may still be on their way.
    const timer = setInterval(() => {
      const found = STOPS.filter(stop => onScreen(stop.spot));
      if (found.length < STOPS.length && ++tries < 20) return;
      clearInterval(timer);
      if (found.length && !narrow.matches) setStops(found.map(stopOf)); else end.current();
    }, 100);
    const shrunk = () => { if (narrow.matches) end.current(); };
    narrow.addEventListener('change', shrunk);
    return () => {
      clearInterval(timer); narrow.removeEventListener('change', shrunk);
      const back = before?.isConnected && before !== document.body ? before : document.querySelector<HTMLElement>('#composer textarea');
      back?.focus({ preventScroll: true });
    };
  }, [go]);
  useEffect(() => { if (stops.length) startNextStep('desk'); }, [stops, startNextStep]);
  useEffect(() => { if (isNextStepVisible) shown.current = true; else if (shown.current) end.current(); }, [isNextStepVisible]);
  // nextstepjs follows a place that changes its size, not one that only moves (a new meeting room pushes "+" down).
  useEffect(() => {
    const spot = stops[currentStep]?.selector;
    if (!spot) return;
    const where = () => { const box = document.querySelector(spot)?.getBoundingClientRect(); return box ? `${box.left} ${box.top}` : ''; };
    let was = where();
    const timer = setInterval(() => { const now = where(); if (now !== was) { was = now; dispatchEvent(new Event('resize')); } }, 200);
    return () => clearInterval(timer);
  }, [stops, currentStep]);
  const dark = document.documentElement.dataset.theme !== 'light';
  // Above the desk and the app's dialogs, below its toasts (30), its own question box and the window bar.
  return stops.length ? <NextStepReact steps={[{ tour: 'desk', steps: stops }]} cardComponent={TourCard} navigationAdapter={stay} disableConsoleLogs noInViewScroll scrollToTop={false} clickThroughOverlay={false}
    shadowRgb="4,6,11" shadowOpacity={dark ? '0.66' : '0.45'} overlayZIndex={31} cardTransition={{ type: 'spring', stiffness: 150, damping: 21 }} arrowStyle={{ color: 'var(--solid)' }} /> : null;
}

/** The tour of five stops on the real desk, also from the account menu ("Take the tour"). */
export default function Tour({ done }: { done: () => void }) {
  return <NextStepProvider><Stops done={done} /></NextStepProvider>;
}
