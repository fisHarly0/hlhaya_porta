import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDepthInjections } from '@hlhaya-porta/contracts';
import { makeRequest } from '../dist/request.js';

test('035 四大协议 @Depth N 槽位精确保留（depth-inj- 前缀不抽离至顶部 system）', () => {
  const baseMessages = [
    {
      id: 'm1',
      ordinal: 1,
      role: 'user',
      commitState: 'committed',
      createdAt: '2026-12-09T00:00:00.000Z',
      parts: [{ type: 'text', text: 'First user line' }],
    },
    {
      id: 'm2',
      ordinal: 2,
      role: 'assistant',
      commitState: 'committed',
      createdAt: '2026-12-09T00:00:01.000Z',
      parts: [{ type: 'text', text: 'Assistant reply' }],
    },
    {
      id: 'm3',
      ordinal: 3,
      role: 'user',
      commitState: 'committed',
      createdAt: '2026-12-09T00:00:02.000Z',
      parts: [{ type: 'text', text: 'Latest user turn' }],
    },
  ];

  const injected = applyDepthInjections(
    baseMessages,
    [
      { role: 'system', depth: 1, content: 'DEPTH_1_ANCHOR' },
      { role: 'system', depth: 0, content: 'DEPTH_0_NOTE' },
      { role: 'user', depth: 99, content: 'DEPTH_TOP_CLAMPED' },
    ],
    '林雾轻声答道：',
  );

  // 原数组不被修改
  assert.equal(baseMessages.length, 3);
  assert.deepEqual(
    injected.map((m) => [m.id, m.role, m.parts[0].text]),
    [
      ['depth-inj-2', 'user', 'DEPTH_TOP_CLAMPED'],
      ['m1', 'user', 'First user line'],
      ['m2', 'assistant', 'Assistant reply'],
      ['depth-inj-0', 'system', 'DEPTH_1_ANCHOR'],
      ['m3', 'user', 'Latest user turn'],
      ['depth-inj-1', 'system', 'DEPTH_0_NOTE'],
      ['depth-inj-prefill', 'user', '[回复起始引导]\n请自然承接以下开头展开：林雾轻声答道：'],
    ],
  );

  const reqBase = {
    requestId: 'req-depth-1',
    model: 'gpt-5.4',
    staticSystemPrefix: 'TOP_STATIC_SYSTEM',
    messages: injected,
  };
  const baseChannel = {
    id: 'ch1',
    name: 'Test',
    baseUrl: 'https://relay.example.com',
    credentialRef: 'switchboard/ch1',
    enabled: true,
    priority: 1,
  };

  const chatBody = JSON.parse(makeRequest({ ...baseChannel, protocol: 'openai-chat' }, reqBase, 'gpt-5.4', 'k').body);
  assert.equal(chatBody.messages[0].role, 'system');
  assert.equal(chatBody.messages[0].content, 'TOP_STATIC_SYSTEM');
  assert.deepEqual(
    chatBody.messages.slice(1).map((m) => [m.role, m.content]),
    [
      ['user', 'DEPTH_TOP_CLAMPED'],
      ['user', 'First user line'],
      ['assistant', 'Assistant reply'],
      ['system', 'DEPTH_1_ANCHOR'],
      ['user', 'Latest user turn'],
      ['system', 'DEPTH_0_NOTE'],
      ['user', '[回复起始引导]\n请自然承接以下开头展开：林雾轻声答道：'],
    ],
  );

  const respBody = JSON.parse(makeRequest({ ...baseChannel, protocol: 'openai-responses' }, reqBase, 'gpt-5.4', 'k').body);
  assert.equal(respBody.instructions, 'TOP_STATIC_SYSTEM');
  assert.deepEqual(
    respBody.input.map((m) => [m.role, m.content]),
    [
      ['user', 'DEPTH_TOP_CLAMPED'],
      ['user', 'First user line'],
      ['assistant', 'Assistant reply'],
      ['system', 'DEPTH_1_ANCHOR'],
      ['user', 'Latest user turn'],
      ['system', 'DEPTH_0_NOTE'],
      ['user', '[回复起始引导]\n请自然承接以下开头展开：林雾轻声答道：'],
    ],
  );

  const anthBody = JSON.parse(makeRequest({ ...baseChannel, protocol: 'anthropic-messages' }, reqBase, 'claude', 'k').body);
  assert.equal(anthBody.system, 'TOP_STATIC_SYSTEM');
  assert.deepEqual(
    anthBody.messages.map((m) => [m.role, m.content[0].text]),
    [
      ['user', 'DEPTH_TOP_CLAMPED'],
      ['user', 'First user line'],
      ['assistant', 'Assistant reply'],
      ['user', 'DEPTH_1_ANCHOR'],
      ['user', 'Latest user turn'],
      ['user', 'DEPTH_0_NOTE'],
      ['user', '[回复起始引导]\n请自然承接以下开头展开：林雾轻声答道：'],
    ],
  );

  const gemBody = JSON.parse(makeRequest({ ...baseChannel, protocol: 'gemini-native' }, reqBase, 'gemini-2.5-pro', 'k').body);
  assert.equal(gemBody.systemInstruction.parts[0].text, 'TOP_STATIC_SYSTEM');
  assert.deepEqual(
    gemBody.contents.map((m) => [m.role, m.parts[0].text]),
    [
      ['user', 'DEPTH_TOP_CLAMPED'],
      ['user', 'First user line'],
      ['model', 'Assistant reply'],
      ['user', 'DEPTH_1_ANCHOR'],
      ['user', 'Latest user turn'],
      ['user', 'DEPTH_0_NOTE'],
      ['user', '[回复起始引导]\n请自然承接以下开头展开：林雾轻声答道：'],
    ],
  );
});
