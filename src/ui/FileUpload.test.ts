import { describe, expect, it } from 'vitest';
import { cvProblem } from './FileUpload';

const MAX = 5_242_880;
const f = (name: string, size: number, type = '') => {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
};

describe('cvProblem', () => {
  it('accepts a PDF or DOCX up to the limit', () => {
    expect(cvProblem(f('a.pdf', MAX, 'application/pdf'), MAX)).toBeNull();
    expect(cvProblem(f('a.DOCX', 10), MAX)).toBeNull();
  });
  it('rejects one byte over the limit', () => {
    expect(cvProblem(f('a.pdf', MAX + 1), MAX)).toBe('size');
  });
  it('rejects other types and mismatched MIME', () => {
    expect(cvProblem(f('a.png', 10), MAX)).toBe('type');
    expect(cvProblem(f('a.pdf', 10, 'image/png'), MAX)).toBe('type');
  });
});
