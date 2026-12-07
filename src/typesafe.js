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

