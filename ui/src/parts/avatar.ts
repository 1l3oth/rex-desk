import { t } from '../../../public/i18n.js';
import { AVATARS, AVATAR_GROUPS, AVATAR_CREDIT } from '../../../public/avatars.js';
import { agentPicture } from '../classic/av';

const shrink = (file: any) => new Promise((resolve, reject) => {
  if (!/^image\//.test(file.type)) return reject(new Error(t('Pick a picture file (PNG, JPEG, WebP or GIF).')));
  const image = new Image(), url = URL.createObjectURL(file);
  image.onload = () => {
    const size = 128, canvas = Object.assign(document.createElement('canvas'), { width: size, height: size }), context = canvas.getContext('2d');
    const side = Math.min(image.naturalWidth, image.naturalHeight), x = (image.naturalWidth - side) / 2, y = (image.naturalHeight - side) / 2;
    (context as any).drawImage(image, x, y, side, side, 0, 0, size, size); URL.revokeObjectURL(url);
    const webp = canvas.toDataURL('image/webp', 0.86);
    resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png'));
  };
  image.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('That picture could not be read.'))); };
  image.src = url;
});

export function openAvatarPicker(ctx: any, agent: any) {
  const { api, esc, toast, refresh } = ctx;
  document.querySelector('.dialog-back.avatar-pick')?.remove();
  const back = document.createElement('div'); back.className = 'dialog-back avatar-pick';
  const current = String(agent.avatar || '');
  back.innerHTML = `<div class="dialog ap-dialog" role="dialog" aria-modal="true" aria-labelledby="ap-title">
    <div class="ap-head"><img class="ap-now" src="${esc(agentPicture(agent))}" alt=""><div><h2 id="ap-title">${t`${esc(agent.name)}'s avatar`}</h2><p class="muted">${t`Pick one, or use a picture of your own.`}</p></div>
      <button type="button" class="icon-btn ap-close" data-ap-close aria-label="${t`Close`}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <div class="ap-groups">${AVATAR_GROUPS.map(group => `<h3 class="ap-group">${esc(group.name)}</h3><div class="ap-grid" role="listbox" aria-label="${esc(group.name)}">${AVATARS.slice(group.from, group.to + 1).map((svg, offset) => [svg, group.from + offset] as [string, number]).map(([svg, index]) => `<button type="button" role="option" class="ap-item${current === `a:${index}` ? ' on' : ''}" aria-selected="${current === `a:${index}`}" data-ap-pick="a:${index}" aria-label="${t`Avatar ${index + 1}`}"><img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}" alt="" loading="lazy"></button>`).join('')}</div>`).join('')}</div>
    <div class="ap-foot"><label class="btn"><input type="file" accept="image/*" data-ap-upload hidden>${t`Upload a picture`}</label><span class="muted">${t`Shrunk to 128 × 128 pixels.`}</span><small class="ap-credit">${esc(AVATAR_CREDIT)}</small></div></div>`;
  document.body.append(back);
  const close = () => back.remove();
  const save = async (avatar: any) => {
    try { await api(`/specialists/${encodeURIComponent(agent.id)}`, { method: 'PUT', data: { avatar } }); close(); toast(t`${agent.name} has a new avatar.`); await refresh(); }
    catch (error) { toast((error as any).message, true); }
  };
  back.addEventListener('click', event => {
    if (event.target === back || (event.target as any).closest('[data-ap-close]')) return close();
    const pick = (event.target as any).closest('[data-ap-pick]'); if (pick) void save(pick.dataset.apPick);
  });
  back.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  (back.querySelector('[data-ap-upload]') as any).addEventListener('change', async (event: any) => {
    const file = (event.target as any).files?.[0]; if (!file) return;
    try { await save(await shrink(file)); } catch (error) { toast((error as any).message, true); }
  });
  (back.querySelector('.ap-item.on, .ap-item') as any)?.focus();
}

const coverOf = (file: any) => new Promise((resolve, reject) => {
  if (!/^image\//.test(file.type)) return reject(new Error(t('Pick a picture file (PNG, JPEG, WebP or GIF).')));
  const image = new Image(), url = URL.createObjectURL(file);
  image.onload = () => {
    const width = 900, height = 190, canvas = Object.assign(document.createElement('canvas'), { width, height }), context = canvas.getContext('2d');
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight), w = width / scale, h = height / scale;
    (context as any).drawImage(image, (image.naturalWidth - w) / 2, (image.naturalHeight - h) / 2, w, h, 0, 0, width, height); URL.revokeObjectURL(url);
    resolve(canvas.toDataURL('image/jpeg', 0.8));
  };
  image.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('That picture could not be read.'))); };
  image.src = url;
});
export async function saveCover(ctx: any, agent: any, file: any) {
  const { api, toast, refresh } = ctx;
  try { await api(`/specialists/${encodeURIComponent(agent.id)}`, { method: 'PUT', data: { cover: file ? await coverOf(file) : '' } }); await refresh(); }
  catch (error) { toast((error as any).message, true); }
}
