import { ConfigText, requireSwitch } from './surgical-config.js';

type Line = { start: number; end: number; body: string };
function lines(text: string): Line[] {
  const out: Line[] = [];
  for (const m of text.matchAll(/[^\r\n]*(?:\r\n|\n|$)/g)) {
    if (!m[0]) continue;
    const bom = m.index === 0 && m[0].startsWith('\ufeff') ? 1 : 0;
    out.push({ start: m.index + bom, end: m.index + m[0].length, body: m[0].slice(bom).replace(/\r?\n$/, '') });
  }
  return out;
}
function addLine(doc: ConfigText, at: number, line: string) {
  const br = doc.text.includes('\r\n') ? '\r\n' : '\n';
  const gap = at && !['\n', '\ufeff'].includes(doc.text[at - 1]) ? br : '';
  doc.splice(at, at, gap + line + br);
}
function dotted(name: string) {
  const tokens = name.trim().match(/"(?:\\.|[^"\\])*"|'[^']*'|[A-Za-z0-9_-]+|\./g);
  requireSwitch(tokens && tokens.length % 2 === 1, 'UNSUPPORTED_TOML_KEY');
  let pos = 0;
  const parts: string[] = [];
  for (const [i, token] of tokens.entries()) {
    const found = name.indexOf(token, pos);
    requireSwitch(
      /^\s*$/.test(name.slice(pos, found)) && (i % 2 === 1 ? token === '.' : token !== '.'),
      'UNSUPPORTED_TOML_KEY',
    );
    pos = found + token.length;
    if (i % 2 === 0)
      parts.push(token.startsWith('"') ? JSON.parse(token) : token.startsWith("'") ? token.slice(1, -1) : token);
  }
  requireSwitch(!name.slice(pos).trim(), 'UNSUPPORTED_TOML_KEY');
  return parts;
}
const same = (a: string[], b: string[]) => a.length === b.length && a.every((k, i) => k === b[i]);
type Lex = { triple: string; nesting: number };
function scan(value: string, state: Lex) {
  let quote = '';
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (state.triple) {
      if (state.triple === '"""' && c === '\\') {
        i++;
        continue;
      }
      if (value.startsWith(state.triple, i)) {
        i += 2;
        state.triple = '';
      }
    } else if (quote) {
      if (quote === '"' && c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      if (value.startsWith(c.repeat(3), i)) {
        state.triple = c.repeat(3);
        i += 2;
      } else quote = c;
    } else if (c === '#') return i;
    else if (c === '[' || c === '{') state.nesting++;
    else if (c === ']' || c === '}') {
      requireSwitch(--state.nesting >= 0, 'INVALID_TOML');
    }
  }
  requireSwitch(!quote, 'INVALID_TOML');
  return value.length;
}
function tomlIndex(text: string) {
  const sections: { path: string[]; array: boolean; start: number; end: number }[] = [];
  const fields: { path: string[]; start: number; end: number; line: Line; multiline: boolean }[] = [];
  let section: string[] = [];
  const state: Lex = { triple: '', nesting: 0 };
  for (const line of lines(text)) {
    if (state.triple || state.nesting) {
      scan(line.body, state);
      continue;
    }
    const body = line.body.trim();
    if (!body || body.startsWith('#')) continue;
    if (body.startsWith('[')) {
      const h = /^(\[\[?)(.*?)(\]\]?)\s*(?:#.*)?$/.exec(body);
      requireSwitch(h && h[1].length === h[3].length, 'INVALID_TOML_HEADER');
      section = dotted(h[2]);
      if (sections.length) sections[sections.length - 1].end = line.start;
      sections.push({ path: section, array: h[1].length === 2, start: line.start, end: text.length });
      continue;
    }
    const match = /^(\s*((?:"(?:\\.|[^"\\])*"|'[^']*'|[^=])+?)\s*=\s*)(.*)$/.exec(line.body);
    requireSwitch(match, 'INVALID_TOML_ASSIGNMENT');
    const start = line.start + match[1].length,
      value = match[3];
    const end = value.slice(0, scan(value, state)).trimEnd().length;
    fields.push({
      path: [...section, ...dotted(match[2])],
      start,
      end: start + end,
      line,
      multiline: !!state.triple || !!state.nesting,
    });
  }
  requireSwitch(!state.triple && !state.nesting, 'INVALID_TOML');
  return { sections, fields };
}
export function tomlField(
  doc: ConfigText,
  table: string[],
  key: string,
  next: string | null,
  onlyIfMissing = false,
) {
  const { fields, sections } = tomlIndex(doc.text),
    target = [...table, key];
  const section = sections.filter((s) => same(s.path, table));
  requireSwitch(
    section.length <= 1 && !sections.some((s) => s.array && s.path.every((k, i) => table[i] === k)),
    'CLI_TOML_TABLE_CONFLICT',
  );
  requireSwitch(
    !fields.some((f) => f.path.length < target.length && f.path.every((k, i) => target[i] === k)) &&
      !sections.some((s) => target.every((k, i) => s.path[i] === k)),
    'CLI_TOML_TABLE_CONFLICT',
  );
  const found = fields.filter((f) => same(f.path, target));
  requireSwitch(found.length <= 1 && !found[0]?.multiline, 'AMBIGUOUS_TOML_FIELD');
  const f = found[0];
  if (f && onlyIfMissing) return;
  doc.note(target.join('.'), !!f, next);
  if (f) {
    if (next === null) doc.splice(f.line.start, f.end, '');
    else doc.splice(f.start, f.end, JSON.stringify(next));
  } else if (next !== null) {
    // TOML already defines implicit tables through dotted keys; redeclaring one with a header is invalid.
    if (
      table.length &&
      !section.length &&
      fields.some((field) => table.every((part, i) => field.path[i] === part))
    ) {
      const parent = sections
        .filter((s) => s.path.length < table.length && s.path.every((part, i) => table[i] === part))
        .sort((a, b) => b.path.length - a.path.length)[0];
      const prefix = table.slice(parent?.path.length ?? 0).join('.');
      addLine(
        doc,
        parent?.end ?? sections[0]?.start ?? doc.text.length,
        prefix + '.' + key + ' = ' + JSON.stringify(next),
      );
      return;
    }
    const at = table.length ? (section[0]?.end ?? doc.text.length) : (sections[0]?.start ?? doc.text.length);
    const heading =
      table.length && !section.length
        ? '[' + table.join('.') + ']' + (doc.text.includes('\r\n') ? '\r\n' : '\n')
        : '';
    addLine(doc, at, heading + key + ' = ' + JSON.stringify(next));
  }
}
export function envField(doc: ConfigText, key: string, value: string) {
  requireSwitch(/^[A-Za-z0-9:./_-]+$/.test(value), 'INVALID_ENV_VALUE');
  const found: { start: number; end: number }[] = [];
  let pending = '';
  for (const line of lines(doc.text)) {
    if (pending) {
      if (line.body.includes(pending)) pending = '';
      continue;
    }
    const f = /^(\s*(?:export\s+)?([A-Za-z_][A-Za-z_0-9]*)\s*=\s*)(.*)$/.exec(line.body);
    if (!f) continue;
    let end = f[3].length;
    const open = f[3][0];
    if (open === '"' || open === "'") {
      let i = 1;
      for (; i < end; i++) {
        if (open === '"' && f[3][i] === '\\') i++;
        else if (f[3][i] === open) break;
      }
      if (i >= end) {
        requireSwitch(f[2] !== key, 'UNSUPPORTED_MULTILINE_ENV');
        pending = open;
        continue;
      }
      requireSwitch(/^\s*(?:#.*)?$/.test(f[3].slice(i + 1)), 'INVALID_ENV_VALUE');
      end = i + 1;
    } else end = f[3].split('#')[0].trimEnd().length;
    if (f[2] === key) found.push({ start: line.start + f[1].length, end: line.start + f[1].length + end });
  }
  requireSwitch(!pending && found.length <= 1, 'AMBIGUOUS_ENV_FILE');
  doc.note(key, !!found.length, value);
  if (found.length) doc.splice(found[0].start, found[0].end, value);
  else addLine(doc, doc.text.length, key + '=' + value);
}
