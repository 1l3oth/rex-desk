import { becomes } from './becomes.js';

/**
 * Presses a button inside a locked frame with the mouse, where it really is: the chat is drawn at nine tenths, which Playwright does not
 * count inside of frames. A page that just grew knows its new size before it is on the screen, and until then the browser gives the mouse
 * to what stood there before. A person presses what they see, so this waits until the button feels the pointer.
 */
export async function pressInFrame(page, frame, button) {
  let step = 0;
  const feels = async () => {
    const place = await frame.evaluate(node => node.getBoundingClientRect().toJSON());
    const spot = await button.evaluate(node => { const box = node.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2, wide: innerWidth }; });
    const scale = place.width / spot.wide; step = 1 - step;
    await page.mouse.move(place.x + spot.x * scale + step, place.y + spot.y * scale);
    return button.evaluate(node => node.matches(':hover'));
  };
  await becomes(feels, true, 'the button feels the pointer'); await page.mouse.down(); await page.mouse.up();
}
