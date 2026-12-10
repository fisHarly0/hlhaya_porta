import { extname } from 'node:path';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { csvToMarkdownTable, decodeHtmlEntities, extractReadableHtml, redactSecrets } from '@hlhaya-porta/contracts';
import { CapabilityFault } from './workspace.js';

export const MAX_RICH_DOC_BYTES = 8 * 1024 * 1024;
export const MAX_WORKSPACE_DOC_BYTES = 4 * 1024 * 1024;
export const SUPPORTED_RICH_DOC_EXT = /\.(?:pdf|docx|xlsx|pptx|html|htm|csv|tsv)$/i;
export const BINARY_RICH_DOC_EXT = /\.(?:pdf|docx|xlsx|pptx)$/i;

const MAX_ZIP_ENTRIES = 512;
const MAX_ZIP_ENTRY_BYTES = 8 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_ZIP_RATIO = 100;
const MAX_PDF_STREAM_BYTES = 8 * 1024 * 1024;

export type ParsedDocFormat = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'html' | 'csv' | 'tsv' | 'text';

export interface ParsedDocumentResult {
  format: ParsedDocFormat;
  title: string;
  markdown: string;
  pageCount?: number;
  truncated: boolean;
  warning?: string;
}

export function isRichDocumentPath(fileName: string): boolean {
  return SUPPORTED_RICH_DOC_EXT.test(fileName.trim());
}

export function isBinaryRichDocumentPath(fileName: string): boolean {
  return BINARY_RICH_DOC_EXT.test(fileName.trim());
}

function isSafeZipEntryPath(entryName: string): boolean {
  if (!entryName || entryName.includes('\0')) return false;
  if (entryName.startsWith('/') || entryName.startsWith('\\') || /^[a-zA-Z]:/.test(entryName)) return false;
  return !entryName.split(/[\\/]+/).some((seg) => seg === '..');
}

/**
 * 净室受限 ZIP 读取器（ECMA-376 OOXML 解析专用），防御路径穿越与 ZIP 炸弹。
 */
export function extractZipEntries(
  bytes: Uint8Array,
  wantEntry: (name: string) => boolean = () => true,
): Map<string, Buffer> {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buf.length < 22) throw new CapabilityFault('DOCUMENT_PARSE_FAILED', '无效或过短的 ZIP 归档。');

  const searchStart = Math.max(0, buf.length - 65_557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= searchStart; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new CapabilityFault('DOCUMENT_PARSE_FAILED', 'ZIP 缺少中央目录结束记录。');

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new CapabilityFault('ZIP_BOMB_REJECTED', `ZIP 条目数超限（${totalEntries} > ${MAX_ZIP_ENTRIES}）。`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new CapabilityFault('DOCUMENT_PARSE_FAILED', 'ZIP 中央目录边界越界。');
  }

  const out = new Map<string, Buffer>();
  let totalDecompressed = 0;
  let pos = cdOffset;

  for (let n = 0; n < totalEntries; n++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new CapabilityFault('DOCUMENT_PARSE_FAILED', 'ZIP 中央目录记录损坏。');
    }
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const entryName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (!isSafeZipEntryPath(entryName)) {
      throw new CapabilityFault('ZIP_BOMB_REJECTED', `ZIP 条目路径越界: ${entryName}`);
    }
    if (uncompressedSize > MAX_ZIP_ENTRY_BYTES) {
      throw new CapabilityFault('ZIP_BOMB_REJECTED', `ZIP 单文件超限: ${entryName}`);
    }
    if (compressedSize > 0 ? uncompressedSize / compressedSize > MAX_ZIP_RATIO : uncompressedSize > 65_536) {
      throw new CapabilityFault('ZIP_BOMB_REJECTED', `ZIP 压缩比异常（> ${MAX_ZIP_RATIO}x）: ${entryName}`);
    }
    if (!wantEntry(entryName) || entryName.endsWith('/')) continue;

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new CapabilityFault('DOCUMENT_PARSE_FAILED', `ZIP 本地文件头损坏: ${entryName}`);
    }
    const lfhNameLen = buf.readUInt16LE(localOffset + 26);
    const lfhExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) throw new CapabilityFault('DOCUMENT_PARSE_FAILED', `ZIP 数据越界: ${entryName}`);

    const slice = buf.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (method === 0) {
      content = Buffer.from(slice);
    } else if (method === 8) {
      try {
        content = inflateRawSync(slice, { maxOutputLength: MAX_ZIP_ENTRY_BYTES });
      } catch {
        throw new CapabilityFault('ZIP_BOMB_REJECTED', `ZIP 解压超限或数据损坏: ${entryName}`);
      }
    } else {
      continue;
    }

    if (compressedSize > 0 ? content.byteLength / compressedSize > MAX_ZIP_RATIO : content.byteLength > 65_536) {
      throw new CapabilityFault('ZIP_BOMB_REJECTED', `ZIP 解压实际压缩比超限（> ${MAX_ZIP_RATIO}x）: ${entryName}`);
    }
    totalDecompressed += content.byteLength;
    if (content.byteLength > MAX_ZIP_ENTRY_BYTES || totalDecompressed > MAX_ZIP_TOTAL_BYTES) {
      throw new CapabilityFault('ZIP_BOMB_REJECTED', 'ZIP 解压总体积超出安全上限（16 MiB）。');
    }
    out.set(entryName, content);
  }
  return out;
}

