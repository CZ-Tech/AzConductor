import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { connData, connState, pose } from '../../state/session';
import { settings } from '../../state/settings';
import { pathError, polyline, type Vec2 } from '../../core/route';
import { useReferenceRoute, useRetainedSubject } from '../runReference';
import { TuningPanel } from '../components/tuningPanel';
import { TelemetryPanel } from '../components/telemetryPanel';
import { openConnectionDialog } from '../components/connection';
import { drawErrorChart, type ErrorSample } from '../chart';
import { S } from '../strings';

const SAMPLE_MS = 100;
const MAX_SAMPLES = 3000;

export function TelemetryView() {
  const st = connState.value;
  const data = connData.value;
  const opMode = data?.opMode ?? null;
  const exec = data?.execution ?? null;
  const connected = st.kind === 'connected';
  const phase = opMode?.phase ?? 'STOPPED';
  const running = phase === 'RUNNING' || exec?.state === 'RUNNING';
  const subject = exec?.subject ?? null;
  const requestId = exec?.requestId;
  const [retainedRoute] = useRetainedSubject(subject, running, requestId);
  const routeName = subject || retainedRoute || settings.value.lastRunRoute;
  const routeRevision = data?.routeRevision ?? 0;
  const { nodes, error } = useReferenceRoute(routeName, routeRevision);
  const line = useMemo<Vec2[]>(() => (nodes && nodes.length > 0
    ? polyline(nodes, Math.max(20, Math.ceil(720 / Math.max(1, nodes.length - 1)))) : []), [nodes]);

  // ---------- 路径误差采样 ----------
  const samples = useRef<ErrorSample[]>([]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const lineRef = useRef(line);
  lineRef.current = line;
  const startedAt = useRef(0);
  const [peak, setPeak] = useState<number | null>(null);
  useEffect(() => {
    if (!running) return;
    samples.current = [];
    setPeak(null);
    startedAt.current = performance.now();
    const id = setInterval(() => {
      const cur = pose.peek();
      const l = lineRef.current;
      if (!cur || l.length === 0) return;
      const e = pathError({ x: cur.x, y: cur.y }, l);
      if (!Number.isFinite(e)) return;
      samples.current.push({ t: (performance.now() - startedAt.current) / 1000, e });
      if (samples.current.length > MAX_SAMPLES) samples.current.shift();
      setPeak((v) => (v === null || e > v ? e : v));
      if (canvas.current) drawErrorChart(canvas.current, samples.current);
    }, SAMPLE_MS);
    return () => clearInterval(id);
  }, [running]);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const redraw = () => drawErrorChart(c, samples.current);
    redraw();
    const ro = new ResizeObserver(redraw);
    ro.observe(c);
    const scheme = matchMedia('(prefers-color-scheme: dark)'); // Canvas 颜色不随 CSS 变量自动更新
    scheme.addEventListener('change', redraw);
    return () => { ro.disconnect(); scheme.removeEventListener('change', redraw); };
  }, []);

  return (
    <div class="debug">
      <div class="debug-inner">
        <header class="debug-head">
          <div class="debug-title">
            <h1>{S.telemetry.title}</h1>
            <p class="muted">{S.telemetry.hint}</p>
          </div>
          <div class="debug-state">
            <span class="chip">{S.run.phase[phase] ?? phase}</span>
            <span class="muted">{opMode?.activeName ?? S.run.noActive}</span>
          </div>
        </header>
        {!connected && <div class="banner">{S.telemetry.notConnected} <button class="link" onClick={openConnectionDialog}>{S.connection.settings}</button></div>}
        {error && <div class="banner bad">{error}</div>}
        <div class="debug-grid">
          <div class="debug-col">
            <TuningPanel />
          </div>
          <div class="debug-col">
            <div class="run-chart debug-chart">
              <div class="run-chart-head">
                <strong>{S.telemetry.errorChart}</strong>
                {peak !== null && <span class="muted mono">{S.telemetry.errorPeak(peak)}</span>}
              </div>
              <canvas ref={canvas} aria-label={S.telemetry.errorChart} />
              <div class="debug-route muted">{routeName ? S.telemetry.reference(routeName) : S.telemetry.noReference}</div>
            </div>
            <TelemetryPanel running={connected && running} connected={connected} />
          </div>
        </div>
      </div>
    </div>
  );
}
