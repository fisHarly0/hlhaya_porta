import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { end, fixture, folder, frame, post, remove, waitRun } from './util.mjs';

function buildMinimalZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, raw] of Object.entries(entries)) {
    const data = Buffer.from(raw, 'utf8');
    const comp = deflateRawSync(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(8, 8);
    lfh.writeUInt32LE(comp.length, 18);
    lfh.writeUInt32LE(data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lfh, nameBuf, comp);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    centrals.push(cd, nameBuf);
    offset += lfh.length + nameBuf.length + comp.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(entries).length, 8);
  eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

function buildMinimalPdf(streamText) {
  const comp = deflateSync(Buffer.from(streamText, 'latin1'));
  return Buffer.concat([
    Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${comp.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
    comp,
    Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
  ]);
}

test('042 Core：知识库索引 DOCX/PDF、URL 摘录入库与抗 sync 清除、聊天富文档挂载及 Agent 调用 parse_document/web_fetch', async (t) => {
  const root = await folder();
  t.after(() => remove(root));
  await mkdir(path.join(root, 'docs'), { recursive: true });

  const docxBytes = buildMinimalZip({
    'word/document.xml':
      '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>PortaQ4Plan</w:t></w:r></w:p><w:p><w:r><w:t>Milestone QuantumRelayReady deployed safely.</w:t></w:r></w:p></w:body></w:document>',
  });
  const pdfBytes = buildMinimalPdf('BT (PdfArchitectureToken9988 summary) Tj ET');
  await writeFile(path.join(root, 'docs', 'plan.docx'), docxBytes);
  await writeFile(path.join(root, 'docs', 'arch.pdf'), pdfBytes);

  const webServer = http.createServer((req, res) => {
    if (req.url === '/handbook') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>WebGuide042</title></head><body><article><h1>Remote Handbook</h1><p>UniqueRemoteFact7766 is verified online.</p></article></body></html>');
      return;
    }
    res.writeHead(404);
    res.end();
  });
  webServer.listen(0, '127.0.0.1');
  await once(webServer, 'listening');
  t.after(() => {
    webServer.closeAllConnections();
    webServer.close();
  });
  const remoteUrl = `http://127.0.0.1:${webServer.address().port}/handbook`;

  const { api } = await fixture(
    t,
    (res, _body, n) => {
      if (n === 1) {
        res.writeHead(200);
        res.write(
          frame({
            tool_calls: [
              {
                id: 'tc-search-doc',
                index: 0,
                function: { name: 'search_capabilities', arguments: JSON.stringify({ query: 'parse_document' }) },
              },
              {
                id: 'tc-search-web',
                index: 1,
                function: { name: 'search_capabilities', arguments: JSON.stringify({ query: 'web_fetch' }) },
              },
            ],
          }),
        );
        res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`);
        return;
      }
      if (n === 2) {
        res.writeHead(200);
        res.write(
          frame({
            tool_calls: [
              {
                id: 'tc-doc',
                index: 0,
                function: { name: 'parse_document', arguments: JSON.stringify({ file: 'docs/plan.docx' }) },
              },
              {
                id: 'tc-web',
                index: 1,
                function: { name: 'web_fetch', arguments: JSON.stringify({ url: remoteUrl }) },
              },
            ],
          }),
        );
        res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.writeHead(200);
      res.write(frame({ content: 'DONE_042_AGENT' }));
      end(res);
    },
    { trustedRoots: [root], allowLoopbackWebFetch: true },
  );

  const s = (await api('/api/sessions', post({ workspacePath: root }))).data;

  // 1. Knowledge Vault sync indexes DOCX + PDF
  const sync1 = await api('/api/knowledge/sync', post({ sessionId: s.id }));
  assert.equal(sync1.status, 200);
  assert.equal(sync1.data.totalFiles, 2);

  const qDocx = await api('/api/knowledge/query', post({ sessionId: s.id, query: 'QuantumRelayReady' }));
  assert.equal(qDocx.status, 200);
  assert.equal(qDocx.data.hits[0]?.relativePath, 'docs/plan.docx');

  const qPdf = await api('/api/knowledge/query', post({ sessionId: s.id, query: 'PdfArchitectureToken9988' }));
  assert.equal(qPdf.status, 200);
  assert.equal(qPdf.data.hits[0]?.relativePath, 'docs/arch.pdf');

  // 2. Knowledge Vault URL import persists & survives local sync
  const imp = await api('/api/knowledge/import-url', post({ sessionId: s.id, url: remoteUrl }));
  assert.equal(imp.status, 200);
  assert.ok(imp.data.relativePath.startsWith('web/'));
  assert.equal(imp.data.title, 'WebGuide042');

  const sync2 = await api('/api/knowledge/sync', post({ sessionId: s.id }));
  assert.equal(sync2.data.removedFiles, 0, 'sync() must preserve web/ snapshots');
  assert.equal(sync2.data.totalFiles, 3);

  const qWeb = await api('/api/knowledge/query', post({ sessionId: s.id, query: 'UniqueRemoteFact7766' }));
  assert.ok(qWeb.data.hits[0]?.relativePath.startsWith('web/'));

  // 3. Safe Mode blocks knowledge import-url
  await api(`/api/sessions/${s.id}/extensions/safe-mode`, post({ enabled: true }));
  const impSafe = await api('/api/knowledge/import-url', post({ sessionId: s.id, url: remoteUrl }));
  assert.equal(impSafe.status, 403);
  assert.equal(impSafe.error.code, 'SAFE_MODE');
  await api(`/api/sessions/${s.id}/extensions/safe-mode`, post({ enabled: false }));

  // 4. Chat attachment prepareDocument handles base64 DOCX
  const att = await api(
    '/api/attachments/document',
    post({ fileName: 'plan.docx', bytesBase64: docxBytes.toString('base64') }),
  );
  assert.equal(att.status, 200);
  assert.ok(att.data.content.includes('QuantumRelayReady'));

  // 5. Main Agent turn invokes parse_document + web_fetch
  const turn = (await api(`/api/sessions/${s.id}/turns`, post({ clientTurnId: randomUUID(), text: 'read doc and web' }))).data.run;
  await waitRun(api, turn.runId, 'completed');
  const detail = (await api(`/api/sessions/${s.id}`)).data;
  const toolOutputs = detail.messages
    .filter((m) => m.role === 'tool')
    .flatMap((m) => m.parts.map((p) => p.toolResult?.content ?? ''));
  assert.ok(toolOutputs.some((c) => c.includes('QuantumRelayReady')));
  assert.ok(toolOutputs.some((c) => c.includes('UniqueRemoteFact7766')));
});
