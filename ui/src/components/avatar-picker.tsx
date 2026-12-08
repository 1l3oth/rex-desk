import { useEffect, useRef } from 'react';
import { t } from '../lib/i18n';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { useUi } from '../lib/ui-store';
import type { Agent } from '../lib/types';
import { AVATARS, AVATAR_GROUPS, AVATAR_CREDIT } from '../../../public/avatars.js';
import { agentPicture } from '../classic/av';
import { showOverlay } from './overlay';

// An agent's picture: one of the made avatars, or a picture of your own shrunk to 128 x 128; and the wide cover on its profile.
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const refresh = () => queryClient.refetchQueries({ queryKey: ['state'] });
const put = (agent: Pick<Agent, 'id'>, data: Record<string, string>) => api(`/specialists/${encodeURIComponent(agent.id)}`, { method: 'PUT', data });

function drawn(file: File, width: number, height: number, fit: 'square' | 'cover', type: string, quality: number) {
  return new Promise<string>((resolve, reject) => {
    if (!/^image\//.test(file.type)) { reject(new Error(t('Pick a picture file (PNG, JPEG, WebP or GIF).'))); return; }
    const image = new Image(), url = URL.createObjectURL(file);
    image.onload = () => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height }), context = canvas.getContext('2d');
      if (fit === 'square') { const side = Math.min(image.naturalWidth, image.naturalHeight); context?.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, width, height); }
      else { const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight), w = width / scale, h = height / scale; context?.drawImage(image, (image.naturalWidth - w) / 2, (image.naturalHeight - h) / 2, w, h, 0, 0, width, height); }
      URL.revokeObjectURL(url);
      const data = canvas.toDataURL(type, quality);
      resolve(type === 'image/webp' && !data.startsWith('data:image/webp') ? canvas.toDataURL('image/png') : data);
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('That picture could not be read.'))); };
    image.src = url;
  });
}

function AvatarPicker({ agent, close }: { agent: Agent; close: () => void }) {
  const current = String(agent.avatar || ''), box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLElement>('.ap-item.on, .ap-item')?.focus(); }, []);
  const save = async (avatar: string) => {
    try { await put(agent, { avatar }); close(); say(t`${agent.name} has a new avatar.`); await refresh(); }
    catch (error) { say((error as Error).message, true); }
  };
  return (
    <div className="dialog-back avatar-pick" onClick={event => { if (event.target === event.currentTarget) close(); }} onKeyDown={event => { if (event.key === 'Escape') close(); }}>
      <div ref={box} className="dialog ap-dialog" role="dialog" aria-modal="true" aria-labelledby="ap-title">
        <div className="ap-head"><img className="ap-now" src={agentPicture(agent)} alt="" /><div><h2 id="ap-title">{t`${agent.name}'s avatar`}</h2><p className="muted">{t`Pick one, or use a picture of your own.`}</p></div>
          <button type="button" className="icon-btn ap-close" onClick={close} aria-label={t`Close`}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button></div>
        <div className="ap-groups">{AVATAR_GROUPS.map(group => <div key={group.name} style={{ display: 'contents' }}>
          <h3 className="ap-group">{group.name}</h3>
          <div className="ap-grid" role="listbox" aria-label={group.name}>{AVATARS.slice(group.from, group.to + 1).map((svg, offset) => { const index = group.from + offset, on = current === `a:${index}`; return (
            <button key={index} type="button" role="option" className={`ap-item${on ? ' on' : ''}`} aria-selected={on} onClick={() => void save(`a:${index}`)} aria-label={t`Avatar ${index + 1}`}><img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt="" loading="lazy" /></button>
          ); })}</div>
        </div>)}</div>
        <div className="ap-foot"><label className="btn"><input type="file" accept="image/*" hidden onChange={event => { const file = event.target.files?.[0]; if (file) void drawn(file, 128, 128, 'square', 'image/webp', 0.86).then(save, (error: Error) => say(error.message, true)); }} />{t`Upload a picture`}</label><span className="muted">{t`Shrunk to 128 × 128 pixels.`}</span><small className="ap-credit">{AVATAR_CREDIT}</small></div>
      </div>
    </div>
  );
}
export const openAvatarPicker = (agent: Agent) => showOverlay(close => <AvatarPicker agent={agent} close={close} />);

export async function saveCover(agent: Pick<Agent, 'id'>, file: File | null) {
  try { await put(agent, { cover: file ? await drawn(file, 900, 190, 'cover', 'image/jpeg', 0.8) : '' }); await refresh(); }
  catch (error) { say((error as Error).message, true); }
}
