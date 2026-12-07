import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { connData, connState } from '../../state/session';
import {
  DEFAULT_DASHBOARD_LAYOUT, DASHBOARD_COLS, DASHBOARD_MIN_H, DASHBOARD_MIN_W,
  settings, updateSettings,
  type DashboardLayout, type PanelRect, type RunPanel,
} from '../../state/settings';
import { referenceName } from '../diagnostics';
import { TuningPanel } from '../components/tuningPanel';
import { TelemetryPanel } from '../components/telemetryPanel';
import { ErrorChart } from '../components/errorChart';
import { openConnectionDialog } from '../components/connection';
import { IconGrip } from '../components/icons';
import { useMediaQuery } from '../useMediaQuery';
import { boardHeight, clamp, colWidth, DASH_GAP, DASH_ROW, overlaps, panelStyle } from '../dashboardLayout';
import { S } from '../strings';

/** 低于这个宽度不再自由布局，改为单列堆叠（手机上拖拽体验很差）。 */
const GRID_QUERY = '(min-width: 900px)';

const PANEL_IDS: readonly RunPanel[] = ['tuning', 'error', 'telemetry'];
const PANEL_TITLE: Record<RunPanel, string> = {
  tuning: S.telemetry.tuning.title,
  error: S.telemetry.errorChart,
  telemetry: S.telemetry.plot.title,
};

function copyLayout(layout: DashboardLayout): DashboardLayout {
  return {
    tuning: { ...layout.tuning },
    error: { ...layout.error },
    telemetry: { ...layout.telemetry },
  };
}

