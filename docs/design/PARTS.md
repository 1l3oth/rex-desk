# The parts

All from one import: `import { Block, Row, t } from '../../design';`. Each one looks right in Lively, in Calm, in every theme and on a phone. Do not give them styles of your own.
See them live: `node scripts/design/build.mjs`, then open `.look/living.html`.

## Page
**When:** a whole screen beside the list at the left. **Not:** for something small; that is a Block or a popup.
```tsx
<Page title={t('Tasks')} action={<Button kind="main" icon={ICONS.plus} onClick={add}>{t('Add a task')}</Button>}>...</Page>
```
Put `Block`s in it. It is as wide as the window.

## Block
**When:** things that belong together, on a page or on the right side. **Not:** a block in a block.
```tsx
<Block title={t('Files')} onOpen={open} end="3">...</Block>
```
`half`: two stand side by side. `busy`: something in it works now. **Calm:** flat, no light on the edge.
On something that is no `Page` and not the right side, put `<Blocks>` around them.

## Rows, Row, Face
**When:** a list of agents, tasks, files. **Not:** for more than about ten on the right side: show three and `onOpen`.
```tsx
<Rows>{items.map(item => <Row key={item.id} lead={<Face agent={item.agent} />} title={item.name} sub={item.what} end="12:40" onClick={() => open(item.id)} />)}</Rows>
```
`lead`: a `Face` for an agent, one of `ICONS` for a thing, or nothing. Long names are cut by themselves. `waits` on a Face: it asks the person something.

## AgentDesk
**When:** one agent close up, with what it does now. **Not:** in a list.
```tsx
<AgentDesk agent={agent} beside={mates} title={task.title} end="12:40"><Working words={doing} /><Steps at={3} of={5} /></AgentDesk>
```
**Calm and phone:** no desk, only title, words and steps. The only child of its Block.

## Working, Typing, Steps
**When:** something runs at this moment. **Not:** for what is done, and not for loading a list.
```tsx
<Working words="Reading every note once" />   <Typing />   <Steps at={3} of={5} />
```
**Calm:** they keep moving, more quietly.

## WorkLine, WorkDone, Scene
**When:** an agent works, in a chat. One light line: a moving picture for the kind of work, the words, the finished steps small at the right, the time. **Not:** on the right side, where `Working` or `Scene` stands, and never with a face, a box or glass.
```tsx
<WorkLine kind="read" words="Reads clock.ts" steps={finished} since={began} more={step => <Output of={step} />} />
<WorkDone steps={steps} seconds={81} more={step => <Output of={step} />} />
```
`kind`: think read web write run talk look; `src/work-kind.js` says which tool is which. `rests`: it waits, nothing moves. In a chat put `WorkDone` in the place of `WorkLine` in the same moment: the small pictures glide home by themselves.
`Scene kind="read"`: the same work as a small glass screen, for the right side only. **Calm:** slower pictures, things fade, no light over the words. **Phone:** the small pictures stay away while it works.

## BigNumber
**When:** the one number a Block is about. **Not:** two of them in one Block.
```tsx
<BigNumber value={tokens.toLocaleString()} words={t('tokens')} />
```
**Calm:** the new number is simply there, no rolling digits.

## Button, Buttons, CloseButton
```tsx
<Buttons><Button kind="quiet" onClick={later}>{t('Not now')}</Button><Button kind="main" onClick={save}>{t('Save')}</Button></Buttons>
```
`main`: one on a page or in a popup, never two. Nothing: every other button. `quiet`: the way out. `danger`: takes something away. `off`: cannot be pressed now.
Always with a word. `Buttons start`: at the left, in a list or an empty place.

## Choice, SwitchLine, TimeLine, TimeField, TextField, SearchField, DayField
**Choice:** one of two to five short words. More than five: `Menu`. **SwitchLine:** on or off, counts at once.
```tsx
<Choice whole label={t('Size')} value={size} onChange={setSize} items={[['small', t('Small')], ['large', t('Large')]]} />
<SwitchLine label={t('Sound')} on={on} onChange={setOn} />
<TimeLine label={t('Starts at')} value="22:00" onChange={setFrom} off={!on} />
<TimeField label={t('Time')} value="09:00" onChange={setTime} />
<TextField label={t('Name')} value={name} onChange={setName} wrong={name ? '' : t('Write a name first')} />
```

## PopupButton, Menu
**PopupButton:** a few settings or a short list at a button. **Menu:** things to do, one press each. **Not:** for a whole form with many fields; that is a page.
```tsx
<PopupButton word={t('Sound')} icon={ICONS.gear}>{close => <SwitchLine label={t('On')} on={on} onChange={setOn} />}</PopupButton>
<Menu word={t('More')} icon={ICONS.dots} rows={[{ kind: 'run', label: t('Rename'), run: rename }, { kind: 'line' }, { kind: 'run', label: t('Delete'), danger: true, run: remove }]} />
```
The word is the title of the popup too: do not repeat it inside. On a phone both are a sheet from the bottom.

## ask
**When:** something is lost for good. **Not:** for what can be undone: do it and offer the way back.
```tsx
if (await ask({ title: t`Delete the group ${name}?`, why: t('Its agents stay. They go back to the agent list.'), yes: t('Delete'), danger: true })) remove();
```

## Empty, Loading, Problem
Every list has all three. **Empty:** says what will stand here and the one thing to do; `whole` when nothing else is on the page. **Loading:** the shape of the rows that come, `plain` when they have no face. **Problem:** what went wrong in plain words, with a way on.
```tsx
{failed ? <Problem title={t('Could not load this.')} onRetry={again} /> : null}
{!failed && !items ? <Loading /> : null}
{items && !items.length ? <Empty title={t('No tasks yet')} action={add}>{t('What an agent should do next stands here.')}</Empty> : null}
```

## ICONS, t, useCalm
`ICONS`: plus find filter dots back next more tick cross down up again gear copy folder warn out link. `t('Words')` or ``t`Open ${name}` ``: every text a person reads. `useCalm()`: only when you draw something of your own that is not in this list.
