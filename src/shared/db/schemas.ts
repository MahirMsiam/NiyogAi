import { pgSchema } from 'drizzle-orm/pg-core';

export const MODULE_SCHEMAS = [
  'identity',
  'jobs',
  'pipeline',
  'evaluation',
  'scheduling',
  'onboarding',
  'assistant',
  'notify',
  'trust',
  'storage',
  'ai',
  'platform',
] as const;

export const identity = pgSchema('identity');
export const jobs = pgSchema('jobs');
export const pipeline = pgSchema('pipeline');
export const evaluation = pgSchema('evaluation');
export const scheduling = pgSchema('scheduling');
export const onboarding = pgSchema('onboarding');
export const assistant = pgSchema('assistant');
export const notify = pgSchema('notify');
export const trust = pgSchema('trust');
export const storage = pgSchema('storage');
export const ai = pgSchema('ai');
export const platform = pgSchema('platform');
