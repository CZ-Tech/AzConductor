import { signal, effect } from '@preact/signals';
import { DEFAULT_TANGENT_SPEED_SETTINGS, isNonNegativeFiniteNumber, type TangentSpeedSettings } from '../core/node';
import { kv } from '../storage/kv';

export const SETTINGS_KEY = 'az.settings';
export const DEFAULT_ROBOT_ADDRESS = 'https://ftc-control-hub.solitarymc.top:8889';
export type FieldMap = '26' | '27';

/** 仪表盘网格：12 列，行高 36px，间距 10px（与 dashboardLayout 的像素换算一致）。 */
export const DASHBOARD_COLS = 12;
export const DASHBOARD_MIN_W = 3;
export const DASHBOARD_MIN_H = 4;
export const DASHBOARD_MAX_PANELS = 12;

/** 板块在 12 列网格里的位置与大小，单位是格。 */
export interface PanelRect { x: number; y: number; w: number; h: number }
export type PanelKind = 'tuning' | 'curves';

/** 曲线块要绘制的序列：本机算出的路径误差 + 勾选的遥测数值。 */
export interface CurvesConfig { error: boolean; fields: string[] }

/** “遥测与调试”页的一块卡片；曲线块可存在多块，各自选各自的序列。 */
export interface DashPanel {
  id: string;
  kind: PanelKind;
  rect: PanelRect;
  /** 勾选“展示到运行页” */
  pinned: boolean;
  /** 仅曲线块使用；参数块忽略 */
  series: CurvesConfig;
}

export function newCurvesConfig(): CurvesConfig {
  return { error: true, fields: [] };
}

export function clonePanels(panels: readonly DashPanel[]): DashPanel[] {
  return panels.map((p) => ({ ...p, rect: { ...p.rect }, series: { error: p.series.error, fields: [...p.series.fields] } }));
}

export const DEFAULT_DASHBOARD_PANELS: readonly DashPanel[] = [
  { id: 'tuning', kind: 'tuning', rect: { x: 0, y: 0, w: 5, h: 18 }, pinned: false, series: newCurvesConfig() },
  { id: 'curves', kind: 'curves', rect: { x: 5, y: 0, w: 7, h: 18 }, pinned: false, series: newCurvesConfig() },
];

export interface Settings extends TangentSpeedSettings {
  robotAddress: string;
  fieldMap: FieldMap;
  /** 运行页手动选择的路径名（subject 为空时的回退） */
  lastRunRoute: string;
  /** “遥测与调试”页的板块列表（顺序无用，位置由 rect 决定） */
  dashboardPanels: DashPanel[];
}

