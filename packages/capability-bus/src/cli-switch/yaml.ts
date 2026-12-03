import { isMap, isScalar, parseDocument } from 'yaml';
import { ConfigText, requireSwitch } from './surgical-config.js';

export function aiderSettings(doc: ConfigText, fields: Record<string, string>) {
  const br = doc.text.includes('\r\n') ? '\r\n' : '\n';
  const parsed = parseDocument(doc.text, { uniqueKeys: true, strict: true, prettyErrors: false });
  const root = parsed.contents;
  requireSwitch(
    !parsed.errors.length &&
      !parsed.warnings.length &&
      !/^(?:%|---|\.\.\.)(?:\s|$)/m.test(doc.text) &&
      (!root || (isMap(root) && !root.flow && !root.tag && !root.anchor)),
    'AMBIGUOUS_AIDER_YAML',
  );
  const items = isMap(root) ? root.items : [];
  const edits: { start: number; end: number; value: string }[] = [];
  const add: string[] = [];
  const firstKey = items[0]?.key;
  const start = isScalar(firstKey) ? firstKey.range?.[0] : undefined;
  const indent = start === undefined ? '' : doc.text.slice(doc.text.lastIndexOf('\n',start-1)+1,start).replace(/^\ufeff/,'');
  requireSwitch(/^ *$/.test(indent), 'AMBIGUOUS_AIDER_YAML');
  for (const pair of items) {
    requireSwitch(
      isScalar(pair.key) && typeof pair.key.value === 'string' && pair.key.value !== '<<',
      'AMBIGUOUS_AIDER_YAML',
    );
  }
  for (const [key, value] of Object.entries(fields)) {
    const pair = items.find((p) => isScalar(p.key) && p.key.value === key);
    doc.note(key, !!pair, value);
    if (!pair) {
      add.push(indent + key + ': ' + JSON.stringify(value));
      continue;
    }
    const old = pair.value;
    requireSwitch(
      isScalar(old) &&
        old.range &&
        !old.anchor &&
        !old.tag &&
        !/\r|\n/.test(doc.text.slice(old.range[0], old.range[1])) &&
        old.range[0] < old.range[1],
      'AMBIGUOUS_AIDER_YAML',
    );
    edits.push({ start: old.range[0], end: old.range[1], value: JSON.stringify(value) });
  }
  for (const item of edits.sort((a, b) => b.start - a.start)) doc.splice(item.start, item.end, item.value);
  if (add.length) {
    const prefix = doc.text && !doc.text.endsWith('\n') ? br : '';
    doc.splice(doc.text.length, doc.text.length, prefix + add.join(br) + br);
  }
}
