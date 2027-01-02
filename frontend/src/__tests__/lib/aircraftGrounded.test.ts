import { describe, expect, it } from 'vitest';
import { isGrounded } from '@/lib/aircraftGrounded';

describe('isGrounded', () => {
  it('grounds low reports and slow fixed-wing aircraft, never on a missing speed', () => {
    expect(isGrounded(0, 0, false)).toBe(true);
    expect(isGrounded(90, 140, false)).toBe(false); // take-off run or low pass: moving
    expect(isGrounded(50, 108, true)).toBe(false); // low helicopter flying
    expect(isGrounded(0, null, false)).toBe(true);
    expect(isGrounded(5100, 0, false)).toBe(true); // stale height after landing
    expect(isGrounded(12800, 10.5, false)).toBe(true);
    expect(isGrounded(11000, 450, false)).toBe(false);
    expect(isGrounded(9000, null, false)).toBe(false);
    expect(isGrounded(1500, 0, true)).toBe(false); // hovering helicopter
    expect(isGrounded(50, 0, true)).toBe(true);
    expect(isGrounded(null, 20, false)).toBe(true);
    expect(isGrounded(null, null, false)).toBe(false);
  });
});