function xmlRunsText(xml: string, tagPattern = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g): string {
  const withCtrl = xml.replace(/<w:tab\b[^>]*\/>/g, '\t').replace(/<w:br\b[^>]*\/>/g, '\n');
  let acc = '';
  let m: RegExpExecArray | null;
  while ((m = tagPattern.exec(withCtrl)) !== null) acc += decodeHtmlEntities(m[1]!);
  return acc.trim();
}

function parseDocxParagraph(pXml: string): string {
  const txt = xmlRunsText(pXml);
  if (!txt) return '';
  const style = /<w:pStyle\b[^>]*w:val="([^"]+)"/i.exec(pXml)?.[1] ?? '';
  if (/^Title$/i.test(style)) return `# ${txt}`;
  const heading = /^Heading([1-6])$/i.exec(style);
  if (heading) return `${'#'.repeat(Number(heading[1]))} ${txt}`;
  if (/<w:numPr\b/.test(pXml)) return `- ${txt}`;
  return txt;
}

function parseDocxTable(tblXml: string): string {
  const rows: string[][] = [];
  const trRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
  let tr: RegExpExecArray | null;
  while ((tr = trRe.exec(tblXml)) !== null) {
    const cells: string[] = [];
    const tcRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
    let tc: RegExpExecArray | null;
    while ((tc = tcRe.exec(tr[1]!)) !== null) {
      const paras = tc[1]!.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) ?? [tc[1]!];
      const cellTxt = paras.map((p) => xmlRunsText(p)).filter(Boolean).join(' ');
      cells.push(cellTxt.replace(/\|/g, '\\|').replace(/\n+/g, ' '));
    }
    if (cells.length > 0) rows.push(cells);
  }
  if (rows.length === 0) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? '');
  return [
    `| ${pad(rows[0]!).join(' | ')} |`,
    `| ${Array.from({ length: width }, () => '---').join(' | ')} |`,
    ...rows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`),
  ].join('\n');
}

function parseDocxZip(entries: Map<string, Buffer>, baseTitle: string): ParsedDocumentResult {
  const docBuf = entries.get('word/document.xml');
  if (!docBuf) throw new CapabilityFault('DOCUMENT_PARSE_FAILED', 'DOCX 缺少 word/document.xml。');
  const bodyXml = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i.exec(docBuf.toString('utf8'))?.[1] ?? docBuf.toString('utf8');
  const blocks: string[] = [];
  let cursor = 0;
  const tblRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g;
  const emitParagraphs = (chunk: string) => {
    const pRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
    let pm: RegExpExecArray | null;
    while ((pm = pRe.exec(chunk)) !== null) {
      const line = parseDocxParagraph(pm[0]);
      if (line) blocks.push(line);
    }
  };

  let tbl: RegExpExecArray | null;
  while ((tbl = tblRe.exec(bodyXml)) !== null) {
    emitParagraphs(bodyXml.slice(cursor, tbl.index));
    const mdTable = parseDocxTable(tbl[0]);
    if (mdTable) blocks.push(mdTable);
    cursor = tbl.index + tbl[0].length;
  }
  emitParagraphs(bodyXml.slice(cursor));

  const footBuf = entries.get('word/footnotes.xml');
  if (footBuf) {
    const fBlocks: string[] = [];
    const fpRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
    const fXml = footBuf.toString('utf8');
    let fm: RegExpExecArray | null;
    while ((fm = fpRe.exec(fXml)) !== null) {
      const line = xmlRunsText(fm[0]);
      if (line) fBlocks.push(`- ${line}`);
    }
    if (fBlocks.length > 0) blocks.push(`## Footnotes\n\n${fBlocks.join('\n')}`);
  }

  return { format: 'docx', title: baseTitle, markdown: blocks.join('\n\n'), truncated: false };
}

