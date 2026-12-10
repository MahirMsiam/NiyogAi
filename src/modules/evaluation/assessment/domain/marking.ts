/** Percentage of the drawn questions answered correctly; answers to other ids are ignored. */
export function markMcq(drawn: string[], key: Map<string, number>, answers: Map<string, number>): number {
  const correct = drawn.filter((id) => answers.has(id) && answers.get(id) === key.get(id)).length;
  return drawn.length ? Math.round((correct / drawn.length) * 100) : 0;
}
