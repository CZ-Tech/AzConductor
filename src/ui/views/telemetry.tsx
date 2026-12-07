import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { connData, connState } from '../../state/session';
import {
  DASHBOARD_COLS, DASHBOARD_MIN_H, DASHBOARD_MIN_W, DEFAULT_DASHBOARD_PANELS,
  clonePanels, newCurvesConfig, settings, updateSettings,
  type DashPanel, type PanelKind, type PanelRect,
} from '../../state/settings';
import { referenceName } from '../diagnostics';
import { TuningPanel } from '../components/tuningPanel';
import { CurvesPanel } from '../components/curvesPanel';
import { openConnectionDialog } from '../components/connection';
import { IconGrip, IconPlus, IconTrash, IconChevron } from '../components/icons';
import { useMediaQuery } from '../useMediaQuery';
import {
  boardHeight, clamp, colWidth, DASH_GAP, DASH_ROW, hasKind, nextFreeRect, overlaps, panelStyle,
} from '../dashboardLayout';
import { S } from '../strings';

/** 低于这个宽度不再自由布局，改为单列堆叠（手机上拖拽体验很差）。 */
const GRID_QUERY = '(min-width: 900px)';
const CONTEXT_MENU_W = 190;

const PANEL_TITLE: Record<PanelKind, string> = {
  tuning: S.telemetry.tuning.title,
  curves: S.telemetry.plot.title,
};

