/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useReducer, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { askConfirm } from '../../../../public/confirm.js';
import { aiName } from '../../../../public/ai-names.js';
import { AiList, loadTourAi, localAiQuery, seedTourAi, type TourCtx } from '../../classic/tour-ai';
import { api, fire, toast, useSt } from './ctx';
import { Field, Panel, Pick, Svg, Tip } from './bits';
import { Skeleton } from './tab-projects';
import { ModelPick, modelItems, type ModelChoice } from '../../components/model-pick';

const ICON: Record<string, string> = {
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
};
const Icon = ({ name }: { name: string }) => <span className="st-folder-icon" aria-hidden="true"><Svg size={20} inner={ICON[name]} /></span>;
const size = (bytes: number) => !bytes ? '' : bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
const Code = ({ text }: { text: string }) => <code>{text}</code>;
const withCode = (template: string, url: string) => { const [before, after = ''] = template.split('\u0000'); return <>{before}<Code text={url} />{after}</>; };

function useLocalAi() {
  const client = useQueryClient();
  const query = useQuery({ ...localAiQuery, refetchInterval: q => ((q.state.data as any)?.pulls || []).some((item: any) => item.state === 'downloading') ? 2000 : false });
  const suggested = useQuery({ queryKey: ['local-ai-suggestions'], queryFn: () => api<{ items: { id: string; size: number; downloads: number }[] }>('/local-ai/suggestions'), enabled: Boolean((query.data as any)?.servers?.some((item: any) => item.id === 'ollama' && item.running)), staleTime: 3_600_000, retry: 1 });
  const [hf, setHf] = useState<any>({});
  const [adding, setAdding] = useState<any>(null);
  const nameRef = useRef<HTMLInputElement>(null), hfRef = useRef<HTMLInputElement>(null), addRef = useRef<HTMLDivElement>(null);
  const reload = () => client.refetchQueries({ queryKey: ['local-ai'] });
  const setData = (data: any) => client.setQueryData(['local-ai'], data);
  const data = query.data;
  if (!data) return <Skeleton rows={3} />;
  if (data.error) return <p className="error-text">{t(data.error)}</p>;
  const ollama = data.servers.find((item: any) => item.id === 'ollama'), others = data.servers.filter((item: any) => item.id !== 'ollama');
  const pulls = (data.pulls || []).filter((item: any) => item.state !== 'done'), working = pulls.some((item: any) => item.state === 'downloading');
  const setup = async () => { try { await api('/local-ai/setup', { method: 'POST', data: {} }); toast(t('Setting up Local AI. This can take a few minutes.')); } catch (error) { toast((error as Error).message); } await reload(); };
  const pull = async (model: string) => { if (!model) { toast(t('Write a model name first.')); return; } try { await api('/local-ai/pull', { method: 'POST', data: { model } }); toast(t`Downloading ${model}.`); } catch (error) { toast((error as Error).message); } await reload(); };
  const remove = async (model: string) => { if (!await askConfirm(t`Remove ${model} from this computer? Agents set to it go back to their usual model.`)) return; try { setData(await api(`/local-ai/models?model=${encodeURIComponent(model)}`, { method: 'DELETE' })); } catch (error) { toast((error as Error).message); } };
  const search = async () => { const q = hfRef.current?.value.trim() || ''; setHf({ query: q, busy: true }); try { setHf({ query: q, items: (await api<any>(`/local-ai/huggingface?q=${encodeURIComponent(q)}`)).items }); } catch (error) { setHf({ query: q, error: t`Could not search Hugging Face: ${(error as Error).message}` }); } };
  const addSave = async () => {
    const read = (key: string) => addRef.current?.querySelector<HTMLInputElement>(`[data-la-add="${key}"]`)?.value.trim() || '';
    const input = { name: read('name') || t('Local server'), url: read('url'), apiKey: read('apiKey'), kind: 'openai' };
    try { setData(await api('/local-ai/servers', { method: 'POST', data: input })); setAdding(null); toast(t('Added.')); } catch (error) { setAdding({ ...input, apiKey: '', error: (error as Error).message }); }
  };
  const drop = async (id: string) => { if (!await askConfirm(t('Remove this server from Rex Desk? The app itself and its models stay on your computer.'))) return; try { setData(await api(`/local-ai/servers?id=${encodeURIComponent(id)}`, { method: 'DELETE' })); } catch (error) { toast((error as Error).message); } };
  const modelRow = (server: any, model: any) => <li className="la-model" key={model.name}><div><b>{model.name}</b><small>{[model.params, size(model.size)].filter(Boolean).join(' · ')}{model.tools ? null : <> · <span className="error-text">{t('Cannot use tools, so agents cannot work with it')}</span></>}</small></div>
    {server.kind === 'ollama' ? <button type="button" className="btn" onClick={() => void remove(model.name)}>{t('Remove')}</button> : null}</li>;
  const pullRow = (job: any) => { const percent = job.total ? Math.floor((job.completed / job.total) * 100) : 0; return <li className="la-pull" key={job.id || job.model}><div><b>{job.model || t('Local AI')}</b><small>{job.state === 'failed' ? <span className="error-text">{t(job.error)}</span> : `${job.status}${job.total ? ` · ${percent}% of ${size(job.total)}` : ''}`}</small></div>{job.state === 'downloading' && job.total ? <progress max="100" value={percent}></progress> : null}</li>; };
  return <>
    <p className="muted">{t('Agents can use an AI model that runs on this computer instead of an online AI. It is free and private, but on most computers it is much slower and makes more mistakes than an online AI like Claude, ChatGPT or Gemini. To use one, pick it in an agent\'s model list, where it shows as "on this computer".')}</p>
    <div className="st-folder la-card"><Icon name="chip" /><div className="st-folder-text"><b>{t('Ollama')}</b>
      <small>{ollama.running ? withCode(t`Running at ${'\u0000'}`, ollama.url) : t('Not on this computer, or not open. Press Set up for me: Rex Desk installs it, starts it and downloads a first model.')}</small>
      {ollama.running ? (ollama.models.length ? <ul className="la-models">{ollama.models.map((model: any) => modelRow(ollama, model))}</ul> : <small>{t('No models yet. Download one below.')}</small>) : null}
    </div><div className="la-actions">{ollama.running ? null : <button type="button" className="btn primary" onClick={() => void setup()}>{t('Set up for me')}</button>}<button type="button" className="btn" onClick={() => { setData(undefined); void reload(); }}>{t('Check again')}</button></div></div>
    {pulls.length ? <><h3>{working ? t('Working on it') : t('Did not finish')}</h3><ul className="la-models">{pulls.map(pullRow)}</ul></> : null}
    {ollama.running ? <>
      <h3 id="la-download">{t('Download a model')}</h3>
      <p className="muted">{t('Models are big files. Ollama keeps them in its own folder, usually on drive C.')}</p>
      {suggested.data?.items.length ? <div className="la-suggest">{suggested.data.items.map(item => <button type="button" className="la-pick" key={item.id} onClick={() => void pull(item.id)}><b>{item.id}</b><small>{t`${size(item.size)} · ${item.downloads.toLocaleString()} downloads`}</small></button>)}</div>
        : <p className="muted" role="status">{suggested.isPending ? t('Looking for models that fit this computer…') : t('Could not get suggestions from Ollama. Type a model name below.')}</p>}
      <div className="la-row"><input ref={nameRef} data-la-name data-own-save placeholder={t('A model name from ollama.com')} spellCheck={false} aria-labelledby="la-download" /><button type="button" className="btn" onClick={() => void pull(nameRef.current?.value.trim() || '')}>{t('Download')}</button></div>
      <h3 id="la-hf">{t('From Hugging Face')}</h3>
      <p className="muted">{t('Search the models people share on Hugging Face. Only ones Ollama can run (GGUF files) are shown.')}</p>
      <div className="la-row"><input ref={hfRef} data-la-hf data-own-save defaultValue={hf.query || ''} placeholder={t('Search by name or maker')} spellCheck={false} aria-labelledby="la-hf" /><button type="button" className="btn" onClick={() => void search()}>{hf.busy ? t('Searching…') : t('Search')}</button></div>
      {hf.error ? <p className="error-text">{t(hf.error)}</p> : null}
      {hf.items ? (hf.items.length ? <ul className="la-models">{hf.items.map((item: any) => <li className="la-model" key={item.pull}><div><b>{item.repo}</b><small>{t`${item.downloads.toLocaleString()} downloads`}</small></div><button type="button" className="btn" onClick={() => void pull(item.pull)}>{t('Download')}</button></li>)}</ul> : <p className="muted">{t('Nothing found.')}</p>) : null}
    </> : null}
    <h3>{t('Other local servers')}</h3>
    <p className="muted">{t('LM Studio, llama.cpp, vLLM, Colibri or any app that runs a model and offers an OpenAI-style server.')}</p>
    {others.map((server: any) => <div className="st-folder la-card" key={server.id}><Icon name="server" /><div className="st-folder-text"><b>{server.name}</b>
      <small>{server.running ? withCode(t`Running at ${'\u0000'}`, server.url) : withCode(t`Not answering at ${'\u0000'}. Start its server, then press Check again.`, server.url)}</small>
      {server.running && server.models.length ? <ul className="la-models">{server.models.map((model: any) => modelRow(server, model))}</ul> : null}
    </div><div className="la-actions"><button type="button" className="btn" onClick={() => void drop(server.id)}>{t('Remove')}</button></div></div>)}
    {adding ? <div className="la-add" ref={addRef} data-own-save>
      <label className="st-field"><span>{t('Name')}</span><input data-la-add="name" placeholder={t('LM Studio')} defaultValue={adding.name || ''} /></label>
      <label className="st-field"><span>{t('Address')}</span><input data-la-add="url" placeholder="http://127.0.0.1:1234/v1" spellCheck={false} defaultValue={adding.url || ''} /><small>{t('The address of its OpenAI-style server, ending in /v1. LM Studio: http://127.0.0.1:1234/v1. llama.cpp: http://127.0.0.1:8080/v1.')}</small></label>
      <label className="st-field"><span>{t('Key (only if it asks for one)')}</span><input data-la-add="apiKey" type="password" autoComplete="off" /></label>
      {adding.error ? <p className="error-text">{t(adding.error)}</p> : null}
      <div className="la-row"><button type="button" className="btn primary" onClick={() => void addSave()}>{t('Add server')}</button><button type="button" className="btn" onClick={() => setAdding(null)}>{t('Cancel')}</button></div></div>
      : <button type="button" className="btn" onClick={() => setAdding({})}>{t('Add a local server')}</button>}
  </>;
}

