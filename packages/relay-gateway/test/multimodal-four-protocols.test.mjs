import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { clientInput } from '../dist/client-input.js';
import { makeRequest } from '../dist/request.js';

function makeValidPng(r = 20, g = 120, b = 220) {
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rawScanline = Buffer.from([0, r, g, b]);
  const idat = deflateSync(rawScanline);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const sha256 = (b) => createHash('sha256').update(b).digest('hex');

test('019 四大协议出站与入站多模态图像字节级往返核验（openai-chat / openai-responses / anthropic-messages / gemini-native）', () => {
  const pngBytes = makeValidPng(42, 168, 96);
  const expectedSha = sha256(pngBytes);
  const b64 = pngBytes.toString('base64');

  const invokeReq = {
    requestId: 'req-mm-1',
    model: 'vision-pro',
    staticSystemPrefix: 'System prompt',
    messages: [
      {
        id: 'm1',
        ordinal: 1,
        role: 'user',
        commitState: 'committed',
        createdAt: new Date().toISOString(),
        parts: [
          { type: 'text', text: 'Inspect this screenshot' },
          { type: 'image', sha256: expectedSha, mimeType: 'image/png', bytesBase64: b64, byteLength: pngBytes.length },
        ],
      },
    ],
  };

  const baseChannel = {
    id: 'ch1',
    name: 'Test',
    baseUrl: 'http://127.0.0.1:19999/v1',
    credentialRef: 'ref1',
    enabled: true,
    priority: 1,
  };

  // 1. openai-chat
  const chatWire = JSON.parse(makeRequest({ ...baseChannel, protocol: 'openai-chat' }, invokeReq, 'vision-pro', 'k').body);
  const chatUserContent = chatWire.messages[1].content;
  assert.equal(Array.isArray(chatUserContent), true);
  assert.equal(chatUserContent[0].type, 'text');
  assert.equal(chatUserContent[1].type, 'image_url');
  const chatDecoded = Buffer.from(chatUserContent[1].image_url.url.split(',')[1], 'base64');
  assert.equal(sha256(chatDecoded), expectedSha);

  const chatParsed = clientInput('openai-chat', 'vision-pro', chatWire);
  const chatImgPart = chatParsed.messages.find((m) => m.role === 'user').parts.find((p) => p.type === 'image');
  assert.equal(chatImgPart.sha256, expectedSha);

  // 2. openai-responses
  const respWire = JSON.parse(makeRequest({ ...baseChannel, protocol: 'openai-responses' }, invokeReq, 'vision-pro', 'k').body);
  const respContent = respWire.input[0].content;
  assert.equal(respContent[0].type, 'input_text');
  assert.equal(respContent[1].type, 'input_image');
  const respDecoded = Buffer.from(respContent[1].image_url.split(',')[1], 'base64');
  assert.equal(sha256(respDecoded), expectedSha);

  const respParsed = clientInput('openai-responses', 'vision-pro', respWire);
  const respImgPart = respParsed.messages[0].parts.find((p) => p.type === 'image');
  assert.equal(respImgPart.sha256, expectedSha);

  // 3. anthropic-messages
  const anthWire = JSON.parse(makeRequest({ ...baseChannel, protocol: 'anthropic-messages' }, invokeReq, 'vision-pro', 'k').body);
  const anthContent = anthWire.messages[0].content;
  assert.equal(anthContent[1].type, 'image');
  assert.equal(anthContent[1].source.media_type, 'image/png');
  assert.equal(sha256(Buffer.from(anthContent[1].source.data, 'base64')), expectedSha);

  const anthParsed = clientInput('anthropic-messages', 'vision-pro', anthWire);
  assert.equal(anthParsed.messages[0].parts.find((p) => p.type === 'image').sha256, expectedSha);

  // 4. gemini-native
  const gemWire = JSON.parse(
    makeRequest({ ...baseChannel, baseUrl: 'http://127.0.0.1:19999/v1beta', protocol: 'gemini-native' }, invokeReq, 'vision-pro', 'k').body,
  );
  const gemParts = gemWire.contents[0].parts;
  assert.equal(gemParts[1].inlineData.mimeType, 'image/png');
  assert.equal(sha256(Buffer.from(gemParts[1].inlineData.data, 'base64')), expectedSha);

  const gemParsed = clientInput('gemini-native', 'vision-pro', gemWire);
  assert.equal(gemParsed.messages[0].parts.find((p) => p.type === 'image').sha256, expectedSha);
});