function colRefToIndex(ref: string): number {
  const letters = /^([A-Z]+)/i.exec(ref)?.[1]?.toUpperCase() ?? '';
  let idx = 0;
  for (let i = 0; i < letters.length; i++) idx = idx * 26 + (letters.charCodeAt(i) - 64);
  return Math.max(0, idx - 1);
}

function parseXlsxZip(entries: Map<string, Buffer>, baseTitle: string): ParsedDocumentResult {
  const sharedStrings: string[] = [];
  const ssXml = entries.get('xl/sharedStrings.xml')?.toString('utf8') ?? '';
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let si: RegExpExecArray | null;
  while ((si = siRe.exec(ssXml)) !== null) {
    let txt = '';
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(si[1]!)) !== null) txt += decodeHtmlEntities(tm[1]!);
    sharedStrings.push(txt);
  }

  const sheetNames: string[] = [];
  const wbXml = entries.get('xl/workbook.xml')?.toString('utf8') ?? '';
  const shRe = /<sheet\b[^>]*name="([^"]+)"/g;
  let sm: RegExpExecArray | null;
  while ((sm = shRe.exec(wbXml)) !== null) sheetNames.push(decodeHtmlEntities(sm[1]!));

  const sheetFiles = [...entries.keys()]
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  if (sheetFiles.length === 0) throw new CapabilityFault('DOCUMENT_PARSE_FAILED', 'XLSX 缺少工作表 XML。');

  const sections: string[] = [];
  let anyTruncated = false;

  for (const [idx, pathKey] of sheetFiles.entries()) {
    const xml = entries.get(pathKey)!.toString('utf8');
    const name = sheetNames[idx] ?? `Sheet ${idx + 1}`;
    const rows: string[][] = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rm: RegExpExecArray | null;
    while ((rm = rowRe.exec(xml)) !== null) {
      if (rows.length >= 500) {
        anyTruncated = true;
        break;
      }
      const rowCells: string[] = [];
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cm: RegExpExecArray | null;
      while ((cm = cellRe.exec(rm[1]!)) !== null) {
        const attrs = cm[1]!;
        const inner = cm[2] ?? '';
        if (!inner) continue;
        const ref = /\br="([A-Z]+\d+)"/i.exec(attrs)?.[1];
        const colIdx = ref ? colRefToIndex(ref) : rowCells.length;
        if (colIdx > 64) continue;
        const type = /\bt="([^"]+)"/i.exec(attrs)?.[1] ?? '';
        let val = '';
        if (type === 's') {
          const sIdx = Number(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? '-1');
          val = sharedStrings[sIdx] ?? '';
        } else if (type === 'inlineStr') {
          const tMatch = /<t\b[^>]*>([\s\S]*?)<\/t>/.exec(inner);
          val = tMatch?.[1] ? decodeHtmlEntities(tMatch[1]) : '';
        } else {
          const vMatch = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
          if (vMatch !== undefined) val = type === 'b' ? (vMatch === '1' ? 'TRUE' : 'FALSE') : decodeHtmlEntities(vMatch);
        }
        rowCells[colIdx] = val.trim().replace(/\|/g, '\\|').replace(/\n+/g, ' ');
      }
      if (rowCells.some(Boolean)) rows.push(rowCells);
    }
    if (rows.length > 0) {
      const width = Math.max(...rows.map((r) => r.length));
      const pad = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? '');
      const tbl = [
        `| ${pad(rows[0]!).join(' | ')} |`,
        `| ${Array.from({ length: width }, () => '---').join(' | ')} |`,
        ...rows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`),
      ].join('\n');
      sections.push(`## ${name}\n\n${tbl}`);
    }
  }

  return { format: 'xlsx', title: baseTitle, markdown: sections.join('\n\n'), truncated: anyTruncated };
}

