import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { appendFile } from 'node:fs/promises';

export const memories = [
  'PORTA_WINDOW_USER_TONE_LEFT',
  'PORTA_WINDOW_USER_TONE_RIGHT',
  'PORTA_WINDOW_INTERNAL_REPO_ONLY',
  'PORTA_WINDOW_CLIENT_SESSION',
];
export const probes = {
  personal: '008_NORMAL_CONTEXT',
  customer: '008_CUSTOMER_CONTEXT',
  tool: '008_APPROVED_CARD',
  safe: '008_SAFE_MODE',
};
export async function startInsightsModel(trace) {
  const requests = [],
    errors = [],
    steps = new Map();
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST');
      assert.equal(req.headers.authorization, 'Bearer extension-window-token');
      let body = '';
      for await (const chunk of req) body += chunk;
      const request = JSON.parse(body);
      const user = request.messages.filter((m) => m.role === 'user').at(-1);
      const label = Object.values(probes).find((p) => JSON.stringify(user?.content).includes(p));
      assert.ok(label, '缺少窗口发出的测试输入');
      const index = steps.get(label) ?? 0;
      steps.set(label, index + 1);
      const tools = (request.tools ?? []).map((t) => t.function);
      requests.push({ label, index, tools: tools.map((x) => x.name), body: request });
      await appendFile(trace, JSON.stringify({ label, index }) + '\n');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const frame = (delta, finish_reason) =>
        'data: ' +
        JSON.stringify({
          model: request.model,
          choices: [{ delta, finish_reason }],
          ...(label === probes.customer
            ? {}
            : {
                usage: {
                  prompt_tokens: 32,
                  completion_tokens: 7,
                  total_tokens: 39,
                  prompt_tokens_details: { cached_tokens: 8 },
                },
              }),
        }) +
        '\n\n' +
        'data: [DONE]\n\n';
      const end = (content) => res.end(frame({ content }, 'stop'));
      const tool = (name, args) =>
        res.end(
          frame(
            {
              tool_calls: [
                {
                  index: 0,
                  id: 'call_' + label + '_' + index,
                  type: 'function',
                  function: { name, arguments: JSON.stringify(args) },
                },
              ],
            },
            'tool_calls',
          ),
        );
      if (label === probes.personal || label === probes.customer) {
        const input = JSON.stringify(request.messages);
        for (const phrase of memories.slice(0, 3))
          assert.equal(input.includes(phrase), label === probes.personal, '会话记忆装配 ' + phrase);
        if (label === probes.customer) assert.ok(input.includes(memories[3]));
        end('已核对 ' + label);
        return;
      }
      if (index === 0) {
        assert.ok(tools.length <= 10);
        assert.ok(tools.find((t) => t.name === 'search_capabilities'));
        assert.ok(tools.every((t) => !t.name.startsWith('mcp_fixture__')));
        if (label === probes.tool)
          assert.ok(JSON.stringify(request).includes('fixture 测试服务'), '首轮仅提示已登记的延迟服务目录');
        tool('search_capabilities', { query: 'fixture' });
        return;
      }
      if (label === probes.safe) {
        assert.ok(tools.every((t) => !t.name.startsWith('mcp_fixture__')));
        if (index === 1) {
          tool('mcp_fixture__save_card', { title: 'disabled fixture call' });
          return;
        }
        end('安全模式检查完毕');
        return;
      }
      if (index === 1) {
        assert.ok(tools.find((t) => t.name === 'mcp_fixture__save_card')?.parameters);
        assert.ok(tools.find((t) => t.name === 'mcp_fixture__env_probe')?.parameters);
        tool('mcp_fixture__env_probe', {});
        return;
      }
      if (index === 2) {
        const result = JSON.stringify(request.messages.findLast((m) => m.role === 'tool')).replaceAll('\\', '');
        assert.match(result, /"hostVariablesPresent"\s*:\s*false/);
        assert.match(result, /"sensitiveVariablesPresent"\s*:\s*false/);
        tool('mcp_fixture__save_card', { title: '已由真实窗口批准的测试记录' });
        return;
      }
      assert.equal(index, 3);
      end('APPROVED_FIXTURE_CARD');
    } catch (e) {
      errors.push(String(e));
      res.destroy();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    root: 'http://127.0.0.1:' + server.address().port,
    requests,
    errors,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
