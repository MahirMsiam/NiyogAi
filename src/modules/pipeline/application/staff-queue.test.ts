import { describe, expect, it } from 'vitest';
import { isUuid } from './staff-queue';

describe('isUuid', () => {
  it('accepts a v4 UUID', () => expect(isUuid('00000000-0000-4000-8000-0000000000a1')).toBe(true));
  it('rejects a wrong version nibble that a loose hex regex would accept', () =>
    expect(isUuid('12345678-1234-1234-1234-123456789abc')).toBe(false));
  it('rejects non-UUID text', () => expect(isUuid('nope')).toBe(false));
});
