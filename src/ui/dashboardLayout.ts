/** 仪表盘网格的像素换算与碰撞判断（纯函数，便于单测）。 */
import { DASHBOARD_COLS, type DashPanel, type PanelRect } from '../state/settings';

export const DASH_ROW = 36;
export const DASH_GAP = 10;

export function colWidth(boardWidth: number): number {
  return Math.max(0, (boardWidth - DASH_GAP * (DASHBOARD_COLS - 1)) / DASHBOARD_COLS);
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
export function boardHeight(panels: readonly { rect: PanelRect }[]): number {
  const rows = panels.reduce((max, p) => Math.max(max, p.rect.y + p.rect.h), 0);
  return rows === 0 ? 0 : rows * (DASH_ROW + DASH_GAP) - DASH_GAP;
}

/** 新增板块的落点：接在所有板块下方，独占一行，不与既有板块相交。 */
export function nextFreeRect(panels: readonly { rect: PanelRect }[], w: number, h: number): PanelRect {
  const bottom = panels.reduce((max, p) => Math.max(max, p.rect.y + p.rect.h), 0);
  return { x: 0, y: bottom, w: Math.min(DASHBOARD_COLS, w), h };
}

/** 两个格矩形是否相交（相邻不算）。 */
export function overlaps(a: PanelRect, b: PanelRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** 板块 id 是否与其它板块冲突（用于新增时判断是否已有同类单例）。 */
export function hasKind(panels: readonly DashPanel[], kind: DashPanel['kind']): boolean {
  return panels.some((p) => p.kind === kind);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
