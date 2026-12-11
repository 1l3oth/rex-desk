import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));

// The message box keeps the AI, model, effort and permission behind one settings chip: these open it, list and pick the way a person does.
const exact = text => new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
export async function openChip(page) {
  if (!await page.locator('.set-pop').count()) await page.locator('.composer .set-chip').click();
  await page.locator('.set-pop').waitFor();
}
export async function closeChip(page) {
  if (await page.locator('.set-pop').count()) await page.keyboard.press('Escape');
  await page.locator('.set-pop').waitFor({ state: 'detached' });
}
// id is opt-provider, opt-model, opt-effort or opt-mode, as the hidden fields that hold the values.
export async function chipOptions(page, id) {
  await openChip(page);
  if (id === 'opt-effort') return page.locator('.set-pop [data-effort]').allInnerTexts();
  if (!await page.locator('.pop .pop-item').count()) await page.locator(`.set-pop [data-pick="${id}"] .pick2-btn`).click();
  await page.locator('.pop .pop-item').first().waitFor();
  const items = await page.locator(id === 'opt-provider' ? '.pop .pop-item b' : '.pop .pop-item').allInnerTexts();
  await page.locator(`.set-pop [data-pick="${id}"] .pick2-btn`).click();
  await page.locator('.pop').waitFor({ state: 'detached' });
  return items;
}
const CHIP_PARTS = { 'opt-provider': '.set-pop [data-pick="opt-provider"]', 'opt-model': '.set-pop [data-pick="opt-model"]', 'opt-effort': '.set-pop [data-effort]', 'opt-mode': '.set-pop [data-pick="opt-mode"]' };
export async function chipHas(page, id) {
  await openChip(page);
  return await page.locator(CHIP_PARTS[id]).count() > 0;
}
export async function chipPick(page, id, text) {
  await openChip(page);
  if (id === 'opt-effort') await page.locator('.set-pop [data-effort]', { hasText: exact(text) }).click();
  else {
    await page.locator(`.set-pop [data-pick="${id}"] .pick2-btn`).click();
    const items = page.locator('.pop .pop-item');
    await (id === 'opt-provider' ? items.filter({ has: page.locator('b', { hasText: exact(text) }) }) : items.filter({ hasText: text }).first()).click();
    if (id === 'opt-provider') return;
  }
  await page.waitForFunction(want => (document.querySelector('.composer .set-chip')?.getAttribute('title') || '').includes(want), text, { timeout: 5000 });
}
