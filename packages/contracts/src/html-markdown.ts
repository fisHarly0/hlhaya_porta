export interface ExtractedHtmlDocument {
  title: string;
  description?: string;
  markdown: string;
  textLength: number;
}

const MAX_HTML_INPUT_CHARS = 2_500_000;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  copy: '©',
  reg: '®',
  middot: '·',
};

/**
 * 解码常见 HTML/XML 命名与数字字符实体（含十进制与十六进制码点）。
 */
export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (full, body: string) => {
    const lower = body.toLowerCase();
    if (lower.startsWith('#x')) {
      const cp = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    if (lower.startsWith('#')) {
      const cp = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    return NAMED_ENTITIES[lower] ?? full;
  });
}

function stripTagsToPlain(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveSafeUrl(rawHref: string, baseUrl?: string): string | undefined {
  const trimmed = decodeHtmlEntities(rawHref).trim();
  if (!trimmed || trimmed.startsWith('#')) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('data:')) {
    return undefined;
  }
  try {
    const resolved = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return undefined;
    return resolved.href;
  } catch {
    return undefined;
  }
}

function findTagOpen(lower: string, tag: string, from: number): { start: number; gt: number } | null {
  const needle = `<${tag}`;
  let idx = from;
  while (idx < lower.length) {
    const hit = lower.indexOf(needle, idx);
    if (hit < 0) return null;
    const after = lower[hit + needle.length] ?? '';
    if (after === '>' || after === ' ' || after === '\t' || after === '\n' || after === '\r' || after === '/') {
      const gt = lower.indexOf('>', hit + needle.length);
      if (gt < 0) return null;
      return { start: hit, gt };
    }
    idx = hit + needle.length;
  }
  return null;
}

/**
 * 线性 O(N) 扫描移除 HTML 注释及噪音容器标签，杜绝嵌套/未闭合标签引起的正则回溯 ReDoS。
 */
function stripNoiseBlocks(rawHtml: string): string {
  let noComments = '';
  let pos = 0;
  while (pos < rawHtml.length) {
    const cStart = rawHtml.indexOf('<!--', pos);
    if (cStart < 0) {
      noComments += rawHtml.slice(pos);
      break;
    }
    noComments += rawHtml.slice(pos, cStart);
    const cEnd = rawHtml.indexOf('-->', cStart + 4);
    if (cEnd < 0) break;
    pos = cEnd + 3;
  }

  let cur = noComments;
  for (const tag of ['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'nav', 'header', 'footer', 'aside']) {
    const lower = cur.toLowerCase();
    const closeNeedle = `</${tag}>`;
    let out = '';
    let i = 0;
    while (i < cur.length) {
      const open = findTagOpen(lower, tag, i);
      if (!open) {
        out += cur.slice(i);
        break;
      }
      out += cur.slice(i, open.start);
      if (cur[open.gt - 1] === '/') {
        out += '\n';
        i = open.gt + 1;
        continue;
      }
      const close = lower.indexOf(closeNeedle, open.gt + 1);
      if (close < 0) {
        // Unclosed noise tag: drop to end safely in linear time
        i = cur.length;
        break;
      }
      out += '\n';
      i = close + closeNeedle.length;
    }
    cur = out;
  }
  return cur;
}

function collectSimpleBlocks(html: string, tag: string): string[] {
  const lower = html.toLowerCase();
  const closeNeedle = `</${tag}>`;
  const results: string[] = [];
  let i = 0;
  while (i < html.length) {
    const open = findTagOpen(lower, tag, i);
    if (!open) break;
    const close = lower.indexOf(closeNeedle, open.gt + 1);
    if (close < 0) break;
    results.push(html.slice(open.gt + 1, close));
    i = close + closeNeedle.length;
  }
  return results;
}

function replaceSimpleBlocks(
  html: string,
  tag: string,
  fn: (attrs: string, inner: string) => string,
): string {
  const lower = html.toLowerCase();
  const closeNeedle = `</${tag}>`;
  let out = '';
  let i = 0;
  while (i < html.length) {
    const open = findTagOpen(lower, tag, i);
    if (!open) {
      out += html.slice(i);
      break;
    }
    if (html[open.gt - 1] === '/') {
      out += html.slice(i, open.start);
      i = open.gt + 1;
      continue;
    }
    const close = lower.indexOf(closeNeedle, open.gt + 1);
    if (close < 0) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, open.start);
    const attrs = html.slice(open.start + 1 + tag.length, open.gt);
    const inner = html.slice(open.gt + 1, close);
    out += fn(attrs, inner);
    i = close + closeNeedle.length;
  }
  return out;
}

