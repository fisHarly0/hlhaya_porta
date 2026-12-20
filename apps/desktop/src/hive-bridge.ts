import { z } from 'zod';
import {
  createHiveRoomInput,
  createHiveTaskInput,
  runHiveRoundInput,
  updateHiveTaskInput,
} from '@hlhaya-porta/core';
import type { startHost } from './host.js';

type Bind = <T extends unknown[]>(
  name: string,
  args: z.ZodType<T>,
  action: (...values: NoInfer<T>) => unknown,
) => void;

const id = z.uuid();

export function installHiveBridge(
  bind: Bind,
  host: Awaited<ReturnType<typeof startHost>>,
) {
  bind('hiveList', z.tuple([]), () => host.api('/api/hive/rooms'));
  bind('hiveCreate', z.tuple([createHiveRoomInput]), (payload) =>
    host.api('/api/hive/rooms', payload),
  );
  bind('hiveGet', z.tuple([id]), (roomId) => host.api('/api/hive/rooms/' + roomId));
  bind('hiveDelete', z.tuple([id]), (roomId) =>
    host.api('/api/hive/rooms/' + roomId + '/delete', {}),
  );
  bind('hiveRunRound', z.tuple([id, runHiveRoundInput]), (roomId, payload) =>
    host.api('/api/hive/rooms/' + roomId + '/rounds', payload),
  );
  bind('hiveCancelRound', z.tuple([id]), (roomId) =>
    host.api('/api/hive/rooms/' + roomId + '/cancel', {}),
  );
  bind('hiveCreateTask', z.tuple([id, createHiveTaskInput]), (roomId, payload) =>
    host.api('/api/hive/rooms/' + roomId + '/tasks', payload),
  );
  bind('hiveUpdateTask', z.tuple([id, id, updateHiveTaskInput]), (roomId, taskId, payload) =>
    host.api('/api/hive/rooms/' + roomId + '/tasks/' + taskId, payload),
  );
  bind('hiveExecuteTask', z.tuple([id, id]), (roomId, taskId) =>
    host.api('/api/hive/rooms/' + roomId + '/tasks/' + taskId + '/execute', {}),
  );
}
