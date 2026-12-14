import { askWindow } from './detach';

// Moving the window by our own headers. The move starts on the mouse's first movement with the button down, not on the press:
// started on the press, macOS and Linux (WebKit) give the press to the window manager, so a click and a double click (zoom)
// never reach the page, and a press held still before moving found no mouse event to move with. A click and a double click stay
// the page's own. The desktop app marks itself with __REX_DRAG when it lets the page ask Tauri directly
// (desktop/src-tauri/capabilities/window-drag.json); an older app is asked through a link, as before.
type Shell = { __REX_DRAG?: boolean; __TAURI_INTERNALS__?: { invoke: (command: string) => Promise<unknown> } };
const shell = () => window as unknown as Shell;
export function startDrag() {
  const tauri = shell().__REX_DRAG ? shell().__TAURI_INTERNALS__ : undefined;
  if (!tauri) { askWindow('drag'); return; }
  tauri.invoke('plugin:window|start_dragging').catch(() => askWindow('drag'));
}
// A press that becomes a drag swallows the click that would follow it (the name would open the profile).
let draggedAt = 0;
export const justDragged = () => { const was = draggedAt > 0 && Date.now() - draggedAt < 1500; draggedAt = 0; return was; };
// Linux: the press that brings a window to the front moves it at once. The window manager that focuses on that click keeps the
// pointer, so a move asked on the next movement found nothing to move; and that press is no double click anyway.
let focusedAt = 0;
if (typeof window !== 'undefined') window.addEventListener('focus', event => { if (event.target === window) focusedAt = Date.now(); });
export function dragOnMove(event: { button: number; detail: number; clientX: number; clientY: number }) {
  if (event.button !== 0 || event.detail > 1) return;
  if ((window as unknown as { __REX_SHELL?: string }).__REX_SHELL === 'linux' && (!document.hasFocus() || Date.now() - focusedAt < 400)) { draggedAt = Date.now(); startDrag(); return; }
  const x = event.clientX, y = event.clientY;
  const done = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', done); };
  const move = (next: MouseEvent) => { if (Math.hypot(next.clientX - x, next.clientY - y) < 4) return; done(); draggedAt = Date.now(); startDrag(); };
  addEventListener('mousemove', move); addEventListener('mouseup', done);
}
