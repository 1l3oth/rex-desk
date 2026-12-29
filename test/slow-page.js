// Test pages as on a slow computer (REXDESK_SLOW_PAGE=1, npm run test:slow): the next picture and the desk's answers come late.
// A test that reads the page a moment too early is red here, not on GitHub. Nothing else is slowed, so a run stays short.
const PICTURE_MS = 120, ANSWER_MS = 250;

function late({ picture, answer }) {
  const draw = window.requestAnimationFrame.bind(window), ask = window.fetch.bind(window), timers = new Map();
  let last = 0;
  // What was called off stays called off.
  window.requestAnimationFrame = work => {
    const id = ++last;
    timers.set(id, setTimeout(() => draw(now => { if (timers.delete(id)) work(now); }), picture));
    return id;
  };
  window.cancelAnimationFrame = id => { clearTimeout(timers.get(id)); timers.delete(id); };
  window.fetch = async (...given) => {
    const response = await ask(...given);
    await new Promise(done => { setTimeout(done, answer); });
    return response;
  };
}

/** Makes every page of this browser slow. */
export function slowBrowser(browser) {
  const newContext = browser.newContext.bind(browser), newPage = browser.newPage.bind(browser), given = [late, { picture: PICTURE_MS, answer: ANSWER_MS }];
  browser.newContext = async options => { const context = await newContext(options); await context.addInitScript(...given); return context; };
  browser.newPage = async options => { const page = await newPage(options); await page.addInitScript(...given); return page; };
  return browser;
}
