import { useState } from 'react';
import { answerNow } from '../../lib/answer';
import { t } from '../../lib/i18n';
import type { Interaction } from '../../lib/chat';

// An agent drafted a skill from its own finished tasks. Before saying yes the person sees the whole file, where it goes and what it
// changes. The buttons say "keep", since a kept skill stays until its file is deleted.
export function SkillDraft({ item, runTitle, onDone }: { item: Interaction; runTitle: string; onDone: () => void }) {
  const [sending, setSending] = useState(false), skill = item.request!.skill!;
  const answer = async (decision: 'accept' | 'decline') => { setSending(true); if (await answerNow(item, decision, decision === 'accept' ? { seen: skill.seen } : {})) onDone(); setSending(false); };
  return (
    <section data-feature="skill-draft" className="card ask qcard sk-ask" aria-label={t('Skill draft')} aria-busy={sending}>
      <div className="qhead"><span className="qdot" />{t('Needs your OK')} · {runTitle}</div>
      <h3 className="sk-name">{t`Keep the skill "${skill.name}"?`}</h3>
      <p className="sk-from">{t`${skill.agent} wrote it from ${skill.tasks.length} finished tasks:`} {skill.tasks.join(' · ')}</p>
      <dl className="sk-facts">
        <dt>{t('What changes')}</dt><dd>{skill.project ? t`Agents on ${skill.project} can use it when a task fits. Skills a person wrote come first.` : t`${skill.agent} can use it when a task fits. Skills a person wrote come first.`}</dd>
        <dt>{t('Saved as')}</dt><dd><code>{skill.file}</code><br />{t('One new file. It stays until you delete it.')}</dd>
      </dl>
      <pre className="sk-text" tabIndex={0} aria-label={t('Full text of the skill')}>{skill.text}</pre>
      <div className="row">
        <button type="button" className="send-btn wide" disabled={sending} onClick={() => void answer('accept')}>{t('Keep this skill')}</button>
        <button type="button" className="btn small" disabled={sending} onClick={() => void answer('decline')}>{t('Do not keep')}</button>
        <small className="qhint">{t('Turn drafts off in Settings > Agents.')}</small>
      </div>
    </section>
  );
}