function selectReadableContainer(bodyHtml: string): string {
  for (const tag of ['article', 'main']) {
    const matches = collectSimpleBlocks(bodyHtml, tag);
    if (matches.length > 0) {
      const best = matches.sort((a, b) => stripTagsToPlain(b).length - stripTagsToPlain(a).length)[0]!;
      if (stripTagsToPlain(best).length >= 120) return best;
    }
  }

  let bestBlock = bodyHtml;
  let bestScore = stripTagsToPlain(bodyHtml).length * 0.45;
  for (const tag of ['section', 'div']) {
    for (const candidate of collectSimpleBlocks(bodyHtml, tag)) {
      if (candidate.length > bodyHtml.length * 0.96) continue;
      const textLen = stripTagsToPlain(candidate).length;
      if (textLen < 120) continue;
      const linkMatches = candidate.match(/<a\b/gi)?.length ?? 0;
      const linkDensity = Math.min(0.8, (linkMatches * 24) / Math.max(1, textLen));
      const score = textLen * (1 - linkDensity);
      if (score > bestScore) {
        bestScore = score;
        bestBlock = candidate;
      }
    }
  }
  return bestBlock;
}

function readHrefAttr(attrs: string): string {
  const m = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
  return m?.[1] ?? m?.[2] ?? m?.[3] ?? '';
}

function convertInlineHtml(fragment: string, baseUrl?: string, depth = 0): string {
  if (depth >= 10) return stripTagsToPlain(fragment);
  let text = fragment.replace(/<br\s*\/?>/gi, '\n');
  text = replaceSimpleBlocks(text, 'code', (_attrs, inner) => {
    const clean = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
    return clean ? `\`${clean.replace(/`/g, "'")}\`` : '';
  });
  for (const strongTag of ['strong', 'b']) {
    text = replaceSimpleBlocks(text, strongTag, (_attrs, inner) => {
      const clean = convertInlineHtml(inner, baseUrl, depth + 1).trim();
      return clean ? `**${clean}**` : '';
    });
  }
  for (const emTag of ['em', 'i']) {
    text = replaceSimpleBlocks(text, emTag, (_attrs, inner) => {
      const clean = convertInlineHtml(inner, baseUrl, depth + 1).trim();
      return clean ? `*${clean}*` : '';
    });
  }
  text = replaceSimpleBlocks(text, 'a', (attrs, inner) => {
    const href = readHrefAttr(attrs);
    const label = convertInlineHtml(inner, baseUrl, depth + 1).replace(/\s+/g, ' ').trim();
    if (!label) return '';
    const resolved = resolveSafeUrl(href, baseUrl);
    return resolved ? `[${label}](${resolved})` : label;
  });
  text = decodeHtmlEntities(text.replace(/<[^>]+>/g, ''));
  return text.replace(/[ \t\f\v]+/g, ' ').replace(/ *\n */g, '\n').trim();
}

function convertTableToMarkdown(tableHtml: string, baseUrl?: string): string {
  const rows: string[][] = [];
  for (const trInner of collectSimpleBlocks(tableHtml, 'tr')) {
    const cells: string[] = [];
    for (const th of collectSimpleBlocks(trInner, 'th')) {
      cells.push(convertInlineHtml(th, baseUrl).replace(/\|/g, '\\|').replace(/\n+/g, ' '));
    }
    for (const td of collectSimpleBlocks(trInner, 'td')) {
      cells.push(convertInlineHtml(td, baseUrl).replace(/\|/g, '\\|').replace(/\n+/g, ' '));
    }
    if (cells.length > 0) rows.push(cells);
  }
  if (rows.length === 0) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const normalize = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? '');
  const header = `| ${normalize(rows[0]!).join(' | ')} |`;
  const sep = `| ${Array.from({ length: width }, () => '---').join(' | ')} |`;
  const body = rows.slice(1).map((r) => `| ${normalize(r).join(' | ')} |`);
  return [header, sep, ...body].join('\n');
}

