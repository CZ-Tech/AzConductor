/** “展示到运行页”勾选：把遥测与调试页的某个板块同时固定到运行页右侧。 */
import { settings, updateSettings, type RunPanel } from '../../state/settings';
import { S } from '../strings';

export function PinToRun({ panel }: { panel: RunPanel }) {
  return (
    <label class="pin-run">
      <input type="checkbox" checked={settings.value.runPanels[panel]}
        onChange={(e) => updateSettings({ runPanels: { ...settings.value.runPanels, [panel]: e.currentTarget.checked } })} />
      <span>{S.telemetry.pinToRun}</span>
    </label>
  );
}
