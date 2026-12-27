import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { AnimatePresence, LayoutGroup, MotionConfig } from 'motion/react';
import { putConfig, snapConfig } from '../../classic/tour-ai';
import { useUi } from '../../lib/ui-store';
import { beginFirstJob } from './first-job';
import Opening from './opening';
import Questions from './questions';
import { deskNow, keepWelcome, useWelcome, type Ending } from './store';
import Tour from './tour';
import './welcome.css';

// A second computer of somebody who has agents or chats already: only the AI of this computer is asked, then the desk is there.
const known = () => Boolean(deskNow()?.specialists?.some(agent => agent.kind !== 'main' && !(agent as { demo?: boolean }).demo) || deskNow()?.runs?.length);
const phone = () => matchMedia('(max-width:760px)').matches;

/** The welcome: the questions, the desk coming out of our logo, the tour. One LayoutGroup, so the logo can fly from one to the next.
 * Never mode="popLayout": it writes a style tag, which this app's own safety rule for pages refuses. */
export default function Flow() {
  const { stage, set } = useWelcome(), go = useNavigate(), say = useUi(state => state.say), [only] = useState<'' | 'ai'>(() => known() ? 'ai' : '');
  const ended = async ({ work, own, say: job, look }: Ending) => {
    set(only ? '' : 'opening'); void go({ to: '/chat' });
    try {
      if (!only) await keepWelcome({ work, own, job: look ? '' : job, look, began: true });
      await putConfig({ ...snapConfig(), tourDismissed: true });
      if (!only && !look) await beginFirstJob();
    } catch (error) { say((error as Error).message, true); }
  };
  return (
    <MotionConfig reducedMotion="user"><LayoutGroup id="welcome"><AnimatePresence>
      {stage === 'questions' ? <Questions key="questions" only={only} done={end => void ended(end)} /> : null}
      {stage === 'opening' ? <Opening key="opening" next={() => set(phone() ? '' : 'tour')} /> : null}
      {stage === 'tour' ? <Tour key="tour" done={() => set('')} /> : null}
    </AnimatePresence></LayoutGroup></MotionConfig>
  );
}
