import type { AccessLevel } from '@/shared/kernel';

export const MAX_BODY_CHARS = 20_000;
export const MAX_TITLE_CHARS = 200;
export const LANGS = ['bn', 'en'] as const;
export type KnowledgeLang = (typeof LANGS)[number];

/** A level outside 0-5 (or not an integer) is refused before it can reach SQL. */
export function parseLevel(n: unknown): AccessLevel | null {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 5 ? (n as AccessLevel) : null;
}
