import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { t } from '../lib/i18n';
import { endHint, focusBlock, idOf, put, start, useArrange } from './arrange';
import { turn } from './back';
import { nameOf } from './blocks';
import { play, scaleOf } from './glide';
import { pin, remove, set } from './steps';
import { openWho } from './who';
import type { Block, BoardAgent, Size } from './types';

// The small menu of one widget: right click, a long press, or a click on it while the board is edited.
const SIZES = (): [Size, string][] => [['s', t('Small')], ['m', t('Medium')], ['l', t('Large')]];
export const closeMenu = () => put({ menu: null });
/** Without a place it opens in the widget itself, for the keyboard. */
export function openMenu(id: string, at?: { x: number; y: number }) {
  const box = document.querySelector<HTMLElement>(`.b[data-block="${CSS.escape(id)}"]`)?.getBoundingClientRect(); if (!box) return;
  endHint(); put({ menu: { id, x: at?.x || box.left + 24, y: at?.y || box.top + 40 }, sheet: '' });
}

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, Tab: 1, ArrowUp: -1, ArrowLeft: -1 };
function walk(event: KeyboardEvent<HTMLElement>) {
  const all = [...event.currentTarget.querySelectorAll('button')], at = all.findIndex(one => one === document.activeElement), step = event.key === 'Tab' && event.shiftKey ? -1 : STEPS[event.key];
  if (!step) return;
  event.preventDefault(); all[(at + step + all.length) % all.length]?.focus();
}
export function Menu({ agent, board }: { agent: BoardAgent; board: Block[] }) {
  const menu = useArrange(state => state.menu), on = useArrange(state => state.on), box = useRef<HTMLDivElement>(null), block = menu ? board.find(one => one.id === menu.id) : undefined;
  useLayoutEffect(() => {
    const node = box.current, panel = node?.offsetParent; if (!node || !menu || !(panel instanceof HTMLElement)) return;
    const edge = panel.getBoundingClientRect(), scale = scaleOf(panel), within = (value: number, room: number) => Math.max(8, Math.min(value, room - 8));
    node.style.left = `${within((menu.x - edge.left) / scale, panel.clientWidth - node.offsetWidth)}px`;
    node.style.top = `${within((menu.y - edge.top) / scale, panel.clientHeight - node.offsetHeight)}px`;
    play(node, [{ opacity: 0, transform: 'scale(.92)' }, { opacity: 1, transform: 'none' }], 180);
    node.querySelector<HTMLElement>('[aria-checked=true]')?.focus({ preventScroll: true });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const away = (event: PointerEvent) => { if (event.target instanceof Element && !event.target.closest('.b-menu')) closeMenu(); };
    document.addEventListener('pointerdown', away, true); return () => document.removeEventListener('pointerdown', away, true);
  }, [menu]);
  if (!menu || !block) return null;
  const id = idOf(agent), then = (run: () => void) => () => { closeMenu(); run(); }, size = (value: Size) => then(() => { set(id, block, { size: value }); focusBlock(block.id); });
  return (
    <div ref={box} className="b-menu" role="menu" tabIndex={-1} aria-label={nameOf(block)} onKeyDown={walk}>
      <div className="b-sizes" role="group" aria-label={t('Size')}>{SIZES().map(([value, name]) => (
        <button key={value} type="button" role="menuitemradio" className={value} data-pick={`size:${value}`}
          aria-checked={block.size === value} onClick={size(value)}><i aria-hidden="true" />{name}</button>
      ))}</div>
      <button type="button" role="menuitem" data-pin onClick={then(() => pin(id, block))}>{block.pinned ? t('No longer on top') : t('Keep it on top')}</button>
      <button type="button" role="menuitem" data-look onClick={then(() => void turn(block.id))}>{t('Change its look…')}</button>
      <button type="button" role="menuitem" data-who-has onClick={then(() => openWho(block.id))}>{t('Who has it…')}</button>
      {on ? null : <button type="button" role="menuitem" data-edit-all onClick={then(start)}>{t('Edit all widgets')}</button>}
      <button type="button" role="menuitem" className="bad" data-remove-it onClick={then(() => remove(id, block))}>{t('Remove')}</button>
    </div>
  );
}
