export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function until(what, look, seconds = 45) {
  const end = Date.now() + seconds * 1000; let last;
  while (Date.now() < end) { try { const found = await look(); if (found) return found; last = null; } catch (error) { last = error; } await sleep(400); }
  throw new Error(`Waited ${seconds} s for ${what}, and it did not come.${last ? ` (${(last.stderr || last.message).trim().slice(0, 600)})` : ''}`);
}
