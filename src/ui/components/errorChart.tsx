/** 路径误差曲线：作为“曲线”板块里的一项。数据由 diagnostics 统一采样。 */
import { useEffect, useRef } from 'preact/hooks';
import { effect } from '@preact/signals';
import { drawErrorChart } from '../chart';
import { errorPeak, errorSamples, errorTick } from '../diagnostics';
import { S } from '../strings';

/** 只在绘制时读取采样数组，因此 Canvas 由信号驱动，不跟随组件重渲染。 */
function useErrorCanvas() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const draw = () => { if (canvas.current) drawErrorChart(canvas.current, errorSamples); };
    const stop = effect(() => { errorTick.value; draw(); });
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    const scheme = matchMedia('(prefers-color-scheme: dark)'); // Canvas 颜色不随 CSS 变量自动更新
    scheme.addEventListener('change', draw);
    return () => { stop(); ro.disconnect(); scheme.removeEventListener('change', draw); };
  }, []);
  return canvas;
}

/** 曲线项：与遥测曲线同一套标题/画布结构，便于并排阅读。 */
function ErrorChart() {
  const canvas = useErrorCanvas();
  const peak = errorPeak.value;
  return (
    <div class="run-chart error-chart">
      <div class="run-chart-head">
        <strong>{S.telemetry.errorChart}</strong>
        <span class="run-chart-meta">
          {peak !== null && <span class="muted mono">{S.telemetry.errorPeak(peak)}</span>}
        </span>
      </div>
      <canvas ref={canvas} aria-label={S.telemetry.errorChart} />
    </div>
  );
}

export { ErrorChart };