function parsePptxZip(entries: Map<string, Buffer>, baseTitle: string): ParsedDocumentResult {
  const slideKeys = [...entries.keys()]
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  if (slideKeys.length === 0) throw new CapabilityFault('DOCUMENT_PARSE_FAILED', 'PPTX 未找到幻灯片 XML。');

  const slides: string[] = [];
  for (const [idx, key] of slideKeys.entries()) {
    const xml = entries.get(key)!.toString('utf8');
    const lines: string[] = [];
    const pRe = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
    let pm: RegExpExecArray | null;
    while ((pm = pRe.exec(xml)) !== null) {
      let line = '';
      const tRe = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tRe.exec(pm[1]!)) !== null) line += decodeHtmlEntities(tm[1]!);
      if (line.trim()) lines.push(line.trim());
    }
    if (lines.length > 0) slides.push(`## Slide ${idx + 1}\n\n${lines.join('\n')}`);
  }
  return { format: 'pptx', title: baseTitle, markdown: slides.join('\n\n'), pageCount: slideKeys.length, truncated: false };
}

function decodeHexToUnicode(hexRaw: string): string {
  const hex = hexRaw.replace(/\s+/g, '');
  const evenHex = hex.length % 2 === 1 ? `${hex}0` : hex;
  const buf = Buffer.from(evenHex, 'hex');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    let s = '';
    for (let i = 2; i + 1 < buf.length; i += 2) s += String.fromCodePoint((buf[i]! << 8) | buf[i + 1]!);
    return s;
  }
  if (buf.length >= 2 && buf.length % 2 === 0 && buf.some((b, idx) => idx % 2 === 0 && b >= 0x4e && b <= 0x9f)) {
    let s = '';
    for (let i = 0; i + 1 < buf.length; i += 2) s += String.fromCodePoint((buf[i]! << 8) | buf[i + 1]!);
    return s;
  }
  return buf.toString('latin1');
}

function extractCMapFromStream(text: string, cmap: Map<string, string>) {
  if (!text.includes('beginbfchar') && !text.includes('beginbfrange')) return;
  const bfcharRe = /beginbfchar([\s\S]*?)endbfchar/g;
  let m: RegExpExecArray | null;
  while ((m = bfcharRe.exec(text)) !== null) {
    const pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let pm: RegExpExecArray | null;
    while ((pm = pairRe.exec(m[1]!)) !== null) {
      cmap.set(pm[1]!.toUpperCase(), decodeHexToUnicode(pm[2]!));
    }
  }
  const bfrangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfrangeRe.exec(text)) !== null) {
    const seqRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]+)\])/g;
    let rm: RegExpExecArray | null;
    while ((rm = seqRe.exec(m[1]!)) !== null) {
      const start = Number.parseInt(rm[1]!, 16);
      const end = Number.parseInt(rm[2]!, 16);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end - start > 512) continue;
      const width = rm[1]!.length;
      if (rm[3]) {
        const dstStr = decodeHexToUnicode(rm[3]);
        if (rm[3].length <= 4) {
          const dstStart = Number.parseInt(rm[3], 16);
          for (let code = start; code <= end; code++) {
            const mappedCp = dstStart + (code - start);
            if (mappedCp <= 0x10ffff) {
              cmap.set(code.toString(16).toUpperCase().padStart(width, '0'), String.fromCodePoint(mappedCp));
            }
          }
        } else {
          // Multi-codepoint / surrogate-pair target: map exact start code cleanly without crashing fromCodePoint
          cmap.set(start.toString(16).toUpperCase().padStart(width, '0'), dstStr);
        }
      } else if (rm[4]) {
        const items = rm[4].match(/<([0-9a-fA-F]+)>/g) ?? [];
        for (let i = 0; i <= end - start && i < items.length; i++) {
          cmap.set((start + i).toString(16).toUpperCase().padStart(width, '0'), decodeHexToUnicode(items[i]!.slice(1, -1)));
        }
      }
    }
  }
}

function decodePdfLiteralString(src: string, startPos: number): { value: string; nextPos: number } {
  let out = '';
  let depth = 1;
  let i = startPos;
  while (i < src.length && depth > 0) {
    const ch = src[i]!;
    if (ch === '\\') {
      const esc = src[i + 1] ?? '';
      if (esc === 'n') { out += '\n'; i += 2; continue; }
      if (esc === 'r') { out += '\r'; i += 2; continue; }
      if (esc === 't') { out += '\t'; i += 2; continue; }
      if (esc === 'b') { out += '\b'; i += 2; continue; }
      if (esc === 'f') { out += '\f'; i += 2; continue; }
      if (esc === '\\' || esc === '(' || esc === ')') { out += esc; i += 2; continue; }
      if (esc === '\r' || esc === '\n') { i += esc === '\r' && src[i + 2] === '\n' ? 3 : 2; continue; }
      const oct = /^[0-7]{1,3}/.exec(src.slice(i + 1));
      if (oct) {
        out += String.fromCharCode(Number.parseInt(oct[0], 8));
        i += 1 + oct[0].length;
        continue;
      }
      i += 2;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) { i++; break; }
    }
    out += ch;
    i++;
  }
  return { value: out, nextPos: i };
}

