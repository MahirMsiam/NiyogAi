import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
const rel = (f: string) => relative(SRC, f).split(sep).join('/');

describe('O1: only pipeline and onboarding know the offer events', () => {
  it('no other source file mentions them', () => {
    const offenders = walk(SRC)
      .map(rel)
      .filter(
        (f) =>
          /\.(ts|tsx)$/.test(f) &&
          !f.endsWith('.test.ts') &&
          !f.startsWith('modules/pipeline/') &&
          !f.startsWith('modules/onboarding/'),
      )
      .filter((f) =>
        /send_offer|accept_offer|decline_offer|withdraw_offer/.test(readFileSync(join(SRC, f), 'utf8')),
      );
    expect(offenders).toEqual([]);
  });
});

describe('every offer POST route replays by Idempotency-Key', () => {
  const routes = ['app/api/v1/offers', 'app/api/v1/staff/offers']
    .flatMap((d) => walk(join(SRC, d)))
    .filter((f) => f.endsWith(`${sep}route.ts`))
    .filter((f) =>
      /export\s+const\s+POST\b|export\s+(async\s+)?function\s+POST\b/.test(readFileSync(f, 'utf8')),
    );

  it('finds the POST routes', () => expect(routes.length).toBeGreaterThanOrEqual(4));
  it.each(routes.map((f) => [rel(f), f] as const))('%s', (_n, f) => {
    expect(readFileSync(f, 'utf8')).toContain('post: true');
  });
});
