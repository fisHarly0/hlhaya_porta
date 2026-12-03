import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';

const log = process.argv[2];
function record(event) {
  if (log) appendFileSync(log, JSON.stringify({ pid: process.pid, ...event }) + '\n');
}
const tools = [
  {
    name: 'env_probe',
    description: 'Inspect whether any protected environment names reached this process.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_cards',
    description: 'List local fixture cards.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'lookup_card',
    description: 'Look up a card by title.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string' } },
      required: ['title'],
      additionalProperties: false,
    },
  },
  {
    name: 'save_card',
    description: 'Save a local fixture card, with approval.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string' } },
      required: ['title'],
      additionalProperties: false,
    },
  },
];
const cards = [];
record({ event: 'started' });
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const frame = JSON.parse(line);
  if (frame.id === undefined) continue;
  let result;
  if (frame.method === 'initialize')
    result = {
      protocolVersion: '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name: 'extension-fixture', version: '1' },
    };
  else if (frame.method === 'tools/list') result = { tools };
  else if (frame.method === 'tools/call') {
    const { name, arguments: args } = frame.params;
    record({ event: 'call', name });
    let value;
    if (name === 'env_probe') {
      const envKeys = Object.keys(process.env);
      value = {
        hostVariablesPresent: envKeys.some((k) => /^HLHAYA_PORTA_/i.test(k)),
        sensitiveVariablesPresent: envKeys.some((k) =>
          /TOKEN|CREDENTIAL|PASSWORD|SECRET|API_KEY|NODE_OPTIONS/i.test(k),
        ),
      };
    } else if (name === 'save_card') {
      cards.push(args.title);
      value = { saved: args.title };
    } else if (name === 'lookup_card') value = { found: cards.includes(args.title) };
    else if (name === 'list_cards') value = { cards };
    else {
      process.stdout.write(
        JSON.stringify({ jsonrpc: '2.0', id: frame.id, error: { code: -32602, message: 'Unknown tool' } }) +
          '\n',
      );
      continue;
    }
    result = { content: [{ type: 'text', text: JSON.stringify(value) }] };
  } else {
    process.stdout.write(
      JSON.stringify({ jsonrpc: '2.0', id: frame.id, error: { code: -32601, message: 'Unknown method' } }) +
        '\n',
    );
    continue;
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result }) + '\n');
}
record({ event: 'closed' });
