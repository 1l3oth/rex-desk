import { useLayoutEffect, useRef, useState } from 'react';
import { answerNow } from '../../lib/answer';
import { t } from '../../lib/i18n';
import type { Interaction } from '../../lib/chat';

// An agent drafted a skill from its own finished tasks. Before saying yes the person sees the whole file, where it goes and what it
// changes. The buttons say "keep", since a kept skill stays until its file is deleted.
export function SkillDraft({ item, onDone }: { item: Interaction; onDone: () => void }) {
  const [sending, setSending] = useState(false), skill = item.request!.skill!;
  // A long skill is cut with a fade and a button that says so, never silently: the person must be able to tell there is more.
  const box = useRef<HTMLPreElement>(null), [open, setOpen] = useState(false), [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const node = box.current; if (!node || open) return;
    const look = () => setCut(node.scrollHeight > node.clientHeight + 1), watch = new ResizeObserver(look);
    look(); watch.observe(node); return () => watch.disconnect();
  }, [open, skill.text]);
  const answer = async (decision: 'accept' | 'decline') => { setSending(true); if (await answerNow(item, decision, decision === 'accept' ? { seen: skill.seen } : {})) onDone(); setSending(false); };
  return (
    <section data-feature="skill-draft" className="card ask qcard sk-ask" aria-label={t('Skill draft')} aria-busy={sending}>
      <div className="qhead"><span className="qdot" />{t('Needs your OK')}</div>
      <h3 className="sk-name">{t`Keep the skill "${skill.name}"?`}</h3>
      <p className="sk-from">{t`${skill.agent} wrote it from ${skill.tasks.length} finished tasks:`} {skill.tasks.join(' · ')}</p>
      <dl className="sk-facts">
        <dt>{t('What changes')}</dt><dd>{skill.project ? t`Agents on ${skill.project} can use it when a task fits. Skills a person wrote come first.` : t`${skill.agent} can use it when a task fits. Skills a person wrote come first.`}</dd>
        <dt>{t('Saved as')}</dt><dd><code>{skill.file}</code><br />{t('One new file. It stays until you delete it.')}</dd>
      </dl>
      <div className="sk-box">
        <pre ref={box} id={`sk-${item.id}`} className={`sk-text${open ? ' open' : cut ? ' cut' : ''}`} aria-label={t('Full text of the skill')}>{skill.text}</pre>
        {cut || open ? <button type="button" className="sk-more" aria-expanded={open} aria-controls={`sk-${item.id}`} onClick={() => setOpen(!open)}>{open ? t('Show less') : t('Show full text')}</button> : null}
      </div>
      <div className="row">
        <button type="button" className="send-btn wide" disabled={sending} onClick={() => void answer('accept')}>{t('Keep this skill')}</button>
        <button type="button" className="btn small" disabled={sending} onClick={() => void answer('decline')}>{t('Do not keep')}</button>
        <small className="qhint">{t('Turn drafts off in Settings > Agents.')}</small>
      </div>
    </section>
  );
}
