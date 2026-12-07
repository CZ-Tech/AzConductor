/** “展示到运行页”勾选：把遥测与调试页的这块卡片同时固定到运行页右侧。 */
import { S } from '../strings';

export function PinToRun({ pinned, onChange }: { pinned: boolean; onChange: (value: boolean) => void }) {
  return (
    <label class="pin-run">
      <input type="checkbox" checked={pinned} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span>{S.telemetry.pinToRun}</span>
    </label>
  );
}

/** 面板统一的可选“外框”部件：拖动抓手与固定勾选。 */
export interface PanelChrome {
  grab?: import('preact').ComponentChildren;
  pin?: { pinned: boolean; onChange: (value: boolean) => void };
}
