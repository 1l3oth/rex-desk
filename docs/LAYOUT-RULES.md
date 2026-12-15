# Rule: Contextual Layout Before Page Creation (from Rex, 2026-12-15)

## Trigger
Apply whenever creating or modifying a page, screen, route, panel, modal, or major section.

## Required pre-check
Before writing layout code, inspect:
1. The app shell and navigation structure.
2. The nearest sibling page performing a similar job.
3. The existing page header, content grid, spacing scale, and container widths.
4. The components immediately adjacent to the new surface.

Do not design in isolation. The new surface must extend the existing layout grammar.

## Layout selection
Choose the layout from the content and task, not from a default template.

- Data-dense, comparative, or multi-panel work: use the existing full-width, grid, or split-pane structure.
- List plus detail: preserve the master-detail relationship and selection state.
- Settings or configuration: use stable section navigation with a content region.
- Long-form reading or a single focused form: a constrained measure is allowed.
- Marketing or editorial content: use intentional composition, not a stack of centered sections.

## Centered-column restriction
Do not wrap a new page in a centered max-width container with auto side margins by default.

A centered column is permitted only when:
- The content is primarily prose and needs a readable line length.
- The page has one focused input or confirmation task.
- A constrained measure improves comprehension or focus.

When using one, state what it constrains and why the surrounding space should remain empty.

## Consistency constraints
- Reuse the nearest existing container width, page padding, header pattern, and card style.
- Do not introduce a new spacing scale, radius, shadow, or grid without justification.
- Align new components to the existing baseline grid and content edges.
- Preserve navigation placement and page-level hierarchy.
- If the existing pattern does not fit, report the conflict before inventing a new pattern.

## Prohibited defaults
- Centered hero followed by equal-width feature cards.
- Every section centered horizontally.
- A floating centered card used for dashboards, settings, or detail views.
- A new layout grammar that appears only on this page.
- Full-width stacked sections with no relationship to the surrounding interface.

## Acceptance check
Before finishing, answer:
1. Which existing page did you use as the layout reference?
2. What determines this page's width?
3. Which existing components and tokens did you reuse?
4. If you used a centered column, what content constraint justifies it?
5. Does this page look like it belongs beside its neighbors?

If the answer to question 2 is only "a max-width container," revise the layout.

## Failure condition
Treat the task as incomplete if the new surface introduces an unrelated layout pattern, duplicates existing components, or cannot be explained by the content and surrounding interface.
