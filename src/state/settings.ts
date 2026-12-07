import { signal, effect } from '@preact/signals';
import { DEFAULT_TANGENT_SPEED_SETTINGS, isNonNegativeFiniteNumber, type TangentSpeedSettings } from '../core/node';
import { kv } from '../storage/kv';

export const SETTINGS_KEY = 'az.settings';
export const DEFAULT_ROBOT_ADDRESS = 'https://ftc-control-hub.solitarymc.top:8889';
export type FieldMap = '26' | '27';

/** “遥测与调试”页可勾选固定到运行页右侧的板块。 */
export type RunPanel = 'tuning' | 'error' | 'telemetry';
export type RunPanels = Record<RunPanel, boolean>;
export const RUN_PANELS: readonly RunPanel[] = ['tuning', 'error', 'telemetry'];

export interface Settings extends TangentSpeedSettings {
  robotAddress: string;
  fieldMap: FieldMap;
  /** 运行页手动选择的路径名（subject 为空时的回退） */
  lastRunRoute: string;
  /** 勾选“展示到运行页”的板块；默认全部不显示，运行页保持精简 */
  runPanels: RunPanels;
}

const DEFAULT_RUN_PANELS: RunPanels = { tuning: false, error: false, telemetry: false };

const DEFAULTS: Settings = {
  robotAddress: DEFAULT_ROBOT_ADDRESS, fieldMap: '27', lastRunRoute: '', runPanels: DEFAULT_RUN_PANELS,
  ...DEFAULT_TANGENT_SPEED_SETTINGS,
};

function parseSettings(raw: string): Settings {
  const o = JSON.parse(raw) as Partial<Settings> | null;
  const out: Settings = { ...DEFAULTS, runPanels: { ...DEFAULT_RUN_PANELS } };
  if (typeof o?.robotAddress === 'string' && o.robotAddress.trim()) out.robotAddress = o.robotAddress.trim();
  if (o?.fieldMap === '26' || o?.fieldMap === '27') out.fieldMap = o.fieldMap;
  if (typeof o?.lastRunRoute === 'string') out.lastRunRoute = o.lastRunRoute;
  if (isNonNegativeFiniteNumber(o?.tangentSpeedRatio)) out.tangentSpeedRatio = o.tangentSpeedRatio;
  if (isNonNegativeFiniteNumber(o?.maxEstimatedSpeed)) out.maxEstimatedSpeed = o.maxEstimatedSpeed;
  const panels = o?.runPanels as Partial<RunPanels> | undefined;
  if (panels && typeof panels === 'object') {
    for (const key of RUN_PANELS) if (typeof panels[key] === 'boolean') out.runPanels[key] = panels[key];
  }
  return out;
}

function load(): Settings {
  const out = { ...DEFAULTS };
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