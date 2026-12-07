/** 运行页与遥测页共用的参考路径加载、执行路径保留逻辑。 */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ControlNode } from '../core/node';
import { decodeRobotRoute } from '../core/wire';
import { connState, getConnection } from '../state/session';
import { describeApiError } from '../net/transport';

/** 按名称加载地图当前使用的参考路径。 */
export function useReferenceRoute(name: string, revision: number): { nodes: ControlNode[] | null; error: string | null } {
  const [nodes, setNodes] = useState<ControlNode[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setNodes(null);
    setError(null);
    const c = getConnection();
    if (!name || !c || connState.value.kind !== 'connected') return;
    void (async () => {
      const r = await c.api.getRoute(name);
      if (cancelled) return;
      if (!r.ok) { setError(describeApiError(r.error)); return; }
      try {
        setNodes(decodeRobotRoute(JSON.parse(r.value.json)));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { cancelled = true; };
  }, [name, revision, connState.value.kind]);
  return { nodes, error };
}

/** 执行结束可能先于 OpMode STOPPED 到达；只在新一轮开始时清除上一轮路径。 */
export function useRetainedSubject(subject: string | null, running: boolean, requestId: number | undefined) {
  const [retained, setRetained] = useState<string | null>(null);
  const previous = useRef({ running, requestId });
  useLayoutEffect(() => {
    const prev = previous.current;
    previous.current = { running, requestId };
    if (subject) setRetained(subject);
    else if (running && (!prev.running || requestId !== prev.requestId)) setRetained(null);
  }, [running, requestId, subject]);
  return [retained, () => setRetained(null)] as const;
}
