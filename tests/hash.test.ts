import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { sha256 } from '../src/hash';

// Cross-checked against Node's crypto as the reference implementation.
const ref = (s: string) => createHash('sha256').update(s).digest('hex');

describe('sha256 (sync, no secure context)', () => {
  it('matches the reference for the standard vector', () => {
    expect(sha256('hello world')).toBe(
      'b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9',
    );
  });

  it('matches the reference across sizes around block boundaries', () => {
    for (const len of [0, 1, 55, 56, 63, 64, 65, 127, 128, 129, 1000]) {
      const s = 'x'.repeat(len);
      expect(sha256(s), `len=${len}`).toBe(ref(s));
    }
  });

  it('handles multi-byte UTF-8', () => {
    expect(sha256('héllo wörld ✓ 你好')).toBe(ref('héllo wörld ✓ 你好'));
  });
});
