import { agentPicture } from '../../classic/av';
import { showOverlay } from '../../components/overlay';
import { TEAM } from './team';
import { NewAgent } from './window';

const readFaces = () => import('../../../../public/avatars.js').then(module => module.AVATARS as string[]);
/** The faces drawn once while the desk is quiet, so the window opens without a hitch the first time. */
export async function warm() {
  const faces = await readFaces();
  for (const { face } of TEAM) { const picture = new Image(); picture.src = agentPicture({ avatar: `a:${face}` }, faces); void picture.decode().catch(() => {}); }
}

let shown = false;
/** Opens the window for a new agent. It grows out of the button that was pressed, or out of the + at Agents. */
export async function openNewAgent(project = '') {
  if (shown) return;
  shown = true;
  const pressed = document.activeElement instanceof HTMLButtonElement ? document.activeElement : document.querySelector('.sec-add[data-spot=add]'), from = pressed?.getClientRects()[0] || null;
  await readFaces().catch(() => {});
  showOverlay(close => <NewAgent from={from} project={project} close={() => { shown = false; close(); if (pressed instanceof HTMLElement && document.activeElement === document.body) pressed.focus({ preventScroll: true }); }} />);
}
