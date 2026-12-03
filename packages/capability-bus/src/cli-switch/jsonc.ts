import { ConfigText, requireSwitch } from './surgical-config.js';

type Prop = { keyStart: number; keyEnd: number; colon: number; value: Node; comma?: number };
type Node = { start: number; end: number; properties?: Map<string, Prop> };
function tree(text: string): Node {
  const masked = text.replace(/"(?:\\[\s\S]|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (token) =>
    token.startsWith('/') ? token.replace(/[^\r\n]/g, ' ') : token,
  );
  let i = masked.charCodeAt(0) === 0xfeff ? 1 : 0;
  const white = () => {
    while (/[ \t\r\n]/.test(masked[i] ?? 'X')) i++;
  };
  function stringToken() {
    const m = /^"(?:\\[\s\S]|[^"\\])*"/.exec(masked.slice(i));
    requireSwitch(m, 'INVALID_JSONC');
    i += m[0].length;
    try {
      return JSON.parse(m[0]) as string;
    } catch {
      throw Error('INVALID_JSONC');
    }
  }
  function value(depth: number): Node {
    requireSwitch(depth <= 100, 'CLI_CONFIG_TOO_DEEP');
    white();
    const start = i;
    if (masked[i] === '{') {
      i++;
      white();
      const properties = new Map<string, Prop>();
      while (masked[i] !== '}') {
        const keyStart = i,
          key = stringToken(),
          keyEnd = i;
        white();
        const colon = i;
        requireSwitch(masked[i++] === ':' && !properties.has(key), 'AMBIGUOUS_JSONC');
        const prop: Prop = { keyStart, keyEnd, colon, value: value(depth + 1) };
        properties.set(key, prop);
        white();
        if (masked[i] !== ',') break;
        prop.comma = i++;
        white();
      }
      requireSwitch(masked[i++] === '}', 'INVALID_JSONC');
      return { start, end: i, properties };
    }
    if (masked[i] === '[') {
      i++;
      white();
      while (masked[i] !== ']') {
        value(depth + 1);
        white();
        if (masked[i] !== ',') break;
        i++;
        white();
      }
      requireSwitch(masked[i++] === ']', 'INVALID_JSONC');
    } else if (masked[i] === '"') {
      stringToken();
    } else {
      const m = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(masked.slice(i));
      requireSwitch(m, 'INVALID_JSONC');
      i += m[0].length;
    }
    return { start, end: i };
  }
  const root = value(0);
  white();
  requireSwitch(root.properties && i === text.length, 'INVALID_JSONC');
  return root;
}
export function jsonField(doc: ConfigText, keys: string[], next: unknown) {
  if (!doc.text.trim()) doc.splice(doc.text.length, doc.text.length, '{}');
  let obj = tree(doc.text);
  for (const [index, key] of keys.entries()) {
    const props = obj.properties;
    requireSwitch(props, 'CLI_FIELD_TYPE_CONFLICT');
    const prop = props.get(key),
      leaf = index === keys.length - 1;
    if (prop && !leaf) {
      obj = prop.value;
      continue;
    }
    doc.note(keys.join('.'), !!prop, next);
    if (prop) {
      if (next === undefined) return;
      if (next === null) {
        // Remove only token bytes. Intervening comments and whitespace belong to the user.
        const candidates = [...props.values()];
        const prev = candidates[candidates.indexOf(prop) - 1];
        if (prop.comma !== undefined) doc.splice(prop.comma, prop.comma + 1, '');
        doc.splice(prop.value.start, prop.value.end, '');
        doc.splice(prop.colon, prop.colon + 1, '');
        doc.splice(prop.keyStart, prop.keyEnd, '');
        if (prop.comma === undefined && prev?.comma !== undefined) doc.splice(prev.comma, prev.comma + 1, '');
      } else doc.splice(prop.value.start, prop.value.end, JSON.stringify(next));
      return;
    }
    if (next == null) return;
    let item = next;
    for (const part of keys.slice(index + 1).reverse()) item = { [part]: item };
    const br = doc.text.includes('\r\n') ? '\r\n' : '\n';
    const values = [...props.values()];
    const end = obj.end - 1,
      last = values.at(-1);
    const baseIndent = /^[\t ]*/.exec(doc.text.slice(doc.text.lastIndexOf('\n', obj.start) + 1))![0];
    const first = values[0];
    const itemIndent =
      first && doc.text.slice(obj.start, first.keyStart).includes('\n')
        ? /^[\t ]*/.exec(doc.text.slice(doc.text.lastIndexOf('\n', first.keyStart) + 1))![0]
        : baseIndent + '  ';
    const closeLine = doc.text.lastIndexOf('\n', end) + 1;
    const at = closeLine > obj.start && /^[ \t]*$/.test(doc.text.slice(closeLine, end)) ? closeLine : end;
    const pair = JSON.stringify(key) + ': ' + JSON.stringify(item);
    const body =
      (at === closeLine ? '' : br) +
      itemIndent +
      pair +
      (last?.comma === undefined ? '' : ',') +
      br +
      (at === closeLine ? '' : baseIndent);
    doc.splice(at, at, body);
    if (last && last.comma === undefined) doc.splice(last.value.end, last.value.end, ',');
    return;
  }
}
