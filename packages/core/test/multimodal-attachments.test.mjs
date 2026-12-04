import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { fixture, frame, post, waitRun } from './util.mjs';

function makeValidPng(r = 90, g = 40, b = 180) {
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.from([0, r, g, b, r, g, b, 0, r, g, b, r, g, b]);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const sha256 = (b) => createHash('sha256').update(b).digest('hex');

test('019 图像魔数校验、CAS 去重、伪装/超限拦截、长文档脱敏截断及多模态回合出站核验', { timeout: 90000 }, async (t) => {
  const receivedBodies = [];
  const f = await fixture(t, (res, body) => {
    receivedBodies.push(body);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(frame({ content: 'VISION_AND_DOC_OK' }));
    res.end('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n');
  });

  // 1. 伪装成 PNG 的非法魔数字节必须被拒绝
  const fakePng = await f.api(
    '/api/attachments/image',
    post({
      mimeType: 'image/png',
      bytesBase64: Buffer.from('not-a-real-png-header-at-all').toString('base64'),
      fileName: 'fake.png',
    }),
  );
  assert.equal(fakePng.status, 400);

  // 2. 真实合法 PNG 上传与 CAS 去重
  const png = makeValidPng(12, 200, 88);
  const expectedImgSha = sha256(png);
  const up1 = await f.api(
    '/api/attachments/image',
    post({
      mimeType: 'image/png',
      bytesBase64: png.toString('base64'),
      fileName: 'screen-1.png',
    }),
  );
  assert.equal(up1.status, 201);
  assert.equal(up1.data.sha256, expectedImgSha);
  assert.equal(up1.data.width, 2);
  assert.equal(up1.data.height, 2);

  const upDup = await f.api(
    '/api/attachments/image',
    post({
      mimeType: 'image/png',
      bytesBase64: png.toString('base64'),
      fileName: 'screen-dup.png',
    }),
  );
  assert.equal(upDup.data.sha256, expectedImgSha);

  // 3. 文档切片：拒绝不支持后缀与二进制 NUL，对 450 行含敏感串文档执行脱敏与 400 行边界截断
  const badExt = await f.api('/api/attachments/document', post({ fileName: 'malware.exe', text: 'abc' }));
  assert.equal(badExt.status, 400);
  const badNul = await f.api('/api/attachments/document', post({ fileName: 'bad.log', text: 'line1\0line2' }));
  assert.equal(badNul.status, 400);

  const syntheticSecret = ['sk', 'proj', 'docsecret9876543210abcdef'].join('-');
  const bigLines = Array.from({ length: 450 }, (_, i) =>
    i === 2 ? `line-3 token=${syntheticSecret}` : `log-entry-${i + 1}`,
  ).join('\n');
  const docRes = await f.api('/api/attachments/document', post({ fileName: 'server.log', text: bigLines }));
  assert.equal(docRes.status, 200);
  assert.equal(docRes.data.truncated, true);
  assert.equal(docRes.data.totalLines, 450);
  assert.equal(docRes.data.includedLines, 400);
  assert.ok(!docRes.data.content.includes('docsecret9876543210abcdef'), '文档切片必须经过脱敏');
  assert.ok(!docRes.data.content.includes('log-entry-401'), '第 401 行及之后应被安全截断');

  // 4. 在会话回合中同时附带 CAS 图像与截断文档发送，核对上游收到的原始图像字节 SHA-256
  const sess = (await f.api('/api/sessions', post({ title: '019 多模态验证' }))).data;
  const turn = (
    await f.api(
      `/api/sessions/${sess.id}/turns`,
      post({
        clientTurnId: randomUUID(),
        text: '请分析附图与日志',
        images: [up1.data],
        documents: [docRes.data],
      }),
    )
  ).data.run;
  await waitRun(f.api, turn.runId, 'completed');

  assert.equal(receivedBodies.length, 1);
  const wireContent = receivedBodies[0].messages[0].content;
  assert.equal(Array.isArray(wireContent), true);
  assert.match(wireContent[0].text, /参考文档 server\.log · 前 400\/450 行/);
  assert.ok(!wireContent[0].text.includes('docsecret9876543210abcdef'));
  const wireImgB64 = wireContent[1].image_url.url.replace(/^data:image\/png;base64,/, '');
  assert.equal(sha256(Buffer.from(wireImgB64, 'base64')), expectedImgSha);
});
