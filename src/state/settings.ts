import { signal, effect } from '@preact/signals';
import { DEFAULT_TANGENT_SPEED_SETTINGS, isNonNegativeFiniteNumber, type TangentSpeedSettings } from '../core/node';
import { kv } from '../storage/kv';

export const SETTINGS_KEY = 'az.settings';
export const DEFAULT_ROBOT_ADDRESS = 'https://ftc-control-hub.solitarymc.top:8889';
export type FieldMap = '26' | '27';

/** “遥测与调试”页可勾选固定到运行页右侧的板块。 */
export type RunPanel = 'tuning' | 'curves';
export type RunPanels = Record<RunPanel, boolean>;
export const RUN_PANELS: readonly RunPanel[] = ['tuning', 'curves'];

/** 仪表盘网格：12 列，行高 36px，间距 10px（与 dashboardLayout 的像素换算一致）。 */
export const DASHBOARD_COLS = 12;
export const DASHBOARD_MIN_W = 3;
export const DASHBOARD_MIN_H = 4;

/** 板块在 12 列网格里的位置与大小，单位是格。 */
export interface PanelRect { x: number; y: number; w: number; h: number }
export type DashboardLayout = Record<RunPanel, PanelRect>;

export const DEFAULT_DASHBOARD_LAYOUT: DashboardLayout = {
  tuning: { x: 0, y: 0, w: 5, h: 18 },
  curves: { x: 5, y: 0, w: 7, h: 18 },
};

export interface Settings extends TangentSpeedSettings {
  robotAddress: string;
  fieldMap: FieldMap;
  /** 运行页手动选择的路径名（subject 为空时的回退） */
  lastRunRoute: string;
  /** 勾选“展示到运行页”的板块；默认全部不显示，运行页保持精简 */
  runPanels: RunPanels;
  /** “遥测与调试”页各板块的位置与大小 */
  telemetryLayout: DashboardLayout;
}

const DEFAULT_RUN_PANELS: RunPanels = { tuning: false, curves: false };

const DEFAULTS: Settings = {
  robotAddress: DEFAULT_ROBOT_ADDRESS, fieldMap: '27', lastRunRoute: '', runPanels: DEFAULT_RUN_PANELS,
  telemetryLayout: DEFAULT_DASHBOARD_LAYOUT,
  ...DEFAULT_TANGENT_SPEED_SETTINGS,
};

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function parseLayout(raw: unknown): DashboardLayout {
  const out: DashboardLayout = {
    tuning: { ...DEFAULT_DASHBOARD_LAYOUT.tuning },
    curves: { ...DEFAULT_DASHBOARD_LAYOUT.curves },
  };
  if (!raw || typeof raw !== 'object') return out;
  const source = raw as Record<string, unknown>;
  for (const key of RUN_PANELS) {
    // 旧版本把“路径误差”和“实时遥测曲线”拆成两块：合并后取曲线那一块的位置。
    const legacy = key === 'curves' ? source['curves'] ?? source['telemetry'] ?? source['error'] : source[key];
    if (!legacy || typeof legacy !== 'object') continue;
    const { x, y, w, h } = legacy as Record<string, unknown>;
    if (![x, y, w, h].every((v) => typeof v === 'number' && Number.isFinite(v))) continue;
    const width = clampInt(w as number, DASHBOARD_MIN_W, DASHBOARD_COLS);
    out[key] = {
      x: clampInt(x as number, 0, DASHBOARD_COLS - width),
      y: Math.max(0, Math.round(y as number)),
      w: width,
      h: Math.max(DASHBOARD_MIN_H, Math.round(h as number)),
    };
  }
  return out;
}

function parseSettings(raw: string): Settings {
  const o = JSON.parse(raw) as Partial<Settings> | null;
  const out: Settings = {
    ...DEFAULTS,
    runPanels: { ...DEFAULT_RUN_PANELS },
    telemetryLayout: parseLayout(o?.telemetryLayout),
  };
  if (typeof o?.robotAddress === 'string' && o.robotAddress.trim()) out.robotAddress = o.robotAddress.trim();
  if (o?.fieldMap === '26' || o?.fieldMap === '27') out.fieldMap = o.fieldMap;
  if (typeof o?.lastRunRoute === 'string') out.lastRunRoute = o.lastRunRoute;
  if (isNonNegativeFiniteNumber(o?.tangentSpeedRatio)) out.tangentSpeedRatio = o.tangentSpeedRatio;
  if (isNonNegativeFiniteNumber(o?.maxEstimatedSpeed)) out.maxEstimatedSpeed = o.maxEstimatedSpeed;
  const panels = o?.runPanels as Partial<RunPanels> & { error?: unknown; telemetry?: unknown } | undefined;
  if (panels && typeof panels === 'object') {
    for (const key of RUN_PANELS) if (typeof panels[key] === 'boolean') out.runPanels[key] = panels[key];
    // 旧版本两块分开保存：任一勾选过，合并后的“曲线”就保持显示。
    if (typeof panels.curves !== 'boolean' && (panels.error === true || panels.telemetry === true)) out.runPanels.curves = true;
  }
  return out;
}

function load(): Settings {
  const out = { ...DEFAULTS, telemetryLayout: parseLayout(DEFAULT_DASHBOARD_LAYOUT) };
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