const DEFAULTS: Settings = {
  robotAddress: DEFAULT_ROBOT_ADDRESS, fieldMap: '27', lastRunRoute: '',
  dashboardPanels: clonePanels(DEFAULT_DASHBOARD_PANELS),
  ...DEFAULT_TANGENT_SPEED_SETTINGS,
};

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function parseRect(raw: unknown): PanelRect | null {
  if (!raw || typeof raw !== 'object') return null;
  const { x, y, w, h } = raw as Record<string, unknown>;
  if (![x, y, w, h].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const width = clampInt(w as number, DASHBOARD_MIN_W, DASHBOARD_COLS);
  return {
    x: clampInt(x as number, 0, DASHBOARD_COLS - width),
    y: Math.max(0, Math.round(y as number)),
    w: width,
    h: Math.max(DASHBOARD_MIN_H, Math.round(h as number)),
  };
}

function parsePanels(raw: readonly unknown[]): DashPanel[] {
  const seen = new Set<string>();
  const out: DashPanel[] = [];
  for (const item of raw) {
    if (out.length >= DASHBOARD_MAX_PANELS) break;
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const id = typeof o['id'] === 'string' && o['id'].trim() && o['id'].length <= 40 ? o['id'] : '';
    const kind = o['kind'] === 'tuning' || o['kind'] === 'curves' ? o['kind'] : null;
    const rect = parseRect(o['rect']);
    if (!id || !kind || !rect || seen.has(id)) continue;
    seen.add(id);
    const series = o['series'] as Record<string, unknown> | undefined;
    const fields = Array.isArray(series?.['fields']) ? series['fields'].filter((f): f is string => typeof f === 'string') : [];
    out.push({ id, kind, rect, pinned: o['pinned'] === true, series: { error: series?.['error'] !== false, fields } });
  }
  return out;
}

/** 旧版本把布局存成 telemetryLayout 对象、把“展示到运行页”存成 runPanels 布尔。 */
function legacyPanels(source: Record<string, unknown>): DashPanel[] {
  const layout = source['telemetryLayout'] as Record<string, unknown> | undefined;
  const pinned = source['runPanels'] as Record<string, unknown> | undefined;
  const rectOf = (key: PanelKind, fallback: PanelRect): PanelRect => {
    const candidates = key === 'curves'
      ? [layout?.['curves'], layout?.['telemetry'], layout?.['error']]
      : [layout?.[key]];
    for (const candidate of candidates) {
      const rect = parseRect(candidate);
      if (rect) return rect;
    }
    return fallback;
  };
  return DEFAULT_DASHBOARD_PANELS.map((panel) => ({
    ...panel,
    rect: rectOf(panel.kind, panel.rect),
    pinned: key_pinned(pinned, panel.kind),
    series: newCurvesConfig(),
  }));
}

function key_pinned(source: Record<string, unknown> | undefined, kind: PanelKind): boolean {
  if (source?.[kind] === true) return true;
  return kind === 'curves' && (source?.['error'] === true || source?.['telemetry'] === true);
}

function parseSettings(raw: string): Settings {
  const o = JSON.parse(raw) as (Partial<Settings> & Record<string, unknown>) | null;
  const out: Settings = { ...DEFAULTS, dashboardPanels: clonePanels(DEFAULT_DASHBOARD_PANELS) };
  if (typeof o?.robotAddress === 'string' && o.robotAddress.trim()) out.robotAddress = o.robotAddress.trim();
  if (o?.fieldMap === '26' || o?.fieldMap === '27') out.fieldMap = o.fieldMap;
  if (typeof o?.lastRunRoute === 'string') out.lastRunRoute = o.lastRunRoute;
  if (isNonNegativeFiniteNumber(o?.tangentSpeedRatio)) out.tangentSpeedRatio = o.tangentSpeedRatio;
  if (isNonNegativeFiniteNumber(o?.maxEstimatedSpeed)) out.maxEstimatedSpeed = o.maxEstimatedSpeed;
  const saved = o?.['dashboardPanels'];
  // 空数组是合法状态（用户删光了），不能当成“没存过”再补回默认板块。
  out.dashboardPanels = Array.isArray(saved) ? parsePanels(saved) : legacyPanels(o ?? {});
  return out;
}

function load(): Settings {
  const out: Settings = { ...DEFAULTS, dashboardPanels: clonePanels(DEFAULT_DASHBOARD_PANELS) };
  try {
    const raw = kv.get(SETTINGS_KEY);
    if (raw) return parseSettings(raw);
    // 兼容旧版 ConfigManager(key=route) 中的 robot_ip
    const legacy = kv.get('route');
    if (legacy) {
      const o = JSON.parse(legacy) as Record<string, unknown>;
      if (typeof o['robot_ip'] === 'string' && o['robot_ip']) out.robotAddress = o['robot_ip'];
    }
  } catch { /* 使用默认值 */ }
  return out;
}

export const settings = signal<Settings>(load());

export function updateSettings(patch: Partial<Settings>) {
  settings.value = { ...settings.value, ...patch };
}

/** 只改某一块的位置/大小/固定状态，其它块原样保留。 */
export function updatePanel(id: string, patch: Partial<DashPanel>): void {
  updateSettings({
    dashboardPanels: settings.value.dashboardPanels.map((p) => (p.id === id ? { ...p, ...patch } : p)),
  });
}

export function startSettingsPersistence(): () => void {
  const stop = effect(() => { kv.set(SETTINGS_KEY, JSON.stringify(settings.value)); });
  const onStorage = (e: StorageEvent) => {
    if (e.key === SETTINGS_KEY && e.newValue) {
      try { settings.value = parseSettings(e.newValue); } catch { /* ignore */ }
    }
  };
  addEventListener('storage', onStorage);
  return () => { stop(); removeEventListener('storage', onStorage); };
}