function decodePdfHexWithCMap(hexRaw: string, cmap: Map<string, string>): string {
  const hex = hexRaw.replace(/\s+/g, '').toUpperCase();
  if (!hex) return '';
  if (cmap.size > 0) {
    for (let step = 4; step >= 2; step -= 2) {
      if (hex.length % step !== 0) continue;
      let hit = 0;
      let acc = '';
      for (let i = 0; i < hex.length; i += step) {
        const mapped = cmap.get(hex.slice(i, i + step));
        if (mapped !== undefined) {
          acc += mapped;
          hit++;
        }
      }
      if (hit > 0 && hit * 2 >= hex.length / step) return acc;
    }
  }
  return decodeHexToUnicode(hex);
}

function isWordBoundaryChar(ch: string | undefined): boolean {
  return ch === undefined || !/[A-Za-z0-9_]/.test(ch);
}

function findPdfKeyword(src: string, kw: string, from: number): number {
  let idx = from;
  while (idx < src.length) {
    const hit = src.indexOf(kw, idx);
    if (hit < 0) return -1;
    if (isWordBoundaryChar(src[hit - 1]) && isWordBoundaryChar(src[hit + kw.length])) {
      return hit;
    }
    idx = hit + kw.length;
  }
  return -1;
}

function extractTextFromPdfStream(content: string, cmap: Map<string, string>): string {
  if (!content.includes('BT') || content.includes('begincmap')) return '';
  const lines: string[] = [];
  let scanPos = 0;
  while (scanPos < content.length) {
    const btStart = findPdfKeyword(content, 'BT', scanPos);
    if (btStart < 0) break;
    const etEnd = findPdfKeyword(content, 'ET', btStart + 2);
    if (etEnd < 0) break;
    const block = content.slice(btStart + 2, etEnd);
    scanPos = etEnd + 2;
    let currentLine = '';
    let i = 0;
    while (i < block.length) {
      const ch = block[i]!;
      if (ch === '(') {
        const { value, nextPos } = decodePdfLiteralString(block, i + 1);
        currentLine += value;
        i = nextPos;
        continue;
      }
      if (ch === '<' && block[i + 1] === '<') {
        const endDict = block.indexOf('>>', i + 2);
        i = endDict >= 0 ? endDict + 2 : i + 2;
        continue;
      }
      if (ch === '<') {
        const endHex = block.indexOf('>', i + 1);
        if (endHex > i) {
          currentLine += decodePdfHexWithCMap(block.slice(i + 1, endHex), cmap);
          i = endHex + 1;
          continue;
        }
      }
      if ((ch === 'T' && (block[i + 1] === '*' || block[i + 1] === 'd' || block[i + 1] === 'D')) || ch === '\'') {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = '';
      }
      i++;
    }
    if (currentLine.trim()) lines.push(currentLine.trim());
  }
  return lines.join('\n');
}

