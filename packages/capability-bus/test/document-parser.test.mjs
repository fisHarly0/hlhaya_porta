import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { deflateRawSync, deflateSync } from 'node:zlib';
import {
  CapabilityBus,
  CapabilityFault,
  parseDocumentBytes,
} from '../dist/index.js';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildTestZip(files, overrideEntry) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const [rawName, rawData] of Object.entries(files)) {
    const name = overrideEntry?.name ? overrideEntry.name(rawName) : rawName;
    const data = Buffer.isBuffer(rawData) ? rawData : Buffer.from(rawData, 'utf8');
    const compressed = deflateRawSync(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const sum = crc32(data);
    const fakeUncomp = overrideEntry?.uncompSize ? overrideEntry.uncompSize(rawName, data.length) : data.length;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(8, 8);
    lfh.writeUInt32LE(sum, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(fakeUncomp, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);

    locals.push(lfh, nameBuf, compressed);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(sum, 16);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(fakeUncomp, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);

    centrals.push(cd, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, cdBuf, eocd]);
}

function buildFlatePdf(streamTexts) {
  const parts = ['%PDF-1.4\n'];
  streamTexts.forEach((txt, idx) => {
    const comp = deflateSync(Buffer.from(txt, 'latin1'));
    parts.push(`${idx + 1} 0 obj\n<< /Length ${comp.length} /Filter /FlateDecode >>\nstream\n`);
    parts.push(comp);
    parts.push('\nendstream\nendobj\n');
  });
  parts.push('%%EOF');
  return Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p, 'latin1'))));
}

