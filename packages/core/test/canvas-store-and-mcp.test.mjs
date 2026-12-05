import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup } from '../../cli/test/mcp-fixture.mjs';
import { fitMediaNodeSize } from '../dist/canvas-ops.js';

test('028 Core + MCP：13 类画布原子操作、inverseOps 逆序还原、409 乐观锁冲突、工作区隔离与 MCP 实时写入', async (t) => {
  const f = await setup(t);
  const trusted = await f.connect(f.personal);
  const customer = await f.connect(f.customer);

  // 1. fitMediaNodeSize 比例缩放校验
  const wide = fitMediaNodeSize(1920, 1080);
  assert.equal(wide.width, 420);
  assert.equal(wide.height, 236);
  const fallback = fitMediaNodeSize(0, 0);
  assert.deepEqual(fallback, { width: 320, height: 240 });

  // 2. 通过官方 MCP SDK 调用 porta_canvas_read / porta_canvas_apply
  const initRead = await trusted.invoke('canvas_read', { summaryOnly: true });
  assert.equal(initRead.revision, 1);
  assert.deepEqual(initRead.nodes, []);

  const addRes = await trusted.invoke('canvas_apply', {
    baseRevision: 1,
    opBatchId: 'batch-' + randomUUID(),
    ops: [
      {
        type: 'add_node',
        node: {
          id: 'n-txt-1',
          kind: 'text-card',
          x: 100,
          y: 120,
          width: 240,
          height: 140,
          zIndex: 1,
          label: '江南水墨提示词',
          data: { text: '烟雨江南乌篷船' },
        },
      },
      {
        type: 'add_node',
        node: {
          id: 'n-gen-1',
          kind: 'generator-card',
          x: 420,
          y: 120,
          width: 280,
          height: 180,
          zIndex: 2,
          label: '生图节点',
          data: { mediaKind: 'image', prompt: '8k 水墨质感' },
        },
      },
      {
        type: 'connect_edge',
        edge: {
          id: 'e-1',
          sourceNodeId: 'n-txt-1',
          sourcePort: 'prompt',
          targetNodeId: 'n-gen-1',
          targetPort: 'prompt',
        },
      },
    ],
  });
  assert.equal(addRes.revision, 2);
  assert.equal(addRes.canvas.nodes.length, 2);
  assert.equal(addRes.canvas.edges.length, 1);

  // 3. 客户隔离仓读取自己的画布必须为空（严禁串仓读取个人仓画布节点）
  const custRead = await customer.invoke('canvas_read', {});
  assert.equal(custRead.revision, 1);
  assert.deepEqual(custRead.nodes, []);

  // 4. 过期 baseRevision 乐观并发冲突（409 -> MCP 工具返回错误）
  const conflictRes = await trusted.invoke('canvas_apply', {
    baseRevision: 1,
    opBatchId: 'batch-conflict-' + randomUUID(),
    ops: [{ type: 'clear_canvas' }],
  });
  assert.ok(conflictRes.error || conflictRes.isError, '过期 baseRevision 必须拒绝覆盖');

  // 5. 测试其余原子操作（group_nodes / move_nodes 同步移动子卡 / align_nodes / z_order / resize_node / update_node_data / ungroup_nodes）
  const groupBatch = await trusted.invoke('canvas_apply', {
    baseRevision: 2,
    opBatchId: 'batch-grp-' + randomUUID(),
    ops: [
      { type: 'group_nodes', groupId: 'grp-1', nodeIds: ['n-txt-1', 'n-gen-1'], label: '第一幕组' },
    ],
  });
  assert.equal(groupBatch.revision, 3);
  const grpNode = groupBatch.canvas.nodes.find((n) => n.id === 'grp-1');
  assert.ok(grpNode);

  // 移动 group 节点 dx=+50, dy=+30 -> 子节点世界坐标自动平移 (+50, +30)
  const moveGrp = await trusted.invoke('canvas_apply', {
    baseRevision: 3,
    opBatchId: 'batch-mvgrp-' + randomUUID(),
    ops: [{ type: 'move_nodes', moves: [{ id: 'grp-1', x: grpNode.x + 50, y: grpNode.y + 30 }] }],
  });
  const movedTxt = moveGrp.canvas.nodes.find((n) => n.id === 'n-txt-1');
  assert.equal(movedTxt.x, 150);
  assert.equal(movedTxt.y, 150);

  // 执行 inverseOps 撤销上一步编组移动 -> 子节点精确回到 (100, 120)
  const undoMove = await trusted.invoke('canvas_apply', {
    opBatchId: 'batch-undo-' + randomUUID(),
    ops: moveGrp.inverseOps,
  });
  const restoredTxt = undoMove.canvas.nodes.find((n) => n.id === 'n-txt-1');
  assert.equal(restoredTxt.x, 100);
  assert.equal(restoredTxt.y, 120);

  // 测试 resize_node, update_node_data, align_nodes, z_order, set_viewport, ungroup_nodes, disconnect_edge, delete_nodes, clear_canvas
  const multiOps = await trusted.invoke('canvas_apply', {
    opBatchId: 'batch-multi-' + randomUUID(),
    ops: [
      { type: 'resize_node', id: 'n-txt-1', width: 300, height: 160 },
      { type: 'update_node_data', id: 'n-txt-1', label: '修订提示词', patch: { note: 'v2' } },
      { type: 'align_nodes', nodeIds: ['n-txt-1', 'n-gen-1'], mode: 'top' },
      { type: 'z_order', nodeIds: ['n-txt-1'], action: 'front' },
      { type: 'set_viewport', viewport: { panX: 40, panY: 30, zoom: 1.25 } },
      { type: 'ungroup_nodes', groupId: 'grp-1' },
      { type: 'disconnect_edge', edgeId: 'e-1' },
      { type: 'delete_nodes', nodeIds: ['n-gen-1'] },
    ],
  });
  assert.equal(multiOps.canvas.nodes.length, 1);
  assert.equal(multiOps.canvas.edges.length, 0);
  assert.equal(multiOps.canvas.nodes[0].width, 300);
  assert.equal(multiOps.canvas.viewport.zoom, 1.25);

  const cleared = await trusted.invoke('canvas_apply', {
    opBatchId: 'batch-clear-' + randomUUID(),
    ops: [{ type: 'clear_canvas' }],
  });
  assert.equal(cleared.canvas.nodes.length, 0);
  const restoredFromClear = await trusted.invoke('canvas_apply', {
    opBatchId: 'batch-unclear-' + randomUUID(),
    ops: cleared.inverseOps,
  });
  assert.equal(restoredFromClear.canvas.nodes.length, 1);

  // 6. 回归校验：locked 节点 add_node 逆操作、空编组 ungroup_nodes 逆操作与 group align_nodes 子卡联动逆操作
  const edgeCases = await trusted.invoke('canvas_apply', {
    opBatchId: 'batch-edge-' + randomUUID(),
    ops: [
      {
        type: 'add_node',
        node: {
          id: 'n-locked-1',
          kind: 'text-card',
          x: 300,
          y: 200,
          width: 200,
          height: 120,
          zIndex: 5,
          locked: true,
          label: '锁定卡片',
          data: { text: 'locked' },
        },
      },
      {
        type: 'add_node',
        node: {
          id: 'grp-empty',
          kind: 'group',
          x: 600,
          y: 200,
          width: 320,
          height: 240,
          zIndex: 9,
          label: '空编组',
          data: { customColor: 'ink' },
        },
      },
    ],
  });
  assert.equal(edgeCases.canvas.nodes.length, 3);

  const ungroupEmpty = await trusted.invoke('canvas_apply', {
    opBatchId: 'batch-ungroup-empty-' + randomUUID(),
    ops: [{ type: 'ungroup_nodes', groupId: 'grp-empty' }],
  });
  assert.equal(ungroupEmpty.canvas.nodes.some((n) => n.id === 'grp-empty'), false);

  const undoUngroupEmpty = await trusted.invoke('canvas_apply', {
    opBatchId: 'batch-undo-ungroup-empty-' + randomUUID(),
    ops: ungroupEmpty.inverseOps,
  });
  const restoredEmptyGrp = undoUngroupEmpty.canvas.nodes.find((n) => n.id === 'grp-empty');
  assert.ok(restoredEmptyGrp);
  assert.equal(restoredEmptyGrp.zIndex, 9);
  assert.deepEqual(restoredEmptyGrp.data, { customColor: 'ink' });

  const undoLockedAdd = await trusted.invoke('canvas_apply', {
    opBatchId: 'batch-undo-locked-' + randomUUID(),
    ops: edgeCases.inverseOps,
  });
  assert.equal(undoLockedAdd.canvas.nodes.some((n) => n.id === 'n-locked-1'), false);

  // 7. 校验 GET /api/studio/canvas/stream SSE 连接保持存活并实时推送 canvas.updated（不触发 ERR_HTTP_HEADERS_SENT）
  const abortCtl = new AbortController();
  const sseRes = await fetch(
    f.daemon.url + '/api/studio/canvas/stream?sessionId=' + encodeURIComponent(f.one),
    {
      headers: { Accept: 'text/event-stream', 'X-Porta-Token': f.token },
      signal: abortCtl.signal,
    },
  );
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  const firstChunk = decoder.decode((await reader.read()).value);
  assert.match(firstChunk, /canvas\.snapshot/);

  const liveUpdatePromise = reader.read().then((part) => decoder.decode(part.value));
  await trusted.invoke('canvas_apply', {
    opBatchId: 'batch-sse-live-' + randomUUID(),
    ops: [{ type: 'set_viewport', viewport: { panX: 12, panY: 34, zoom: 1.5 } }],
  });
  const secondChunk = await liveUpdatePromise;
  assert.match(secondChunk, /canvas\.updated/);
  abortCtl.abort();
  await reader.cancel().catch(() => {});
});
