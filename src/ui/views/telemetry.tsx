import { connData, connState } from '../../state/session';
import { referenceName } from '../diagnostics';
import { TuningPanel } from '../components/tuningPanel';
import { TelemetryPanel } from '../components/telemetryPanel';
import { ErrorChart } from '../components/errorChart';
import { openConnectionDialog } from '../components/connection';
import { S } from '../strings';

export function TelemetryView() {
  const st = connState.value;
  const data = connData.value;
  const opMode = data?.opMode ?? null;
  const connected = st.kind === 'connected';
  const phase = opMode?.phase ?? 'STOPPED';
  const routeName = referenceName.value;

  return (
    <div class="debug">
      <div class="debug-inner">
        <header class="debug-head">
          <div class="debug-title">
            <h1>{S.telemetry.title}</h1>
            <p class="muted">{S.telemetry.hint}</p>
            <p class="muted">{S.telemetry.pinHint}</p>
          </div>
          <div class="debug-state">
            <span class="chip">{S.run.phase[phase] ?? phase}</span>
            <span class="muted">{opMode?.activeName ?? S.run.noActive}</span>
          </div>
        </header>
        {!connected && <div class="banner">{S.telemetry.notConnected} <button class="link" onClick={openConnectionDialog}>{S.connection.settings}</button></div>}
        <div class="debug-grid">
          <div class="debug-col">
            <TuningPanel pinnable />
          </div>
          <div class="debug-col">
            <div class="debug-chart"><ErrorChart pinnable /></div>
            <div class="debug-route muted">{routeName ? S.telemetry.reference(routeName) : S.telemetry.noReference}</div>
            <TelemetryPanel pinnable />
          </div>
        </div>
      </div>
    </div>
  );
}