function parsePdfBytes(bytes: Uint8Array, baseTitle: string): ParsedDocumentResult {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (!buf.subarray(0, 1024).toString('latin1').includes('%PDF-')) {
    throw new CapabilityFault('DOCUMENT_PARSE_FAILED', '文件缺少 %PDF- 头部标识。');
  }
  const rawLatin = buf.toString('latin1');
  const decodedStreams: string[] = [];
  const cmap = new Map<string, string>();

  let pos = 0;
  while (pos < rawLatin.length) {
    const streamKw = findPdfKeyword(rawLatin, 'stream', pos);
    if (streamKw < 0) break;
    const dictStart = rawLatin.lastIndexOf('<<', streamKw);
    const dictEnd = dictStart >= 0 ? rawLatin.indexOf('>>', dictStart) : -1;
    const gap = dictEnd >= 0 ? rawLatin.slice(dictEnd + 2, streamKw) : '';
    const afterKw = rawLatin.slice(streamKw + 6, streamKw + 8);
    if (
      dictStart < 0 ||
      dictEnd < 0 ||
      dictEnd >= streamKw ||
      !/^[\s]*$/.test(gap) ||
      (!afterKw.startsWith('\r\n') && !afterKw.startsWith('\n') && !afterKw.startsWith('\r'))
    ) {
      pos = streamKw + 6;
      continue;
    }
    const dict = rawLatin.slice(dictStart, dictEnd + 2);
    let dataStart = streamKw + 6;
    if (rawLatin[dataStart] === '\r' && rawLatin[dataStart + 1] === '\n') dataStart += 2;
    else dataStart += 1;

    const endKw = findPdfKeyword(rawLatin, 'endstream', dataStart);
    if (endKw < 0) break;
    let dataEnd = endKw;
    if (buf[dataEnd - 1] === 0x0a) dataEnd--;
    if (buf[dataEnd - 1] === 0x0d) dataEnd--;

    const slice = buf.subarray(dataStart, Math.max(dataStart, dataEnd));
    let streamText = '';
    if (/\/Filter\s*(?:\[\s*)?\/FlateDecode\b/.test(dict)) {
      try {
        streamText = inflateSync(slice, { maxOutputLength: MAX_PDF_STREAM_BYTES }).toString('latin1');
      } catch {
        streamText = '';
      }
    } else if (!/\/Filter\b/.test(dict)) {
      streamText = slice.toString('latin1');
    }

    if (streamText) {
      extractCMapFromStream(streamText, cmap);
      decodedStreams.push(streamText);
    }
    pos = endKw + 9;
  }

  const pages: string[] = [];
  for (const s of decodedStreams) {
    const txt = extractTextFromPdfStream(s, cmap);
    if (txt) pages.push(`## Page ${pages.length + 1}\n\n${txt}`);
  }

  if (pages.length === 0) {
    return {
      format: 'pdf',
      title: baseTitle,
      markdown: '',
      pageCount: 0,
      truncated: false,
      warning: 'PDF 未检测到可提取文本层（可能是扫描图片型 PDF 或加密文档）',
    };
  }
  return { format: 'pdf', title: baseTitle, markdown: pages.join('\n\n'), pageCount: pages.length, truncated: false };
}

/**
 * 统一本地富文档解析入口：支持 PDF/DOCX/XLSX/PPTX/HTML/CSV/TSV 与纯文本，自动脱敏并受控截断。
 */
export function parseDocumentBytes(
  fileName: string,
  bytes: Uint8Array,
  options?: { maxChars?: number },
): ParsedDocumentResult {
  if (bytes.byteLength > MAX_RICH_DOC_BYTES) {
    throw new CapabilityFault('DOCUMENT_TOO_LARGE', `文档大小超过 ${MAX_RICH_DOC_BYTES} 字节上限。`);
  }
  const ext = extname(fileName).toLowerCase();
  const baseTitle = fileName.split(/[\\/]/).pop() || 'document';
  const maxChars = Math.min(46_000, Math.max(500, options?.maxChars ?? 46_000));

  let parsed: ParsedDocumentResult;
  if (ext === '.pdf') {
    parsed = parsePdfBytes(bytes, baseTitle);
  } else if (ext === '.docx') {
    const entries = extractZipEntries(bytes, (n) => n === 'word/document.xml' || n === 'word/footnotes.xml');
    parsed = parseDocxZip(entries, baseTitle);
  } else if (ext === '.xlsx') {
    const entries = extractZipEntries(
      bytes,
      (n) => n === 'xl/workbook.xml' || n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/i.test(n),
    );
    parsed = parseXlsxZip(entries, baseTitle);
  } else if (ext === '.pptx') {
    const entries = extractZipEntries(bytes, (n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n));
    parsed = parsePptxZip(entries, baseTitle);
  } else if (ext === '.html' || ext === '.htm') {
    const res = extractReadableHtml(Buffer.from(bytes).toString('utf8'), undefined);
    parsed = { format: 'html', title: res.title || baseTitle, markdown: res.markdown, truncated: false };
  } else if (ext === '.csv' || ext === '.tsv') {
    const tbl = csvToMarkdownTable(Buffer.from(bytes).toString('utf8'), ext === '.tsv' ? '\t' : ',');
    parsed = { format: ext === '.tsv' ? 'tsv' : 'csv', title: baseTitle, markdown: tbl.markdown, truncated: tbl.truncated };
  } else {
    parsed = {
      format: 'text',
      title: baseTitle,
      markdown: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      truncated: false,
    };
  }

  let md = redactSecrets(parsed.markdown).text;
  let charTruncated = false;
  if (md.length > maxChars) {
    md = `${md.slice(0, maxChars)}\n\n[... 文档正文已截断至 ${maxChars} 字符 ...]`;
    charTruncated = true;
  }
  return { ...parsed, title: redactSecrets(parsed.title).text, markdown: md, truncated: parsed.truncated || charTruncated };
}
