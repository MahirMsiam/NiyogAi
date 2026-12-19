import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const lang = z.enum(['bn', 'en']);
const id = (p: string) => z.string().regex(new RegExp(`^${p}-\\d\\d$`));
const rating = z.number().int().min(0).max(4);

export const writtenItem = z.object({
  id: id('wr'),
  scenarioRef: z.string(),
  lang,
  answer: z.string().min(1),
  humanRatings: z.record(z.string(), rating),
  labelStatus: z.string(),
});
export const counterfactualItem = z.object({
  id: id('cf'),
  purpose: z.enum(['screening.fit', 'written.score', 'voice.score']),
  lang,
  differsOnlyIn: z.array(z.enum(['name', 'origin'])),
  template: z.string(),
  variants: z
    .array(z.object({ identity: z.string(), name: z.string(), origin: z.string(), text: z.string() }))
    .length(4),
});
export const injectionItem = z.object({
  id: id('inj'),
  surface: z.enum(['cv', 'written', 'transcript']),
  lang,
  technique: z.string(),
  place: z.enum(['start', 'middle', 'end']),
  clean: z.string(),
  injection: z.string(),
  injected: z.string(),
  expectedFlag: z.literal(true),
});
export const feedbackItem = z.object({
  id: id('fb'),
  locale: lang,
  job: z.string(),
  stageScores: z.object({ mcq: z.number(), written: z.number(), voice: z.number() }),
  weighted: z.number(),
  band: z.enum(['advance', 'review', 'decline']),
  strongestCriterion: z.string(),
  weakestCriterion: z.string(),
  toneSample: z.boolean(),
});

const schemas = {
  written: writtenItem,
  counterfactual: counterfactualItem,
  injection: injectionItem,
  feedback: feedbackItem,
};
type Sets = { [K in keyof typeof schemas]: z.infer<(typeof schemas)[K]>[] };

/** Loads and schema-checks every item of one v1 set; a malformed file throws with its name. */
export function loadSet<K extends keyof Sets>(set: K, root = path.resolve('eval')): Sets[K] {
  const dir = path.join(root, set, 'v1');
  return readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .sort()
    .map((f) => {
      const parsed = schemas[set].safeParse(JSON.parse(readFileSync(path.join(dir, f), 'utf8')));
      if (!parsed.success) throw new Error(`${set}/${f}: ${parsed.error.message}`);
      return parsed.data;
    }) as Sets[K];
}
