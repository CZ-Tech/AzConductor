import { describe, expect, it } from 'vitest';
import { applyDeadzone, clampAxis, normalizePadSample } from '../../src/core/pad';

describe('gamepad sample normalization', () => {
  it('clamps axes to [-1, 1]', () => {
    expect(clampAxis(2)).toBe(1);
    expect(clampAxis(-3)).toBe(-1);
    expect(clampAxis(0.4)).toBe(0.4);
    expect(clampAxis(Number.NaN)).toBe(0);
    expect(clampAxis(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('zeroes idle drift inside the dead zone', () => {
    expect(applyDeadzone(0.03)).toBe(0);
    expect(applyDeadzone(-0.029)).toBe(0);
    expect(applyDeadzone(0.031)).toBeCloseTo(0.031, 9);
  });

  it('normalizes a raw browser sample', () => {
    expect(normalizePadSample({ seq: 7, lx: 0.5, ly: -1.5, rx: 0.01, ry: 0.8 })).toEqual({
      seq: 7,
      lx: 0.5,
      ly: -1,
      rx: 0,
      ry: 0.8,
    });
  });

  it('sanitizes a missing or negative sequence number', () => {
    expect(normalizePadSample({ seq: -1, lx: 0, ly: 0, rx: 0, ry: 0 }).seq).toBe(0);
    expect(normalizePadSample({ seq: 1.5, lx: 0, ly: 0, rx: 0, ry: 0 }).seq).toBe(0);
  });
});
