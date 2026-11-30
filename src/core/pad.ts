/** Browser gamepad axes normalized for Network V2 `POST /api/v2/pad`. */
export interface PadSample {
  seq: number;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
}

/** Ignore idle drift; the gamepad's own dead zone is usually larger than this. */
export const PAD_DEADZONE = 0.03;

export function clampAxis(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

export function applyDeadzone(value: number, deadzone = PAD_DEADZONE): number {
  const clamped = clampAxis(value);
  return Math.abs(clamped) <= deadzone ? 0 : clamped;
}

/** Clamp, dead-zone and sanitize a sample before it is sent to the robot. */
export function normalizePadSample(sample: PadSample): PadSample {
  return {
    seq: Number.isSafeInteger(sample.seq) && sample.seq >= 0 ? sample.seq : 0,
    lx: applyDeadzone(sample.lx),
    ly: applyDeadzone(sample.ly),
    rx: applyDeadzone(sample.rx),
    ry: applyDeadzone(sample.ry),
  };
}
