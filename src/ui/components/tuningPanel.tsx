/**
 * 固件参数表：全部字段直接展开，不再需要折叠。
 * 字段由机器人通过 @AutoConfig 反射导出（组名、顺序、类型都来自固件），
 * 值只写入机器人运行内存，AzConductor 不持久化任何一项。
 */
import { connState } from '../../state/session';
import type { TuningField } from '../../net/models';
import { applyTuning, setTuningDraft, tuningBusy, tuningDraft, tuningMessage, tuningSnapshot } from '../diagnostics';
import { PinToRun } from './pinToRun';
import { S } from '../strings';
import type { ComponentChildren } from 'preact';

function FieldRow({ field }: { field: TuningField }) {
  const draft = tuningDraft.value;
  const value = draft[field.name] ?? String(field.value);
  const changed = field.name in draft;
  switch (field.type) {
    case 'boolean':
      return (
        <label class="tuning-field">
          <span class="tuning-field-name">{field.name}</span>
          <input type="checkbox" checked={value === 'true'}
            onChange={(e) => setTuningDraft(field.name, String(e.currentTarget.checked))}/>
          <small class="muted">源码：{String(field.defaultValue)}{changed ? ' · 已编辑' : ''}</small>
        </label>
      );
    case 'enum':
      return (
        <label class="tuning-field">
          <span class="tuning-field-name">{field.name}</span>
          <select value={value} onChange={(e) => setTuningDraft(field.name, e.currentTarget.value)}>
            {(field.options ?? []).map((v) => <option value={v} key={v}>{v}</option>)}
          </select>
          <small class="muted">源码：{String(field.defaultValue)}{changed ? ' · 已编辑' : ''}</small>
        </label>
      );
    case 'String':
      return (
        <label class="tuning-field">
          <span class="tuning-field-name">{field.name}</span>
          <input type="text" value={value} onInput={(e) => setTuningDraft(field.name, e.currentTarget.value)}/>
          <small class="muted">源码：{String(field.defaultValue)}{changed ? ' · 已编辑' : ''}</small>
        </label>
      );
    default:
      return (
        <label class="tuning-field">
          <span class="tuning-field-name">{field.name}</span>
          <input type="number" step={field.type === 'int' || field.type === 'long' ? '1' : 'any'}
            value={value} onInput={(e) => setTuningDraft(field.name, e.currentTarget.value)}/>
          <small class="muted">源码：{String(field.defaultValue)}{changed ? ' · 已编辑' : ''}</small>
        </label>
      );
  }
}

export function TuningPanel({ pinnable = false, compact = false, grab }: { pinnable?: boolean; compact?: boolean; grab?: ComponentChildren }) {
  const connected = connState.value.kind === 'connected';
  const snapshot = tuningSnapshot.value;
  const busy = tuningBusy.value;
  const message = tuningMessage.value;
  const dirty = Object.keys(tuningDraft.value).length > 0;

  const groups = new Map<string, TuningField[]>();
  for (const field of snapshot?.fields ?? []) {
    const group = groups.get(field.group) ?? [];
    group.push(field);
    groups.set(field.group, group);
  }

  return (
    <section class="tuning-panel">
      <div class="run-chart-head tuning-head">
        <span class="panel-title">{grab}<strong>{S.telemetry.tuning.title}</strong></span>
        <span class="run-chart-meta">
          {snapshot && <span class="muted">{snapshot.fields.length} 项</span>}
          {pinnable && <PinToRun panel="tuning" />}
        </span>
      </div>
      <div class="tuning-content">
        {/* 运行页右栏放不下整段说明，这里只给紧凑版；完整说明留给“遥测与调试”页 */}
        {!compact && <p class="muted">{S.telemetry.tuning.hint}</p>}
        {!connected && <div class="muted">{S.telemetry.tuning.notConnected}</div>}
        {connected && message && <div class="banner">{message}</div>}
        {[...groups].map(([group, fields]) => (
          <fieldset class="tuning-group" key={group} disabled={busy}>
            <legend>{group}</legend>
            {fields.map((field) => <FieldRow key={field.name} field={field} />)}
          </fieldset>
        ))}
        {snapshot && <div class="tuning-actions">
          <button type="button" disabled={busy || !dirty} onClick={() => void applyTuning(false)}>应用修改</button>
          <button type="button" disabled={busy} onClick={() => void applyTuning(true)}>恢复源码默认值</button>
        </div>}
      </div>
    </section>
  );
}
