import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPrompt } from './prompts';

describe('prompt registry', () => {
  it('loads screening.fit v1 with purpose screening.fit', () => {
    const p = loadPrompt('screening.fit', 1);
    expect(p).toMatchObject({ id: 'screening.fit', version: 1, purpose: 'screening.fit' });
    expect(p.system).toContain('<cv>');
    expect(p.system).not.toContain('changelog:');
  });

  it('throws when front-matter id mismatches file name', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'prompts-'));
    writeFileSync(
      path.join(dir, 'written.score.v1.md'),
      '---\r\nid: screening.fit\r\nversion: 1\r\npurpose: screening.fit\r\n---\r\nbody\r\n',
    );
    expect(() => loadPrompt('written.score', 1, dir)).toThrow(/front-matter/);
  });
});
