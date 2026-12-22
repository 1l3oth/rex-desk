import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { Picker, type PickItem } from './picker';
import '../styles/model-pick.css';

export type ModelChoice = { id: string; label: string; hint?: string; disabled?: boolean; follows?: string; pinned?: boolean };
// Claude's own model list names its default "Default (recommended)": an app word, so it shows translated; real model names do not.
export const modelLabel = (item: { id: string; label: string }) => !item.id || item.id === 'default' ? t('Default') : item.label;
const hintOf = (item: ModelChoice) => [item.follows ? t`Always the newest ${item.follows}` : item.pinned ? t('Stays on this version') : '', item.pinned ? '' : item.hint].filter(Boolean).join(' · ');
export const modelItems = (models: ModelChoice[]): PickItem[] => models.map(item => ({ value: item.id, label: modelLabel(item), hint: item.disabled ? item.hint : hintOf(item), disabled: item.disabled }));

type Props = { id: string; ai: string; aiLabel: string; value: string; models: ModelChoice[]; error?: string; lead?: PickItem[]; labelId?: string; live?: boolean; compact?: boolean; field?: boolean; name?: string; onChange?: (value: string) => void };
// The model list of one AI. Until that AI has listed its models the person can type one; the list takes its place by itself.
export function ModelPick(props: Props) {
  const { id, value, models, lead = [], compact, field, onChange = () => {} } = props;
  if (!models.length) return <TypeModel key={props.ai} {...props} />;
  const items = [...lead, ...modelItems(models)];
  return <Picker id={id} field={field} label={t('Model')} value={value} items={items} compact={compact} searchable={items.length > 8} onChange={onChange} />;
}

function TypeModel({ id, ai, aiLabel, value, error, labelId, live = false, name, onChange }: Props) {
  const [text, setText] = useState(value);
  const load = (again: boolean) => { void api('/models/refresh', { method: 'POST', data: { provider: ai, again } }).catch(() => {}); };
  useEffect(() => { load(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const done = () => { if (!live && text.trim() !== value) onChange?.(text.trim()); };
  return (
    <span className="model-type">
      <input id={name ? id : `${id}-text`} name={name} value={text} placeholder={t('Type a model name')} aria-labelledby={labelId} aria-label={labelId ? undefined : t('Model')} aria-describedby={`${id}-note`} autoComplete="off" spellCheck={false} maxLength={120}
        onChange={event => { setText(event.target.value); if (live) onChange?.(event.target.value.trim()); }} onBlur={done} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
      <small id={`${id}-note`} role="status">{error ? <>{t`${aiLabel} did not list its models yet.`} <button type="button" className="model-again" title={t(error)} onClick={() => load(true)}>{t('Try again')}</button></> : t`Loading the models ${aiLabel} offers…`}</small>
    </span>
  );
}
