import { mountDoor, roomFor } from '../../../../public/door/door.js';
import '../../../../public/door/door.css';

// The desk is a new page. The door goes on opening there while the desk loads behind it, so nobody waits for the picture and nothing flashes.
// The folder's name changes with its pictures: a browser keeps them for a year.
export const PICTURES = '/door/v1/';
const MARK = 'rex-walk-in', LONGEST = 5000;
interface Left { angle: number; where: ReturnType<typeof roomFor> }

// On the sign-in page, once the answer is yes. public/theme.js reads the mark before anything is painted.
export const leaveOpen = (now: () => Left) => { addEventListener('pagehide', () => { try { sessionStorage.setItem(MARK, JSON.stringify({ at: Date.now(), ...now() })); } catch { /* without a memory the desk just opens */ } }, { once: true }); };

// What the first visit ended with, for the first moment of the desk: connecting an AI, or a look around.
const FIRST = 'rex-first';
export const leaveWord = (word: 'connect' | 'look') => { try { sessionStorage.setItem(FIRST, word); } catch { /* the desk starts as it always did */ } };
export const takeWord = () => { try { const word = sessionStorage.getItem(FIRST) || ''; sessionStorage.removeItem(FIRST); return word; } catch { return ''; } };

// On the desk's page, before the desk is there.
export function walkIn() {
  const page = document.documentElement; if (!page.classList.contains('walk-in')) return;
  let left: Left | null = null; try { left = JSON.parse(sessionStorage.getItem(MARK) || 'null'); sessionStorage.removeItem(MARK); } catch { /* the usual start screen is there */ }
  if (!left?.where) return page.classList.remove('walk-in');
  const room = Object.assign(document.createElement('div'), { className: 'door-room walk-in-room' }), door = mountDoor(room, { base: PICTURES }), began = Date.now(), { where, angle } = left; document.body.append(room);
  door.fit(where); void door.to(angle, 1, { quick: true }); void door.to(84, 1);
  const look = setInterval(() => {
    if (!document.querySelector('.chat-shell') && Date.now() - began < LONGEST) return;
    clearInterval(look); page.classList.remove('walk-in'); room.dataset.in = where.look; setTimeout(() => { door.end(); room.remove(); }, 1000);
  }, 60);
}