export function TelemetryView() {
  const st = connState.value;
  const data = connData.value;
  const opMode = data?.opMode ?? null;
  const connected = st.kind === 'connected';
  const phase = opMode?.phase ?? 'STOPPED';
  const routeName = referenceName.value;

  const wide = useMediaQuery(GRID_QUERY);
  const [layout, setLayout] = useState<DashboardLayout>(() => copyLayout(settings.value.telemetryLayout));
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const boardRef = useRef<HTMLDivElement>(null);
  const [boardW, setBoardW] = useState(0);

  // 外部改动（重置布局、其他标签页）时同步本地草稿。
  useEffect(() => { setLayout(copyLayout(settings.value.telemetryLayout)); }, [settings.value.telemetryLayout]);

  useLayoutEffect(() => {
    if (!wide) return;
    const el = boardRef.current;
    if (!el) return;
    setBoardW(el.clientWidth);
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined) setBoardW(width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [wide]);

  const beginDrag = (e: PointerEvent, id: RunPanel, mode: 'move' | 'resize') => {
    if (!wide || boardW <= 0 || e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const origin = layoutRef.current[id];
    const stepX = colWidth(boardW) + DASH_GAP;
    const stepY = DASH_ROW + DASH_GAP;
    let next = layoutRef.current;
    let moved = false;
    const others = PANEL_IDS.filter((p) => p !== id);

    const move = (ev: PointerEvent) => {
      const dx = Math.round((ev.clientX - startX) / stepX);
      const dy = Math.round((ev.clientY - startY) / stepY);
      const rect: PanelRect = mode === 'move'
        ? { ...origin, x: clamp(origin.x + dx, 0, DASHBOARD_COLS - origin.w), y: Math.max(0, origin.y + dy) }
        : {
            ...origin,
            w: clamp(origin.w + dx, DASHBOARD_MIN_W, DASHBOARD_COLS - origin.x),
            h: Math.max(DASHBOARD_MIN_H, origin.h + dy),
          };
      const current = next[id];
      if (rect.x === current.x && rect.y === current.y && rect.w === current.w && rect.h === current.h) return;
      // 不与其它板块重叠：拖到障碍边缘就停住。
      if (others.some((p) => overlaps(rect, next[p]))) return;
      next = { ...next, [id]: rect };
      moved = true;
      setLayout(next);
    };
    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      document.body.classList.remove('dash-dragging');
      // 只把用户真正改过的布局落盘；组件重渲染会让 layoutRef 指向同一个新对象，不能靠引用比较。
      if (moved) updateSettings({ telemetryLayout: next });
    };
    document.body.classList.add('dash-dragging');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  const nudge = (e: KeyboardEvent, id: RunPanel) => {
    const step = e.key === 'ArrowLeft' ? [-1, 0] : e.key === 'ArrowRight' ? [1, 0]
      : e.key === 'ArrowUp' ? [0, -1] : e.key === 'ArrowDown' ? [0, 1] : null;
    if (!step) return;
    if (!wide || boardW <= 0) return;
    e.preventDefault();
    const current = layoutRef.current[id];
    const resize = e.shiftKey;
    const rect: PanelRect = resize
      ? {
          ...current,
          w: clamp(current.w + step[0]!, DASHBOARD_MIN_W, DASHBOARD_COLS - current.x),
          h: Math.max(DASHBOARD_MIN_H, current.h + step[1]!),
        }
      : {
          ...current,
          x: clamp(current.x + step[0]!, 0, DASHBOARD_COLS - current.w),
          y: Math.max(0, current.y + step[1]!),
        };
    const others = PANEL_IDS.filter((p) => p !== id);
    if (others.some((p) => overlaps(rect, layoutRef.current[p]))) return;
    const next = { ...layoutRef.current, [id]: rect };
    setLayout(next);
    updateSettings({ telemetryLayout: next });
  };

  const grip = (id: RunPanel) => (
    <button type="button" class="dash-grab" title={S.telemetry.dragTitle} aria-label={S.telemetry.dragPanel(PANEL_TITLE[id])}
      onPointerDown={(e) => beginDrag(e, id, 'move')} onKeyDown={(e) => nudge(e, id)}>
      <IconGrip />
    </button>
  );

  const panel = (id: RunPanel) => {
    if (id === 'tuning') return <TuningPanel pinnable grab={wide ? grip(id) : null} />;
    if (id === 'error') return <ErrorChart pinnable grab={wide ? grip(id) : null} />;
    return <TelemetryPanel pinnable grab={wide ? grip(id) : null} />;
  };

  const resetLayout = () => {
    const next = copyLayout(DEFAULT_DASHBOARD_LAYOUT);
    setLayout(next);
    updateSettings({ telemetryLayout: next });
  };

  const items = PANEL_IDS.map((id) => (
    <div class="dash-item" data-panel={id} key={id} style={wide ? panelStyle(layout[id], boardW) : undefined}>
      {panel(id)}
      {wide && boardW > 0 && (
        <button type="button" class="dash-resize" aria-label={S.telemetry.resizePanel(PANEL_TITLE[id])}
          onPointerDown={(e) => beginDrag(e, id, 'resize')} onKeyDown={(e) => nudge(e, id)} />
      )}
    </div>
  ));

  return (
    <div class="debug">
      <div class="debug-inner">
        <header class="debug-head">
          <div class="debug-title">
            <h1>{S.telemetry.title}</h1>
            <p class="muted">{S.telemetry.hint}</p>
            <p class="muted">{wide ? S.telemetry.layoutHint : S.telemetry.pinHint}</p>
          </div>
          <div class="debug-state">
            <span class="chip">{S.run.phase[phase] ?? phase}</span>
            <span class="muted">{opMode?.activeName ?? S.run.noActive}</span>
            {wide && <button type="button" class="link" onClick={resetLayout}>{S.telemetry.resetLayout}</button>}
          </div>
        </header>
        {!connected && <div class="banner">{S.telemetry.notConnected} <button class="link" onClick={openConnectionDialog}>{S.connection.settings}</button></div>}
        {wide ? (
          <div class="dash-board" ref={boardRef} style={{ height: `${boardHeight(layout)}px` }}>{items}</div>
        ) : (
          <div class="dash-stack">{items}</div>
        )}
        {routeName && <div class="debug-route muted">{S.telemetry.reference(routeName)}</div>}
      </div>
    </div>
  );
}
