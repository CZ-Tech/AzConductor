/**
 * 运行诊断的共享状态。“运行”与“遥测与调试”两个选项卡同时挂载，读同一份数据：
 * 路径误差采样、遥测帧缓冲与固件参数快照都存在这里，组件只负责渲染。
 * 勾选“展示到运行页”后，右侧只是多一个渲染入口，数据不会分叉。
 */
import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { connData, connState, getConnection, onConnectionEvent, pose } from '../state/session';
import type { TelemetryFrame, TuningField, TuningSnapshot, TuningValue } from '../net/models';
import { describeApiError } from '../net/transport';
import { pathError, type Vec2 } from '../core/route';
import { toast } from './components/dialogs';
import {
  numericTelemetry, textTelemetry,
  type NumericField, type TelemetrySample, type TextLine,
} from './telemetryChart';
import type { ErrorSample } from './chart';

const SAMPLE_MS = 100;
const MAX_SAMPLES = 3000;

// ---------- 路径误差 ----------
// 它不是机器人遥测：由本机按“当前位姿 → 参考路径”投影算出，但和遥测曲线同属一类
// 时间序列，所以在“曲线”板块里与遥测字段并列、同样可勾选。
let referenceLine: readonly Vec2[] = [];
/** 误差采样与实时误差都以这条折线为基准（由运行页在路径变化时写入）。 */
export function setReferenceLine(line: readonly Vec2[]): void { referenceLine = line; }

/** 当前参考路径名：运行页决定，遥测页只读，保证两处说的是同一条路径。 */
export const referenceName = signal('');

export const errorSamples: ErrorSample[] = [];
export const errorPeak = signal<number | null>(null);
/** 每次采样自增；Canvas 用 effect 订阅它重绘，避免整块面板按采样率重渲染。 */
export const errorTick = signal(0);
/** “曲线”板块里是否显示路径误差这一条（默认显示）。 */
export const errorSeriesVisible = signal(true);
let errorTimer: ReturnType<typeof setInterval> | null = null;
let errorStart = 0;

function sampleError(): void {
  const cur = pose.peek();
  if (!cur || referenceLine.length === 0) return;
  const e = pathError({ x: cur.x, y: cur.y }, referenceLine);
  if (!Number.isFinite(e)) return;
  errorSamples.push({ t: (performance.now() - errorStart) / 1000, e });
  if (errorSamples.length > MAX_SAMPLES) errorSamples.shift();
  const peak = errorPeak.peek();
  if (peak === null || e > peak) errorPeak.value = e;
  errorTick.value++;
}

/** 新一轮运行开始时清空上一轮的采样；停止后保留曲线。 */
export function setErrorSampling(active: boolean): void {
  if (active) {
    if (errorTimer !== null) return;
    errorSamples.length = 0;
    errorPeak.value = null;
    errorStart = performance.now();
    errorTick.value++;
    errorTimer = setInterval(sampleError, SAMPLE_MS);
  } else if (errorTimer !== null) {
    clearInterval(errorTimer);
    errorTimer = null;
  }
}

// ---------- 遥测 ----------
export const telemetryFields = signal<NumericField[]>([]);
export const telemetrySelected = signal<string[]>([]);
export const telemetryTexts = signal<TextLine[]>([]);
export const telemetryTick = signal(0);
export const telemetrySamples: TelemetrySample[] = [];

const knownFields = new Map<string, NumericField>();
let lastFrame: TelemetryFrame | null = null;
let originNanos: number | null = null;
let textSignature: string | null = null;
let recording = false;
let telemetrySubscription: (() => void) | null = null;

function acceptFrame(frame: TelemetryFrame): void {
  const previous = lastFrame;
  if (frame === previous || (previous && frame.seq === previous.seq && frame.tNanos === previous.tNanos)) return;
  lastFrame = frame;
  const numeric = numericTelemetry(frame);
  let changed = false;
  for (const field of numeric.fields) {
    const old = knownFields.get(field.key);
    if (!old || old.unit !== field.unit) { knownFields.set(field.key, field); changed = true; }
  }
  if (changed) telemetryFields.value = [...knownFields.values()];
  const rows = textTelemetry(frame);
  const signature = JSON.stringify(rows);
  if (signature !== textSignature) { textSignature = signature; telemetryTexts.value = rows; }
  if (!recording) return;
  if (originNanos === null) originNanos = frame.tNanos;
  let t = (frame.tNanos - originNanos) / 1e9;
  if (t < (telemetrySamples[telemetrySamples.length - 1]?.t ?? 0)) {
    telemetrySamples.length = 0;
    originNanos = frame.tNanos;
    t = 0;
  }
  telemetrySamples.push({ t, values: numeric.values });
  if (telemetrySamples.length > MAX_SAMPLES) telemetrySamples.shift();
  telemetryTick.value++;
}

export function clearTelemetry(): void {
  telemetrySamples.length = 0;
  originNanos = null;
  telemetryTick.value++;
}

/** “清空曲线”按钮：曲线板块里的所有序列一起清，包括本机算出来的路径误差。 */
export function clearCurves(): void {
  clearTelemetry();
  errorSamples.length = 0;
  errorPeak.value = null;
  errorTick.value++;
}

