import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
const files = walk(SRC)
  .map((f) => relative(SRC, f).split(sep).join('/'))
  .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('.test.ts'));
const matching = (re: RegExp) => files.filter((f) => re.test(readFileSync(join(SRC, f), 'utf8')));
const inTrust = (f: string) => f.startsWith('modules/trust/');

describe('F4: group data stays in trust and away from AI', () => {
  it('trust never imports the AI gateway', () => {
    const importers = matching(/shared\/ai\b/);
    expect(importers.length).toBeGreaterThan(0); // the pattern still finds real imports
    expect(importers.filter(inTrust)).toEqual([]);
  });

  it('only trust names the two views with group data', () => {
    const readers = matching(
      /application_groups|unmapped_universities|applicationGroups|unmappedUniversities/,
    );
    expect(readers).toContain('modules/trust/infrastructure/schema.ts');
    expect(readers.filter((f) => !inTrust(f))).toEqual([]);
  });
});
