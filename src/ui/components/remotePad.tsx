/** 运行页：把电脑手柄的四个轴以 25 Hz 发给 RemoteCommand Test。 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { normalizePadSample } from '../../core/pad';
import { isHttpError } from '../../net/transport';
import { connData, connState, getConnection } from '../../state/session';
import { S } from '../strings';

interface PadInfo { index: number; id: string }

const SEND_INTERVAL_MS = 40;
const UI_INTERVAL_MS = 100;

function listPads(): PadInfo[] {
  const out: PadInfo[] = [];
  const pads = navigator.getGamepads?.() ?? [];
  for (const pad of pads) {
    if (pad) out.push({ index: pad.index, id: pad.id });
  }
  return out;
}

function axesOf(pad: Gamepad): [number, number, number, number] {
  const a = pad.axes;
  return [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0, a[3] ?? 0];
}

export function RemotePadPanel() {
  const [pads, setPads] = useState<PadInfo[]>([]);
  const [padIndex, setPadIndex] = useState<number | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [axes, setAxes] = useState<[number, number, number, number] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const padRef = useRef<number | null>(null);
  const enabledRef = useRef(false);
  const rafRef = useRef(0);
  const inFlight = useRef(false);
  const seq = useRef(1);
  const lastSend = useRef(0);
  const lastUi = useRef(0);
  const stopRef = useRef<(neutral: boolean) => void>(() => {});

  padRef.current = padIndex;

  const refresh = () => {
    const next = listPads();
    setPads(next);
    setPadIndex((current) => {
      if (current !== null && next.some((p) => p.index === current)) return current;
      // While streaming, keep the old index: the next tick sees the missing pad and stops
      // instead of silently switching to a different controller.
      if (enabledRef.current) return current;
      return next[0]?.index ?? null;
    });
  };

  useEffect(() => {
    refresh();
    const onChange = () => refresh();
    window.addEventListener('gamepadconnected', onChange);
    window.addEventListener('gamepaddisconnected', onChange);
    return () => {
      window.removeEventListener('gamepadconnected', onChange);
      window.removeEventListener('gamepaddisconnected', onChange);
    };
  }, []);

  const stop = (neutral: boolean) => {
    enabledRef.current = false;
    setEnabled(false);
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    const c = getConnection();
    if (neutral && c && connState.peek().kind === 'connected') {
      void c.api.sendPad({ seq: seq.current++, lx: 0, ly: 0, rx: 0, ry: 0 }).catch(() => undefined);
    }
  };
  stopRef.current = stop;

  useEffect(() => () => {
    enabledRef.current = false;
    cancelAnimationFrame(rafRef.current);
  }, []);

  const start = () => {
    if (padIndex === null) return;
    const c = getConnection();
    if (!c || connState.value.kind !== 'connected') {
      setNotice(S.remotePad.notConnected);
      return;
    }
    if (connData.value?.opMode?.phase !== 'RUNNING') {
      setNotice(S.remotePad.needRunning);
      return;
    }

    enabledRef.current = true;
    setEnabled(true);
    setNotice(null);
    lastSend.current = 0;
    lastUi.current = 0;

    const tick = (now: number) => {
      if (!enabledRef.current) return;
      rafRef.current = requestAnimationFrame(tick);

      if (document.visibilityState !== 'visible' || !document.hasFocus()) {
        stopRef.current(true);
        setNotice(S.remotePad.background);
        return;
      }

      const live = connState.peek();
      const data = connData.peek();
      if (live.kind !== 'connected' || data?.opMode?.phase !== 'RUNNING' || data.execution?.state === 'RUNNING') {
        stopRef.current(true);
        setNotice(S.remotePad.opModeEnded);
        return;
      }

      const index = padRef.current;
      const pad = index === null ? null : navigator.getGamepads()[index] ?? null;
      if (!pad) {
        stopRef.current(true);
        setNotice(S.remotePad.disconnected);
        return;
      }

      const raw = axesOf(pad);
      if (now - lastUi.current >= UI_INTERVAL_MS) {
        lastUi.current = now;
        setAxes(raw);
      }

      if (inFlight.current || now - lastSend.current < SEND_INTERVAL_MS) return;
      const api = getConnection()?.api;
      if (!api) {
        stopRef.current(true);
        setNotice(S.remotePad.notConnected);
        return;
      }

      lastSend.current = now;
      const sample = normalizePadSample({
        seq: seq.current++,
        lx: raw[0],
        ly: raw[1],
        rx: raw[2],
        ry: raw[3],
      });
      inFlight.current = true;
      void api.sendPad(sample).then((r) => {
        inFlight.current = false;
        if (!enabledRef.current) return;
        if (!r.ok) {
          stopRef.current(true);
          if (isHttpError(r.error, 409) && r.error.code === 'pad_not_armed') {
            setNotice(S.remotePad.notArmed);
          } else if (isHttpError(r.error, 401)) {
            setNotice(S.remotePad.sessionLost);
          } else {
            setNotice(S.remotePad.sendFailed);
          }
        }
      }).catch(() => {
        inFlight.current = false;
        if (enabledRef.current) {
          stopRef.current(true);
          setNotice(S.remotePad.sendFailed);
        }
      });
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const connected = connState.value.kind === 'connected';
  const running = connData.value?.opMode?.phase === 'RUNNING';
  const canStart = connected && running && padIndex !== null;

  return (
    <details class="remote-pad">
      <summary>
        <strong>{S.remotePad.title}</strong>
        <span class="chip">{enabled ? S.remotePad.on : S.remotePad.off}</span>
      </summary>
      <div class="remote-pad-body">
        <p class="muted">{S.remotePad.safety}</p>
        {!connected && <div class="banner">{S.remotePad.notConnected}</div>}
        {connected && !running && <div class="banner">{S.remotePad.needRunning}</div>}
        {pads.length === 0 ? (
          <div class="remote-pad-row">
            <p class="muted">{S.remotePad.noPad}</p>
            <button type="button" class="link" onClick={refresh}>{S.remotePad.refresh}</button>
          </div>
        ) : (
          <div class="remote-pad-row">
            <label for="remote-pad-select">{S.remotePad.pad}</label>
            <select
              id="remote-pad-select"
              value={padIndex ?? ''}
              disabled={enabled}
              onChange={(e) => setPadIndex(Number((e.target as HTMLSelectElement).value))}
            >
              {pads.map((pad) => <option key={pad.index} value={pad.index}>{pad.id}</option>)}
            </select>
            <button type="button" class="link" disabled={enabled} onClick={refresh}>{S.remotePad.refresh}</button>
          </div>
        )}
        {axes && (
          <div class="pad-axes mono">
            L {axes[0].toFixed(2)} / {axes[1].toFixed(2)} · R {axes[2].toFixed(2)} / {axes[3].toFixed(2)}
          </div>
        )}
        <div class="remote-pad-row">
          {enabled
            ? <button type="button" class="stop" onClick={() => stop(true)}>{S.remotePad.disable}</button>
            : <button type="button" class="primary" disabled={!canStart} onClick={start}>{S.remotePad.enable}</button>}
        </div>
        {notice && <div class="hint" role="status">{notice}</div>}
      </div>
    </details>
  );
}
