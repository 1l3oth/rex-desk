// TypeSafe AI answers typed questions about a text or an issue: a score on a scale, one choice from a set, or a yes/no
// probability. It is reached through OpenRouter's System One endpoint with the person's OpenRouter key; no generated text is
// parsed. The bug bot sorts reports with it and a run's repository and base branch are picked with it (src/placement.js).
export const typesafeEndpoint = 'https://openrouter.ai/api/v1/systemone';
export const defaultTypesafeModel = '~typesafe/jev-latest';
export const severityLabels = ['Cosmetic', 'Minor', 'Moderate', 'Major', 'Critical'];
export const severityQuestion = { type: 'score', instructions: 'How severe is the problem in this issue for the product’s users?', criteria: [
    'Cosmetic: wording, spacing, or a visual detail; users are not blocked',
    'Minor: a small feature misbehaves for some users and a workaround exists',
    'Moderate: a feature is wrong or missing for many users',
    'Major: an important feature is broken or blocks users’ work',
    'Critical: data loss, a security or privacy exposure, payments, or the app is unusable'] };

const clip = (value, size) => { const text = String(value ?? ''); return text.length > size ? `${text.slice(0, size)}…` : text; };
// The issue as the model sees it: tracker facts and the latest discussion, without images or internal IDs.
export function issueState(task, today = new Date()) {
  return { today: today.toISOString().slice(0, 10), title: task.title, product: task.source, project: task.projectName, status: task.statusName || task.status,
    category: task.category || undefined, reporter: task.reporter, created: task.createdAt, updated: task.updatedAt, due: task.dueDate || undefined,
    fields: Object.fromEntries((task.fields || []).map(field => [field.name, field.value])), description: clip(task.description, 6000),
    comments: (task.comments || []).filter(comment => !comment.system).slice(-8).map(comment => ({ author: comment.author, at: comment.at, text: clip(comment.text, 800) })),
    trackerUpdates: (task.comments || []).filter(comment => comment.system).slice(-5).map(comment => clip(comment.text, 200)) };
}
export async function askTypesafe({ apiKey, model = defaultTypesafeModel, state, questions, fetcher = fetch }) {
  const response = await fetcher(typesafeEndpoint, { method: 'POST', signal: AbortSignal.timeout(60000),
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'Rex Desk' }, body: JSON.stringify({ model, state, questions }) });
  const text = await response.text();
  let data = null; try { data = JSON.parse(text); } catch {}
  if (!response.ok) throw new Error(`TypeSafe request failed (${response.status}): ${clip(data?.error?.message || text, 300)}`);
  if (!data?.answers) throw new Error('TypeSafe returned no answers.');
  return data;
}

