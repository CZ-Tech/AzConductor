import { describe, expect, it } from 'vitest';
import { boardHeight, clamp, colWidth, nextFreeRect, overlaps, panelStyle } from '../src/ui/dashboardLayout';

describe('dashboard geometry', () => {
  it('spreads columns and gaps across the board width', () => {
    expect(colWidth(1100)).toBeCloseTo(82.5, 6);
    expect(colWidth(0)).toBe(0);
  });

  it('positions a panel in grid units', () => {
    const style = panelStyle({ x: 5, y: 2, w: 7, h: 9 }, 1100);
    expect(style.left).toBe('462.5px');
    expect(style.top).toBe('92px');
    expect(style.width).toBe('637.5px');
    expect(style.height).toBe('404px');
  });

  it('sizes the board from the lowest panel', () => {
    const panels = [
      { rect: { x: 0, y: 0, w: 5, h: 18 } },
      { rect: { x: 5, y: 0, w: 7, h: 18 } },
    ];
    expect(boardHeight(panels)).toBe(18 * 46 - 10);
    expect(boardHeight([])).toBe(0);
  });

  it('places a new panel below everything else', () => {
    const panels = [
      { rect: { x: 0, y: 0, w: 5, h: 18 } },
      { rect: { x: 5, y: 0, w: 7, h: 6 } },
    ];
    expect(nextFreeRect(panels, 6, 12)).toEqual({ x: 0, y: 18, w: 6, h: 12 });
    expect(nextFreeRect([], 6, 12)).toEqual({ x: 0, y: 0, w: 6, h: 12 });
  });

  it('treats touching panels as separate and intersecting panels as overlapping', () => {
    const a = { x: 0, y: 0, w: 6, h: 4 };
    expect(overlaps(a, { x: 6, y: 0, w: 6, h: 4 })).toBe(false);
    expect(overlaps(a, { x: 0, y: 4, w: 6, h: 4 })).toBe(false);
    expect(overlaps(a, { x: 5, y: 3, w: 6, h: 4 })).toBe(true);
    expect(overlaps(a, { x: 1, y: 1, w: 2, h: 2 })).toBe(true);
  });

  it('clamps values into a range', () => {
    expect(clamp(-3, 0, 12)).toBe(0);
    expect(clamp(30, 0, 12)).toBe(12);
    expect(clamp(7, 0, 12)).toBe(7);
  });
});
