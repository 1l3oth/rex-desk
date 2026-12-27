// The real places on the desk that the welcome points at. Each carries data-spot, so a new look of the list does not break it.
export type Spot = 'rex' | 'say' | 'inbox' | 'add' | 'phone' | 'list' | 'chat' | 'week';
// The message box carries its mark on the strip across the chat; the box people see is inside it.
export const spotAt = (spot: Spot) => `[data-spot="${spot}"]${spot === 'say' ? ' .box2' : ''}`;
// Null when it is not there or not on screen: a phone shows either the list or the chat.
export function spotBox(spot: Spot) {
  const box = document.querySelector(spotAt(spot))?.getBoundingClientRect();
  return box && box.width > 1 && box.height > 1 && box.right > 0 && box.left < innerWidth ? box : null;
}