export function toggleTelemetryField(key: string, checked: boolean): void {
  const keys = telemetrySelected.peek();
  if (checked) { if (!keys.includes(key)) telemetrySelected.value = [...keys, key]; }
  else telemetrySelected.value = keys.filter((k) => k !== key);
}

/** 运行中记录，停止后保留；新的一轮运行自动清空。 */
export function setTelemetryRecording(active: boolean): void {
  if (active === recording) return;
  recording = active;
  if (active) clearTelemetry();
}

/** 订阅遥测事件流；整个应用只装一次，由 {@link DiagnosticsDriver} 负责。 */
function subscribeTelemetry(): () => void {
  if (telemetrySubscription) return telemetrySubscription;
  const initial = connData.peek()?.telemetry;
  if (initial) acceptFrame(initial);
  telemetrySubscription = onConnectionEvent((event) => {
    if (event.type === 'telemetry') acceptFrame(event.data);
    if (event.type === 'state' && event.state.kind !== 'connected') {
      lastFrame = null;
      textSignature = null;
      telemetryTexts.value = [];
    }
  });
  return telemetrySubscription;
}

function unsubscribeTelemetry(): void {
  telemetrySubscription?.();
  telemetrySubscription = null;
}

/** 旧固件可能没有这个端点（404）；失败时不打扰连接。 */
async function fetchTelemetrySnapshot(): Promise<void> {
  const c = getConnection();
  if (!c || lastFrame) return;
  const result = await c.api.getTelemetry();
  if (result.ok) acceptFrame(result.value.frame);
}

// ---------- 固件运行时参数 ----------
export const tuningSnapshot = signal<TuningSnapshot | null>(null);
export const tuningDraft = signal<Record<string, string>>({});
export const tuningBusy = signal(false);
export const tuningMessage = signal('');

export function setTuningDraft(field: string, value: string): void {
  tuningDraft.value = { ...tuningDraft.value, [field]: value };
}

export async function refreshTuning(): Promise<void> {
  const c = getConnection();
  if (!c) { tuningSnapshot.value = null; tuningDraft.value = {}; return; }
  const r = await c.api.tuning();
  if (r.ok) {
    tuningSnapshot.value = r.value;
    tuningDraft.value = {};
    tuningMessage.value = '';
  } else {
    tuningSnapshot.value = null;
    tuningMessage.value = r.error.kind === 'http' && r.error.status === 404
      ? '当前机器人固件不支持自动参数调节'
      : describeApiError(r.error);
  }
}

function parseTuningValue(field: TuningField, raw: string): TuningValue | null {
  if (field.type === 'boolean') return raw === 'true';
  if (field.type === 'String' || field.type === 'enum') return raw;
  if (!raw.trim()) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  if ((field.type === 'int' || field.type === 'long') && !Number.isSafeInteger(n)) return null;
  return n;
}

export async function applyTuning(reset: boolean): Promise<void> {
  const c = getConnection();
  const snapshot = tuningSnapshot.peek();
  if (!c || !snapshot || tuningBusy.peek()) return;
  const draft = tuningDraft.peek();
  const values: Record<string, TuningValue> = {};
  if (!reset) {
    for (const field of snapshot.fields) {
      if (!(field.name in draft)) continue;
      const parsed = parseTuningValue(field, draft[field.name] ?? '');
      if (parsed === null) {
        toast(`参数 ${field.name} 不是有效的 ${field.type} 值`, 'error');
        return;
      }
      values[field.name] = parsed;
    }
    if (Object.keys(values).length === 0) return;
  }
  tuningBusy.value = true;
  try {
    const r = reset
      ? await c.api.resetTuning(snapshot.revision)
      : await c.api.patchTuning(values, snapshot.revision);
    if (r.ok) {
      tuningSnapshot.value = r.value;
      tuningDraft.value = {};
      toast(reset ? '已恢复固件默认参数' : '参数已写入机器人运行内存', 'info');
    } else {
      toast(describeApiError(r.error), 'error');
      // 冲突或部分网络失败后刷新；绝不盲目重试写入。
      const latest = await c.api.tuning();
      if (latest.ok) { tuningSnapshot.value = latest.value; tuningDraft.value = {}; }
    }
  } finally {
    tuningBusy.value = false;
  }
}

// ---------- 驱动器 ----------
/**
 * 运行页与遥测页的共同外壳渲染它：装上遥测订阅、按运行状态开关采样、跟随连接刷新参数。
 * 两个选项卡同时挂载，所以这里只应存在一个实例。
 */
export function DiagnosticsDriver() {
  const connected = connState.value.kind === 'connected';
  const data = connData.value;
  const phase = data?.opMode?.phase ?? 'STOPPED';
  const running = phase === 'RUNNING' || data?.execution?.state === 'RUNNING';
  const tuningRevision = data?.tuningRevision ?? 0;

  useEffect(() => {
    subscribeTelemetry();
    return unsubscribeTelemetry;
  }, []);
  useEffect(() => {
    setErrorSampling(running);
    setTelemetryRecording(running);
  }, [running]);
  useEffect(() => {
    if (!connected) {
      tuningSnapshot.value = null;
      tuningDraft.value = {};
      return;
    }
    void refreshTuning();
  }, [connected, tuningRevision]);
  useEffect(() => {
    if (connected) void fetchTelemetrySnapshot();
  }, [connected]);
  return null;
}
