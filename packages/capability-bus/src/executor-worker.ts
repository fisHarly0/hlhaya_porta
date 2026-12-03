import { runProcess, type CheckProfile } from './process.js';

// This entry is only forked by the host. No HTTP, model, plugin or public IPC handler is installed here.
const controller = new AbortController();
let phase: 'idle' | 'ready' | 'asked' | 'running' | 'done' = 'idle';
let instance = '';
let executing = false;
function stop() {
  phase = 'done';
  controller.abort();
  if (!executing && process.connected) process.disconnect();
}
process.on('disconnect', stop);
process.on('message', async (raw: unknown) => {
  const m = raw as { type: string; instanceId: string; profile?: CheckProfile };
  if (!m || typeof m.type !== 'string') {
    stop();
    return;
  }
  if (m.type === 'stop') {
    stop();
    return;
  }
  if (phase === 'idle' && m.type === 'hello' && typeof m.instanceId === 'string') {
    phase = 'ready';
    instance = m.instanceId;
    process.send?.({
      type: 'ready',
      instanceId: instance,
      pid: process.pid,
      parentPid: process.ppid,
      startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
      root: process.cwd(),
    });
  } else if (phase === 'ready' && m.type === 'ask' && m.instanceId === instance) {
    phase = 'asked';
    process.send?.({ type: 'execute', instanceId: instance });
  } else if (phase === 'asked' && m.type === 'profile' && m.instanceId === instance && m.profile) {
    phase = 'running';
    executing = true;
    try {
      let pid = 0;
      const result = await runProcess(
        m.profile.program,
        m.profile.args,
        process.cwd(),
        controller.signal,
        65536,
        false,
        {
          onSpawn: (id) => {
            pid = id;
          },
        },
      );
      if (process.connected && !controller.signal.aborted)
        process.send?.({
          type: 'checked',
          instanceId: instance,
          result: {
            exitCode: result.code,
            summary:
              m.profile.label + ' · 退出码 ' + result.code + ' · 诊断 ' + result.bytes.length + ' 字节',
            pid,
          },
        });
    } catch (e) {
      if (process.connected && !controller.signal.aborted)
        process.send?.({ type: 'error', instanceId: instance, error: String(e) });
    } finally {
      executing = false;
      if (controller.signal.aborted) stop();
    }
  } else stop();
});
