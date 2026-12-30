import { t } from '../lib/i18n';
import { queryClient } from '../lib/query';
import { useWide } from './alive';
import { kindOf } from './blocks';
import { widgetOf } from './blocks/made';
import { pageOf } from './blocks/page';
import { Choice } from './choice';
import { answerPage } from './live-page';
import { allow } from './made-wire';
import { controls } from './made-words';
import { set } from './steps';
import type { Block } from './types';

// How a widget looks: what it shows, its look, its colour, and what the person let it do. On a computer it stands on the back of
// the widget, on a phone in the small window.
type Named = [value: string, label: string];
const SIZES = (): Named[] => [['s', t('Small')], ['m', t('Medium')], ['l', t('Large')]];
const LOOKS = (): Named[] => [['glass', t('Glass')], ['solid', t('Solid')], ['none', t('No frame')]];
const COLOURS = (): Named[] => [['grey', t('Grey')], ['blue', t('Blue')], ['green', t('Green')], ['amber', t('Amber')], ['coral', t('Coral')], ['violet', t('Violet')]];
type RowProps = { label: string; field: 'size' | 'view' | 'look' | 'colour'; list: Named[]; block: Block; agent: string };
function Row({ label, field, list, block, agent }: RowProps) {
  const pick = (value: string) => set(agent, block, { [field]: value });
  return (
    <div className="b-row"><span id={`b-row-${field}`}>{label}</span>
      {field !== 'colour' ? (
        <Choice whole className={`b-seg ${field}`} labelledBy={`b-row-${field}`} at={block[field]} pick={pick}
          list={list.map(([id, name]) => ({ id, label: name, mark: { 'data-pick': `${field}:${id}` } }))} />
      ) : <div className="b-seg colour" role="group" aria-labelledby={`b-row-${field}`}>
        {list.map(([value, name]) => (
          <button key={value} type="button" data-pick={`${field}:${value}`} aria-pressed={block[field] === value} onClick={() => pick(value)}>
            <i className={`c-${value}`} aria-hidden="true" />{name}
          </button>
        ))}
      </div>}
    </div>
  );
}

/** What the person let a widget control on this computer, and the way back. */
function Allowed({ block }: { block: Block }) {
  const { id = '', allowed = [] } = widgetOf(block) || {};
  if (!allowed.length) return null;
  const back = async () => { if (await allow(id, false)) await queryClient.refetchQueries({ queryKey: ['state'] }); };
  return (
    <div className="b-row b-may"><span>{t`It may control ${controls(allowed)}`}</span>
      <button type="button" className="b-open" data-take-back onClick={() => void back()}>{t('Take it back')}</button>
    </div>
  );
}
/** The same for a page of this computer. It asks again on its front, so it turns round (`asks`). */
function PageAllowed({ block, asks }: { block: Block; asks?: () => void }) {
  const page = pageOf(block);
  if (page?.answer !== 'yes') return null;
  return (
    <div className="b-row b-may"><span>{t`It may show ${page.address.replace(/^http:\/\/|\/$/g, '')}`}</span>
      <button type="button" className="b-open" data-take-back onClick={() => void answerPage(page, null).then(asks)}>{t('Take it back')}</button>
    </div>
  );
}
export const SizeRow = ({ agent, block }: { agent: string; block: Block }) => <Row label={t('Size')} field="size" list={SIZES()} agent={agent} block={block} />;
export function StyleRows({ agent, block, asks }: { agent: string; block: Block; asks?: () => void }) {
  const views = (kindOf(block.type)?.views || []).map((view): Named => [view.id, view.name()]), row = { block, agent }, wide = useWide();
  return (
    <>
      {views.length > 1 ? <Row label={wide ? t('Shows') : t('View')} field="view" list={views} {...row} /> : null}
      <Row label={t('Look')} field="look" list={LOOKS()} {...row} />
      <Row label={t('Colour')} field="colour" list={COLOURS()} {...row} />
      {block.type === 'made' ? <Allowed block={block} /> : null}
      {block.type === 'page' ? <PageAllowed block={block} asks={asks} /> : null}
    </>
  );
}