function useAiList() {
  const s = useRef<any>({}).current;
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; if (seedTourAi(s)) draw(); void loadTourAi(s).then(() => alive.current && draw()); return () => { alive.current = false; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const c: TourCtx = {
    s, draw, alive: () => alive.current, say: toast,
    run: work => { void work().catch((error: Error) => toast(error.message, true)).finally(() => alive.current && draw()); },
    finish: async () => {}, openSettings: () => document.querySelector('[data-st-part-localai]')?.scrollIntoView({ block: 'start' }),
  };
  return <AiList c={c} versions />;
}

export default function Ai() {
  const { snap, config, close } = useSt();
  const provider = config().provider || 'claude';
  const models: ModelChoice[] = snap.choices?.models || [];
  const list = useAiList(), local = useLocalAi();
  return (
    <Panel>
      <h2>{t('AI')}</h2>
      <h3 className="st-part" data-st-part-accounts>{t('AI accounts')}</h3>
      <Field label={t('Default model')} help={t('An agent can have its own model on its card.')}>{models.length ? <Pick id="st-model" name="model" label={t('Default model')} value={config().models?.[provider] || ''} items={[{ value: '', label: t`${aiName(provider)} default` }, ...modelItems(models)]} />
        : <ModelPick id="st-model" name="model" ai={provider} aiLabel={aiName(provider)} value={config().models?.[provider] || ''} models={models} error={snap.choices?.providers?.[provider]?.modelsError} />}</Field>
      <p className="muted">{t('The AI your agents think with. Press Set up or Sign in on one: Rex Desk installs what is missing, then opens the sign-in in your browser. Press Use this on one to make it the AI new agents use.')}</p>
      {list}
      <h3>{t('More accounts')}</h3><p className="muted">{t('Add a second account of the same AI, switch between them, and see how much of each plan is used.')}</p>
      <Tip id="accounts" text={t('One account is enough to start. Add a second only if you often hit the usage limit.')} />
      <button type="button" className="btn" onClick={() => { close(); fire('accounts'); }}>{t('Manage accounts')}</button>
      <h3 className="st-part" data-st-part-localai>{t('Local AI')}</h3>
      {local}
    </Panel>
  );
}