test('042 CapabilityBus：纯 TS 解析 PDF/DOCX/XLSX/PPTX/CSV、防御 ZIP 炸弹与 Safe Mode 隔离 web_fetch', async (t) => {
  const testSecret = 'sk-' + 'doc_secret_value_1234567890abcd';
  const docx = buildTestZip({
    'word/document.xml': `<w:document><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Architecture &amp; Spec</w:t></w:r></w:p>
      <w:p><w:r><w:t>Token=${testSecret}</w:t></w:r></w:p>
      <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Module</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Status</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Gateway</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>OK</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    </w:body></w:document>`,
  });
  const docxRes = parseDocumentBytes('spec.docx', docx);
  assert.equal(docxRes.format, 'docx');
  assert.ok(docxRes.markdown.includes('# Architecture & Spec'));
  assert.ok(docxRes.markdown.includes('| Gateway | OK |'));
  assert.ok(!docxRes.markdown.includes('doc_secret_value_1234567890'));

  const xlsx = buildTestZip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Pricing" sheetId="1"/></sheets></workbook>',
    'xl/sharedStrings.xml': '<sst><si><t>Model</t></si><si><t>Cost</t></si><si><t>gpt-5.4</t></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row r="1"><c r="A1" s="1"/><c r="B1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>2.5</v></c></row></sheetData></worksheet>',
  });
  const xlsxRes = parseDocumentBytes('rates.xlsx', xlsx);
  assert.equal(xlsxRes.format, 'xlsx');
  assert.ok(xlsxRes.markdown.includes('## Pricing'));
  assert.ok(xlsxRes.markdown.includes('|  | Model | Cost |'));
  assert.ok(xlsxRes.markdown.includes('| gpt-5.4 |  | 2.5 |'));

  const pptx = buildTestZip({
    'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Second Slide Summary</a:t></a:r></a:p></p:sld>',
    'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Opening Pitch</a:t></a:r></a:p></p:sld>',
  });
  const pptxRes = parseDocumentBytes('deck.pptx', pptx);
  assert.equal(pptxRes.pageCount, 2);
  assert.ok(pptxRes.markdown.indexOf('Opening Pitch') < pptxRes.markdown.indexOf('Second Slide Summary'));

  const pdfWithCmap = buildFlatePdf([
    'begincmap beginbfchar <0001> <4E2D> <0002> <6587> endbfchar beginbfrange <0010> <0010> <D83DDE00> endbfrange endcmap',
    'BT /Span << /MCID 0 >> BDC (Hello Flate PDF) Tj T* <00010002> Tj ET',
  ]);
  const rawPdfWithUpstreamComment = Buffer.concat([
    Buffer.from('%PDF-1.4\n% /Title (upstream mention before flate stream)\n', 'latin1'),
    pdfWithCmap.subarray(9),
  ]);
  const pdfRes = parseDocumentBytes('guide.pdf', rawPdfWithUpstreamComment);
  assert.equal(pdfRes.format, 'pdf');
  assert.equal(pdfRes.pageCount, 1);
  assert.ok(pdfRes.markdown.includes('Hello Flate PDF'));
  assert.ok(pdfRes.markdown.includes('中文'));
  assert.ok(!pdfRes.markdown.includes('MCID'), 'inline dict << /MCID 0 >> must be skipped cleanly');

  const scannedPdf = parseDocumentBytes('scan.pdf', Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF'));
  assert.equal(scannedPdf.markdown, '');
  assert.ok(scannedPdf.warning?.includes('扫描图片型'));

  const traversalZip = buildTestZip({ '../../evil.txt': 'pwn' });
  assert.throws(
    () => parseDocumentBytes('bad.docx', traversalZip),
    (e) => e instanceof CapabilityFault && e.code === 'ZIP_BOMB_REJECTED',
  );

  // CapabilityBus execution & Safe Mode isolation
  const testRoot = resolveTestRoot("tests");
  const dir = await mkdtemp(path.join(testRoot, '042-bus-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, 'report.docx'), docx);

  const bus = await CapabilityBus.open(dir, path.join(dir, 'blobs'));
  let safe = false;
  bus.attachExtensions({
    safe: () => safe,
    summary: () => '',
    definitions: () => [],
    search: async () => [],
    servers: () => [],
    skillEnabled: () => true,
    execute: async () => ({ proposal: { kind: 'mcp-action' } }),
    apply: async () => ({ summary: '', content: '' }),
  });
  bus.attachWebFetcher(async ({ url }) => ({
    finalUrl: url,
    status: 200,
    contentType: 'text/plain',
    title: 'Sample',
    markdown: 'Remote text',
    bytesRead: 11,
    truncated: false,
  }));

  assert.ok(bus.tools(new Set()).length <= 16);
  const loaded = new Set();
  await assert.rejects(
    () => bus.execute('parse_document', { file: 'report.docx' }, 'm0a', loaded, AbortSignal.timeout(5000)),
    (e) => e instanceof CapabilityFault && e.code === 'TOOL_NOT_LOADED',
  );
  await assert.rejects(
    () => bus.execute('web_fetch', { url: 'https://example.com' }, 'm0b', loaded, AbortSignal.timeout(5000)),
    (e) => e instanceof CapabilityFault && e.code === 'TOOL_NOT_LOADED',
  );

  const searchDoc = await bus.execute('search_capabilities', { query: 'parse_document' }, 'm0c', loaded, AbortSignal.timeout(5000));
  for (const name of searchDoc.loaded ?? []) loaded.add(name);
  const searchWeb = await bus.execute('search_capabilities', { query: 'web_fetch' }, 'm0d', loaded, AbortSignal.timeout(5000));
  for (const name of searchWeb.loaded ?? []) loaded.add(name);
  assert.ok(loaded.has('parse_document') && loaded.has('web_fetch'));

  const parseOut = await bus.execute('parse_document', { file: 'report.docx' }, 'm1', loaded, AbortSignal.timeout(5000));
  assert.ok('output' in parseOut && parseOut.output.content.includes('# Architecture & Spec'));

  const webOut = await bus.execute('web_fetch', { url: 'https://example.com' }, 'm2', loaded, AbortSignal.timeout(5000));
  assert.ok('output' in webOut && webOut.output.content.includes('[EXTERNAL_WEB_CONTENT'));

  safe = true;
  const safeSearch = await bus.execute('search_capabilities', { query: 'web_fetch' }, 'm2b', new Set(), AbortSignal.timeout(5000));
  assert.ok(!(safeSearch.loaded ?? []).includes('web_fetch'));
  assert.ok(!bus.tools(loaded).some((tool) => tool.name === 'web_fetch'));
  await assert.rejects(
    () => bus.execute('web_fetch', { url: 'https://example.com' }, 'm3', loaded, AbortSignal.timeout(5000)),
    (e) => e instanceof CapabilityFault && e.code === 'SAFE_MODE',
  );
  // parse_document stays available in Safe Mode because it reads authorized local files read-only
  const safeParse = await bus.execute('parse_document', { file: 'report.docx' }, 'm4', loaded, AbortSignal.timeout(5000));
  assert.ok('output' in safeParse && safeParse.output.content.includes('| Gateway | OK |'));
});
