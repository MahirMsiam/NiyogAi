import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PURPOSES, type Prompt, type Purpose } from './types';

const cache = new Map<string, Prompt>();

/** Reads prompts/<id>.v<version>.md: a `key: value` front-matter block, then the system prompt. */
export function loadPrompt(id: string, version: number, dir = path.resolve('prompts')): Prompt {
  const file = path.join(dir, `${id}.v${version}.md`);
  const cached = cache.get(file);
  if (cached) return cached;

  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(readFileSync(file, 'utf8'));
  const meta = Object.fromEntries(
    (match?.[1] ?? '').split(/\r?\n/).map((line) => {
      const [key, ...rest] = line.split(':');
      return [key!.trim(), rest.join(':').trim()];
    }),
  );
  const purpose = meta.purpose as Purpose;
  if (!match || meta.id !== id || meta.version !== String(version) || !PURPOSES.includes(purpose)) {
    throw new Error(`Prompt front-matter does not match the file name: ${file}`);
  }
  const prompt: Prompt = Object.freeze({ id, version, purpose, system: match[2]!.trim() });
  cache.set(file, prompt);
  return prompt;
}