function extractMetaDescription(html: string): string | undefined {
  const headSlice = html.slice(0, 64 * 1024);
  const metaRe = /<meta\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaRe.exec(headSlice)) !== null) {
    const attrs = m[1]!;
    if (!/\bname\s*=\s*["']description["']/i.test(attrs)) continue;
    const contentMatch = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(attrs);
    if (contentMatch?.[1]) return decodeHtmlEntities(contentMatch[1]).trim();
  }
  return undefined;
}

/**
 * 净室启发式网页正文提取与 HTML -> Markdown 转换（全链路线性扫描，防正则回溯与深层嵌套）。
 */
export function extractReadableHtml(rawInput: string, baseUrl?: string): ExtractedHtmlDocument {
  const html = rawInput.length > MAX_HTML_INPUT_CHARS ? rawInput.slice(0, MAX_HTML_INPUT_CHARS) : rawInput;
  const titleBlocks = collectSimpleBlocks(html.slice(0, 64 * 1024), 'title');
  const description = extractMetaDescription(html);

  const cleaned = stripNoiseBlocks(html);
  const bodyBlocks = collectSimpleBlocks(cleaned, 'body');
  const scoped = selectReadableContainer(bodyBlocks[0] ?? cleaned);

  const placeholders: string[] = [];
  const hold = (md: string) => {
    const idx = placeholders.length;
    placeholders.push(md);
    return `\n\n\u0000PORTA_BLK_${idx}\u0000\n\n`;
  };

  let work = replaceSimpleBlocks(scoped, 'pre', (_attrs, inner) => {
    const codeTagMatch = /<code\b([^>]*)>/i.exec(inner);
    const langMatch = codeTagMatch?.[1] ? /language-([a-zA-Z0-9_+-]+)/.exec(codeTagMatch[1]) : null;
    const lang = langMatch?.[1] ?? '';
    const text = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n').trimEnd();
    return text ? hold(`\`\`\`${lang}\n${text}\n\`\`\``) : '';
  });
  work = replaceSimpleBlocks(work, 'table', (_attrs, inner) => {
    const md = convertTableToMarkdown(inner, baseUrl);
    return md ? hold(md) : '';
  });
  work = replaceSimpleBlocks(work, 'blockquote', (_attrs, inner) => {
    const txt = convertInlineHtml(inner, baseUrl);
    return txt ? hold(txt.split('\n').map((l) => `> ${l}`).join('\n')) : '';
  });
  for (const lvl of [1, 2, 3, 4, 5, 6] as const) {
    work = replaceSimpleBlocks(work, `h${lvl}`, (_attrs, inner) => {
      const txt = convertInlineHtml(inner, baseUrl).replace(/\n+/g, ' ');
      return txt ? hold(`${'#'.repeat(lvl)} ${txt}`) : '';
    });
  }
  for (const listTag of ['ul', 'ol'] as const) {
    work = replaceSimpleBlocks(work, listTag, (_attrs, inner) => {
      const ordered = listTag === 'ol';
      const items = collectSimpleBlocks(inner, 'li')
        .map((liInner) => convertInlineHtml(liInner, baseUrl).replace(/\n+/g, ' '))
        .filter(Boolean);
      return items.length > 0
        ? hold(items.map((txt, idx) => `${ordered ? `${idx + 1}.` : '-'} ${txt}`).join('\n'))
        : '';
    });
  }
  work = work.replace(/<hr\s*\/?>/gi, () => hold('---'));
  for (const pTag of ['p', 'div', 'section', 'tr', 'figcaption']) {
    work = replaceSimpleBlocks(work, pTag, (_attrs, inner) => {
      const txt = convertInlineHtml(inner, baseUrl);
      return txt ? `\n\n${txt}\n\n` : '\n';
    });
  }

  work = convertInlineHtml(work, baseUrl)
    .replace(/\u0000PORTA_BLK_(\d+)\u0000/g, (_m, i: string) => placeholders[Number(i)] ?? '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const title =
    (titleBlocks[0] ? stripTagsToPlain(titleBlocks[0]) : '') ||
    (/^#\s+(.+)$/m.exec(work)?.[1]?.trim() ?? '') ||
    (baseUrl ?? 'Untitled Page');

  return {
    title,
    ...(description ? { description } : {}),
    markdown: work,
    textLength: work.length,
  };
}

/**
 * RFC 4180 兼容 CSV/TSV 解析并转为安全截断的 Markdown 表格。
 */
export function csvToMarkdownTable(
  text: string,
  delimiter: ',' | '\t' = ',',
  maxRows = 500,
): { markdown: string; rowCount: number; truncated: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let truncated = false;

  const src = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) {
        if (rows.length >= maxRows) {
          truncated = true;
          row = [];
          field = '';
          break;
        }
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (!truncated && (field.length > 0 || row.length > 0)) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) {
      if (rows.length >= maxRows) truncated = true;
      else rows.push(row);
    }
  }

  if (rows.length === 0) return { markdown: '', rowCount: 0, truncated: false };
  const width = Math.max(...rows.map((r) => r.length));
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n+/g, ' ');
  const pad = (r: string[]) => Array.from({ length: width }, (_, idx) => esc(r[idx] ?? ''));
  const lines = [
    `| ${pad(rows[0]!).join(' | ')} |`,
    `| ${Array.from({ length: width }, () => '---').join(' | ')} |`,
    ...rows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`),
  ];
  return { markdown: lines.join('\n'), rowCount: rows.length, truncated };
}
