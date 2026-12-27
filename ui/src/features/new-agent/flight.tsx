import { useEffect, type CSSProperties } from 'react';
import { motion } from 'motion/react';

// The face leaves the window and lands in the list and in the head of its chat; the words fly along and become the person's message.
// The chat knows nothing of it: its own face and message are only held back until the flying ones are there.
interface Box { x: number; y: number; w: number; h: number }
const box = (element: Element): Box => { const { left: x, top: y, width: w, height: h } = element.getBoundingClientRect(); return { x, y, w, h }; };
const shown = (element: Element | null | undefined): element is HTMLElement => Boolean(element && element.getClientRects().length);
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Where the agent stands once its chat is open. Waits for the chat, and a little longer for the first message in it. */
export async function placesOf(agent: { id: string; name: string }, runId: string, withWords: boolean) {
  const started = performance.now(), here = () => location.hash.includes(runId) && document.querySelector('.chat-head .ch-name')?.textContent === agent.name;
  const look = () => ({
    faces: here() ? [document.querySelector('.chat-head .ch-av img'), document.querySelector(`[data-drag-id="${CSS.escape(agent.id)}"] .av img`)].filter(shown) : [],
    words: here() && withWords ? [...document.querySelectorAll('.feed-flow .msg.mine .bubble')].filter(shown).at(-1) || null : null,
  });
  for (;;) {
    const found = look(), late = performance.now() - started;
    if ((found.faces.length && (found.words || !withWords)) || late > (found.faces.length ? 1200 : 3000)) return found;
    await wait(40);
  }
}

interface Words { text: string; w: number; h: number; from: { x: number; y: number; size: number }; to: { x: number; y: number; size: number }; look: CSSProperties }
export interface Plan { face: { src: string; from: Box; to: Box[] }; words: Words | null; land: () => void }
// How big it is drawn: the window grows with the screen, and the chat with the text size in Settings.
const scaleOf = (element: HTMLElement) => element.getBoundingClientRect().width / element.offsetWidth || 1;
/** The flight from the window to those places, and what shows the real ones again. */
export function planOf(src: string, face: Element, words: HTMLElement | null, places: Awaited<ReturnType<typeof placesOf>>): Plan | null {
  if (!places.faces.length) return null;
  const held = [...places.faces, ...(places.words ? [places.words] : [])], plan: Plan = { face: { src, from: box(face), to: places.faces.map(box) }, words: null, land: () => { for (const element of held) element.style.opacity = ''; } };
  if (words && places.words) {
    const start = getComputedStyle(words), bubble = getComputedStyle(places.words), { color, fontFamily, fontSize, fontWeight, lineHeight } = getComputedStyle(places.words.querySelector('p') || places.words);
    const from = box(words), to = box(places.words), drawn = scaleOf(words), w = places.words.offsetWidth, h = places.words.offsetHeight;
    // The words begin as big as they stand in the window, with their first letter in its place.
    const size = parseFloat(start.fontSize) * drawn / parseFloat(fontSize), { backgroundColor, borderTopColor, borderTopWidth, borderRadius, paddingTop, paddingLeft } = bubble;
    plan.words = { text: places.words.innerText.trim(), w, h, to: { x: to.x, y: to.y, size: scaleOf(places.words) }, from: { size, x: from.x + parseFloat(start.paddingLeft) * drawn - parseFloat(paddingLeft) * size, y: from.y + from.h / 2 - h * size / 2 },
      look: { backgroundColor, border: `${borderTopWidth} solid ${borderTopColor}`, borderRadius, padding: `${paddingTop} ${paddingLeft}`, color, fontFamily, fontSize, fontWeight, lineHeight } };
  }
  for (const element of held) element.style.opacity = '0';
  return plan;
}

const ACROSS = { type: 'spring', stiffness: 88, damping: 16.5 } as const, DOWN = { type: 'spring', stiffness: 128, damping: 20 } as const;
export function Flight({ plan, done }: { plan: Plan; done: () => void }) {
  const { face, words } = plan;
  useEffect(() => {
    const timer = setTimeout(done, 1000);
    return () => { clearTimeout(timer); plan.land(); };
  }, [plan, done]);
  return (
    <div className="na-flight" aria-hidden="true">
      {words ? <motion.div initial={{ transform: `translateX(${words.from.x}px)` }} animate={{ transform: `translateX(${words.to.x}px)` }} transition={ACROSS}>
        <motion.div className="na-words" style={{ width: words.w + 1, height: words.h }} initial={{ transform: `translateY(${words.from.y}px) scale(${words.from.size})` }} animate={{ transform: `translateY(${words.to.y}px) scale(${words.to.size})` }} transition={DOWN}>
          <motion.i style={{ backgroundColor: words.look.backgroundColor, border: words.look.border, borderRadius: words.look.borderRadius }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }} />
          <p style={{ ...words.look, backgroundColor: 'transparent', borderColor: 'transparent' }}>{words.text}</p>
        </motion.div></motion.div> : null}
      {face.to.map((to, index) => <motion.div key={index} initial={{ transform: `translateX(${face.from.x}px)` }} animate={{ transform: `translateX(${to.x}px)` }} transition={{ ...ACROSS, delay: index * 0.045 }}>
        <motion.img className="na-face" src={face.src} width={face.from.w} height={face.from.h} alt="" initial={{ transform: `translateY(${face.from.y}px) scale(1)` }} animate={{ transform: `translateY(${to.y}px) scale(${to.w / face.from.w})` }} transition={{ ...DOWN, delay: index * 0.045 }} /></motion.div>)}
    </div>
  );
}
