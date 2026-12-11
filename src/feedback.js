// What the person wrote and attached in Needs you, next to (or instead of) the options an agent offered (L660).
// The answer carries it in content.feedback (text) and content.files (uploaded file paths); every runner passes it on in words.
export function feedbackText(answer = {}) {
  const content = answer.content || {}, words = String(content.feedback || '').trim();
  const files = (Array.isArray(content.files) ? content.files : []).map(String).filter(Boolean).slice(0, 20);
  return [words, files.length ? `Attached (open with your file tools): ${files.join(', ')}` : ''].filter(Boolean).join('\n');
}
// A refusal with feedback is not a bare no: it says what the person wants instead.
export const declineNote = (answer, plain = 'The person said no to this.') => {
  const feedback = feedbackText(answer);
  return feedback ? `The person did not want it this way. What they want instead:\n${feedback}` : plain;
};
