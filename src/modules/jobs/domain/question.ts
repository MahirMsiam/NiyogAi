import type { Rubric } from './config';

/** Carries the answer key (`correct`) or the scoring rubric: server only, never sent to a candidate. */
export type Question =
  | {
      id: string;
      kind: 'mcq';
      topic: string;
      textBn: string;
      textEn: string;
      optionsBn: string[];
      optionsEn: string[];
      correct: number;
    }
  | {
      id: string;
      kind: 'scenario' | 'voice';
      textBn: string;
      textEn: string;
      rubric: Rubric;
      position: number;
    };
