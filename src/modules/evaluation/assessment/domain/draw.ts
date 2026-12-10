import { createHash } from 'node:crypto';
import { DomainError } from '@/shared/kernel';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** The same seed always draws the same ids in the same order, spread evenly across topics. */
export function drawQuestions(bank: { id: string; topic: string }[], count: number, seed: string): string[] {
  if (bank.length < count)
    throw new DomainError('validation_failed', `question bank has ${bank.length}, needs ${count}`);

  const shuffled = bank
    .map((q) => ({ ...q, rank: sha256(seed + q.id) }))
    .sort((a, b) => (a.rank < b.rank ? -1 : 1));
  const topics = [...Map.groupBy(shuffled, (q) => q.topic).values()];

  const drawn: string[] = [];
  for (let round = 0; drawn.length < count; round++) {
    for (const questions of topics) {
      const q = questions[round];
      if (q && drawn.length < count) drawn.push(q.id);
    }
  }
  return drawn;
}