function newPanelId(kind: PanelKind): string {
  return kind === 'tuning' ? 'tuning' : `curves-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export function TelemetryView() {
  const st = connState.value;
  const data = connData.value;
  const opMode = data?.opMode ?? null;
  const connected = st.kind === 'connected';
  const phase = opMode?.phase ?? 'STOPPED';
  const routeName = referenceName.value;

  const wide = useMediaQuery(GRID_QUERY);
  const [panels, setPanels] = useState<DashPanel[]>(() => clonePanels(settings.value.dashboardPanels));
  const panelsRef = useRef(panels);
  panelsRef.current = panels;
  const boardRef = useRef<HTMLDivElement>(null);
  const [boardW, setBoardW] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string | null } | null>(null);
  const [subOpen, setSubOpen] = useState(false);

  // 外部改动（重置布局、其它标签页）时同步本地草稿。
  useEffect(() => { setPanels(clonePanels(settings.value.dashboardPanels)); }, [settings.value.dashboardPanels]);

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

  // 右键菜单：点击别处、Esc、滚动都收起。
  useEffect(() => {
    if (!menu) { setSubOpen(false); return; }
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (subOpen) setSubOpen(false); else close();
    };
    const onDown = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || !(e.target as HTMLElement).closest?.('.ctx-menu')) close();
    };
    addEventListener('pointerdown', onDown, true);
    addEventListener('keydown', onKey);
    addEventListener('scroll', close, true);
    addEventListener('resize', close);
    return () => {
      removeEventListener('pointerdown', onDown, true);
      removeEventListener('keydown', onKey);
      removeEventListener('scroll', close, true);
      removeEventListener('resize', close);
    };
  }, [menu, subOpen]);

  const commit = (next: DashPanel[]) => {
    setPanels(next);
    updateSettings({ dashboardPanels: clonePanels(next) });
  };

  const patchPanel = (id: string, patch: Partial<DashPanel>) => {
    commit(panelsRef.current.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const beginDrag = (e: PointerEvent, id: string, mode: 'move' | 'resize') => {
    if (!wide || boardW <= 0 || e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const source = panelsRef.current.find((p) => p.id === id);
    if (!source) return;
    const origin = source.rect;
    const stepX = colWidth(boardW) + DASH_GAP;
    const stepY = DASH_ROW + DASH_GAP;
    let next: DashPanel[] = panelsRef.current;
    let moved = false;
    const others = () => next.filter((p) => p.id !== id).map((p) => p.rect);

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
      const current = next.find((p) => p.id === id)?.rect;
      if (!current || (rect.x === current.x && rect.y === current.y && rect.w === current.w && rect.h === current.h)) return;
      // 不与其它块重叠：拖到障碍边缘就停住。
      if (others().some((r) => overlaps(rect, r))) return;
      next = next.map((p) => (p.id === id ? { ...p, rect } : p));
      moved = true;
      setPanels(next);
    };
    const finish = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', finish);
      removeEventListener('pointercancel', finish);
      document.body.classList.remove('dash-dragging');
      // 只把用户真正改过的布局落盘；组件重渲染会让 panelsRef 指向新数组，不能靠引用比较。
      if (moved) updateSettings({ dashboardPanels: clonePanels(next) });
    };
    document.body.classList.add('dash-dragging');
    addEventListener('pointermove', move);
    addEventListener('pointerup', finish);
    addEventListener('pointercancel', finish);
  };

  const nudge = (e: KeyboardEvent, id: string) => {
    const step = e.key === 'ArrowLeft' ? [-1, 0] : e.key === 'ArrowRight' ? [1, 0]
      : e.key === 'ArrowUp' ? [0, -1] : e.key === 'ArrowDown' ? [0, 1] : null;
    if (!step || !wide || boardW <= 0) return;
    e.preventDefault();
    const current = panelsRef.current.find((p) => p.id === id);
    if (!current) return;
    const rect = current.rect;
    const resize = e.shiftKey;
    const target: PanelRect = resize
      ? {
          ...rect,
          w: clamp(rect.w + step[0]!, DASHBOARD_MIN_W, DASHBOARD_COLS - rect.x),
          h: Math.max(DASHBOARD_MIN_H, rect.h + step[1]!),
        }
      : {
          ...rect,
          x: clamp(rect.x + step[0]!, 0, DASHBOARD_COLS - rect.w),
          y: Math.max(0, rect.y + step[1]!),
        };
    if (panelsRef.current.some((p) => p.id !== id && overlaps(target, p.rect))) return;
    patchPanel(id, { rect: target });
  };

  const addPanel = (kind: PanelKind) => {
    setMenu(null);
    const current = panelsRef.current;
    if (kind === 'tuning' && hasKind(current, 'tuning')) return;
    const size = kind === 'curves' ? { w: 6, h: 12 } : { w: 5, h: 18 };
    commit([...current, {
      id: newPanelId(kind),
      kind,
      rect: nextFreeRect(current, size.w, size.h),
      pinned: false,
      series: newCurvesConfig(),
    }]);
  };

  const removePanel = (id: string) => {
    setMenu(null);
    commit(panelsRef.current.filter((p) => p.id !== id));
  };

  // 重置只负责恢复默认板块与位置：已存在的块保留自己的曲线选择与固定状态。
  const resetLayout = () => {
    const previous = new Map(panelsRef.current.map((p) => [p.id, p]));
    commit(clonePanels(DEFAULT_DASHBOARD_PANELS).map((panel) => {
      const old = previous.get(panel.id);
      return old ? { ...panel, series: { error: old.series.error, fields: [...old.series.fields] }, pinned: old.pinned } : panel;
    }));
  };

  const grip = (panel: DashPanel) => (
    <button type="button" class="dash-grab" title={S.telemetry.dragTitle} aria-label={S.telemetry.dragPanel(PANEL_TITLE[panel.kind])}
      onPointerDown={(e) => beginDrag(e, panel.id, 'move')} onKeyDown={(e) => nudge(e, panel.id)}>
      <IconGrip />
    </button>
  );

  const items = panels.map((panel) => {
    const pin = { pinned: panel.pinned, onChange: (value: boolean) => patchPanel(panel.id, { pinned: value }) };
    return (
      <div class="dash-item" data-panel={panel.kind} data-id={panel.id} key={panel.id}
        style={wide ? panelStyle(panel.rect, boardW) : undefined}>
        {panel.kind === 'tuning'
          ? <TuningPanel grab={wide ? grip(panel) : null} pin={pin} />
          : <CurvesPanel grab={wide ? grip(panel) : null} pin={pin} series={panel.series}
              onSeriesChange={(series) => patchPanel(panel.id, { series })} />}
        {wide && boardW > 0 && (
          <button type="button" class="dash-resize" aria-label={S.telemetry.resizePanel(PANEL_TITLE[panel.kind])}
            onPointerDown={(e) => beginDrag(e, panel.id, 'resize')} onKeyDown={(e) => nudge(e, panel.id)} />
        )}
      </div>
    );
  });

  const openMenu = (e: MouseEvent) => {
    // 输入框保留浏览器原生菜单（粘贴、清空等）
    if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
    e.preventDefault();
    const el = e.target instanceof Element ? e.target.closest('[data-id]') : null;
    const id = el?.getAttribute('data-id') ?? null;
    const x = Math.min(e.clientX, globalThis.innerWidth - CONTEXT_MENU_W - 8);
    const y = Math.min(e.clientY, globalThis.innerHeight - 96);
    setSubOpen(false);
    setMenu({ x: Math.max(8, x), y: Math.max(8, y), id });
  };

  const canAddTuning = !hasKind(panels, 'tuning');

  return (
    <div class="debug" onContextMenu={openMenu}>
      <div class="debug-inner">
        <header class="debug-head">
          <div class="debug-title">
            <h1>{S.telemetry.title}</h1>
            <p class="muted">{S.telemetry.hint}</p>
            <p class="muted">{wide ? S.telemetry.layoutHint : S.telemetry.pinHint}</p>
            <p class="muted">{S.telemetry.contextHint}</p>
          </div>
          <div class="debug-state">
            <span class="chip">{S.run.phase[phase] ?? phase}</span>
            <span class="muted">{opMode?.activeName ?? S.run.noActive}</span>
            <button type="button" class="link" onClick={resetLayout}>{S.telemetry.resetLayout}</button>
          </div>
        </header>
        {!connected && <div class="banner">{S.telemetry.notConnected} <button class="link" onClick={openConnectionDialog}>{S.connection.settings}</button></div>}
        <div class={wide ? 'dash-board' : 'dash-stack'} ref={boardRef}
          style={wide ? { height: `${boardHeight(panels)}px` } : undefined}>
          {items}
          {panels.length === 0 && (
            <div class="dash-empty">
              <strong>{S.telemetry.emptyBoard}</strong>
              <span class="muted">{S.telemetry.emptyBoardHint}</span>
            </div>
          )}
        </div>
        {menu && (
          <div class="ctx-menu" role="menu" aria-label={S.telemetry.menuBlock}
            style={{ left: `${menu.x}px`, top: `${menu.y}px`, minWidth: `${CONTEXT_MENU_W}px` }}>
            {menu.id && (
              <>
                <button type="button" role="menuitem" class="menu-item danger" onClick={() => removePanel(menu.id!)}>
                  <span class="menu-icon"><IconTrash /></span>
                  <span class="menu-text">{S.telemetry.menuDelete}</span>
                </button>
                <hr class="menu-sep" />
              </>
            )}
            <button type="button" role="menuitem" class="menu-item" onClick={() => addPanel('curves')}>
              <span class="menu-icon"><IconPlus /></span>
              <span class="menu-text">{S.telemetry.menuAddCurves}</span>
            </button>
            {/* 参数类板块走二级菜单：以后再加别的参数块就挂在这里 */}
            <div class="ctx-group" onPointerEnter={() => setSubOpen(true)} onPointerLeave={() => setSubOpen(false)}>
              <button type="button" role="menuitem" class="menu-item has-sub" aria-haspopup="menu" aria-expanded={subOpen}
                onClick={() => setSubOpen(true)}
                onKeyDown={(e) => { if (e.key === 'ArrowRight') { e.preventDefault(); setSubOpen(true); } }}>
                <span class="menu-icon"><IconPlus /></span>
                <span class="menu-text">{S.telemetry.menuAddParams}</span>
                <span class="menu-chevron"><IconChevron /></span>
              </button>
              {subOpen && (
                <div class={`ctx-submenu${menu.x + CONTEXT_MENU_W * 2 > globalThis.innerWidth ? ' flip' : ''}`} role="menu" aria-label={S.telemetry.menuParamsGroup}>
                  <button type="button" role="menuitem" class="menu-item" disabled={!canAddTuning} onClick={() => addPanel('tuning')}>
                    <span class="menu-icon"><IconPlus /></span>
                    <span class="menu-text">{S.telemetry.menuAddTuning}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
        {routeName && <div class="debug-route muted">{S.telemetry.reference(routeName)}</div>}
      </div>
    </div>
  );
}
