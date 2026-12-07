/**
 * “曲线”板块：路径误差与勾选的遥测数值曲线并列，合成一块卡片。
 * 数据由 diagnostics 统一采样，运行页固定显示时读的是同一份。
 */
import { useEffect, useRef } from 'preact/hooks';
import { effect } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import {
  clearCurves, errorSeriesVisible, telemetryFields, telemetrySamples, telemetrySelected, telemetryTexts,
  telemetryTick, toggleTelemetryField,
} from '../diagnostics';
import { drawTelemetryChart, type NumericField } from '../telemetryChart';
import { ErrorChart } from './errorChart';
import { PinToRun } from './pinToRun';
import { S } from '../strings';

function SeriesChart({ field }: { field: NumericField }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const draw = () => { if (canvas.current) drawTelemetryChart(canvas.current, telemetrySamples, field.key); };
    const stop = effect(() => { telemetryTick.value; draw(); });
    const observer = new ResizeObserver(draw);
    observer.observe(c);
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    scheme.addEventListener('change', draw);
    return () => { stop(); observer.disconnect(); scheme.removeEventListener('change', draw); };
  }, [field.key]);
  const value = telemetrySamples[telemetrySamples.length - 1]?.values[field.key];
  return <div class="run-chart">
    <div class="run-chart-head"><strong>{field.label}{field.unit ? ` (${field.unit})` : ''}</strong><span class="muted mono">{value === undefined ? '--' : Number(value.toPrecision(6)).toString()}</span></div>
    <canvas ref={canvas} role="img" aria-label={S.telemetry.plot.chart(field.label)} />
  </div>;
}

export function CurvesPanel({ pinnable = false, grab }: { pinnable?: boolean; grab?: ComponentChildren }) {
  const fields = telemetryFields.value;
  const selected = telemetrySelected.value;
  const texts = telemetryTexts.value;
  const errorVisible = errorSeriesVisible.value;
  // 订阅采样计数以刷新最新值；各 Canvas 由自己的 effect 重绘。
  telemetryTick.value;

  return <section class="curves-panel" aria-label={S.telemetry.plot.title}>
    <div class="run-chart-head">
      <span class="panel-title">{grab}<strong>{S.telemetry.plot.title}</strong></span>
      <span class="run-chart-meta">
        <button type="button" class="link" onClick={clearCurves}>{S.telemetry.plot.clear}</button>
        {pinnable && <PinToRun panel="curves" />}
      </span>
    </div>
    <div class="curves-body">
      <p class="muted telemetry-hint">{S.telemetry.plot.hint}</p>
      <details class="telemetry-picker" open>
        <summary>{S.telemetry.plot.pick((errorVisible ? 1 : 0) + selected.length)}</summary>
        <div class="telemetry-options">
          <label>
            <input type="checkbox" checked={errorVisible} onChange={(e) => { errorSeriesVisible.value = e.currentTarget.checked; }} />
            <span>{S.telemetry.plot.errorSeries}</span>
          </label>
          {fields.map(field => <label key={field.key}><input type="checkbox" checked={selected.includes(field.key)} onChange={e => toggleTelemetryField(field.key, e.currentTarget.checked)} /><span>{field.label}{field.unit ? ` (${field.unit})` : ''}</span></label>)}
        </div>
      </details>
      {errorVisible && <ErrorChart />}
      {selected.map(key => {
        const field = fields.find(f => f.key === key);
        return field ? <SeriesChart key={key} field={field} /> : null;
      })}
      {fields.length === 0 && texts.length === 0 && <p class="muted">{S.telemetry.plot.empty}</p>}
      {texts.length > 0 && <details class="telemetry-text" open>
        <summary>{S.telemetry.plot.textTitle}</summary>
        <ul>{texts.map((row, i) => <li key={i}>
          <span class="muted">{row.label}</span>
          <span class="mono">{row.text}</span>
        </li>)}</ul>
      </details>}
    </div>
  </section>;
}
