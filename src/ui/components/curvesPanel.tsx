/**
 * “曲线”板块：路径误差与勾选的遥测数值曲线并列。
 * 序列选择由所在板块持有（可存在多块曲线，各选各的），采样数据来自 diagnostics，全局共用一份。
 */
import { useEffect, useRef } from 'preact/hooks';
import { effect } from '@preact/signals';
import {
  clearCurves, telemetryFields, telemetrySamples, telemetryTexts, telemetryTick,
} from '../diagnostics';
import type { CurvesConfig } from '../../state/settings';
import { drawTelemetryChart, type NumericField } from '../telemetryChart';
import { ErrorChart } from './errorChart';
import { PinToRun, type PanelChrome } from './pinToRun';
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

export function CurvesPanel({ series, onSeriesChange, grab, pin }: {
  series: CurvesConfig;
  onSeriesChange: (next: CurvesConfig) => void;
} & PanelChrome) {
  const fields = telemetryFields.value;
  const texts = telemetryTexts.value;
  // 订阅采样计数以刷新最新值；各 Canvas 由自己的 effect 重绘。
  telemetryTick.value;

  const toggleField = (key: string, checked: boolean) => {
    const next = checked
      ? (series.fields.includes(key) ? series.fields : [...series.fields, key])
      : series.fields.filter((k) => k !== key);
    onSeriesChange({ ...series, fields: next });
  };

  return <section class="curves-panel" aria-label={S.telemetry.plot.title}>
    <div class="run-chart-head">
      <span class="panel-title">{grab}<strong>{S.telemetry.plot.title}</strong></span>
      <span class="run-chart-meta">
        <button type="button" class="link" onClick={clearCurves}>{S.telemetry.plot.clear}</button>
        {pin && <PinToRun pinned={pin.pinned} onChange={pin.onChange} />}
      </span>
    </div>
    <div class="curves-body">
      <p class="muted telemetry-hint">{S.telemetry.plot.hint}</p>
      <details class="telemetry-picker" open>
        <summary>{S.telemetry.plot.pick((series.error ? 1 : 0) + series.fields.length)}</summary>
        <div class="telemetry-options">
          <label>
            <input type="checkbox" checked={series.error} onChange={(e) => onSeriesChange({ ...series, error: e.currentTarget.checked })} />
            <span>{S.telemetry.plot.errorSeries}</span>
          </label>
          {fields.map(field => <label key={field.key}><input type="checkbox" checked={series.fields.includes(field.key)} onChange={e => toggleField(field.key, e.currentTarget.checked)} /><span>{field.label}{field.unit ? ` (${field.unit})` : ''}</span></label>)}
        </div>
      </details>
      {series.error && <ErrorChart />}
      {series.fields.map(key => {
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
