/** 仪表盘网格的像素换算与碰撞判断（纯函数，便于单测）。 */
import { DASHBOARD_COLS, type DashboardLayout, type PanelRect } from '../state/settings';

export const DASH_ROW = 36;
export const DASH_GAP = 10;

export function colWidth(boardWidth: number): number {
  return Math.max(0, (boardWidth - DASH_GAP * (DASHBOARD_COLS - 1)) / DASHBOARD_COLS);
}

export function stepX(boardWidth: number): number {
  return colWidth(boardWidth) + DASH_GAP;
}

export function stepY(): number {
  return DASH_ROW + DASH_GAP;
}

/** 绝对定位样式：格坐标 → 像素。 */
export function panelStyle(rect: PanelRect, boardWidth: number): Record<string, string> {
  const cw = colWidth(boardWidth);
  return {
    left: `${rect.x * (cw + DASH_GAP)}px`,
    top: `${rect.y * (DASH_ROW + DASH_GAP)}px`,
    width: `${rect.w * cw + Math.max(0, rect.w - 1) * DASH_GAP}px`,
    height: `${rect.h * DASH_ROW + Math.max(0, rect.h - 1) * DASH_GAP}px`,
  };
}

/** 容器总高度：最底部板块的下沿。 */
export function boardHeight(layout: DashboardLayout): number {
  const rows = Math.max(...Object.values(layout).map((r) => r.y + r.h), 0);
  return rows === 0 ? 0 : rows * (DASH_ROW + DASH_GAP) - DASH_GAP;
}

/** 两个格矩形是否相交（相邻不算）。 */
export function overlaps(a: PanelRect, b: PanelRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
