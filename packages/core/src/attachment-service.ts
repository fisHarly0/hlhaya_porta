import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import { z } from 'zod';
import { CapabilityFault, isBinaryRichDocumentPath, isRichDocumentPath, MAX_RICH_DOC_BYTES, parseDocumentBytes } from '@hlhaya-porta/capability-bus';
import { inspectStudioAsset, MediaFault } from '@hlhaya-porta/media-channels';
import {
  redactSecrets,
  type ChatDocAttachment,
  type ChatImageAttachment,
  type ChatImageBytes,
  type ChatImageMimeType,
  type ChatMessage,
  type PrepareChatDocInput,
  type UploadChatImageInput,
} from '@hlhaya-porta/contracts';
import type { StudioCas } from './studio-cas.js';
import { ApiFault } from './store.js';

export const MAX_CHAT_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_CHAT_IMAGES_PER_TURN = 4;
export const MAX_CHAT_DOC_LINES = 400;
export const MAX_CHAT_DOC_BYTES = 32 * 1024;
export const MAX_CHAT_DOCS_PER_TURN = 4;

const ALLOWED_IMAGE_MIMES = new Set<ChatImageMimeType>(['image/png', 'image/jpeg', 'image/webp']);
const ALLOWED_DOC_EXT = /\.(?:md|txt|json|csv|tsv|log|html|htm|pdf|docx|xlsx|pptx)$/i;

export const uploadChatImageInput = z.strictObject({
  mimeType: z.string().trim().max(80).optional(),
  bytesBase64: z.string().min(1).max(16 * 1024 * 1024),
  fileName: z.string().trim().max(240).optional(),
}) satisfies z.ZodType<UploadChatImageInput>;

export const prepareChatDocInput = z
  .strictObject({
    fileName: z.string().trim().min(1).max(240),
    text: z.string().max(4 * 1024 * 1024).optional(),
    bytesBase64: z.string().min(1).max(12 * 1024 * 1024).optional(),
  })
  .refine((v) => v.text !== undefined || v.bytesBase64 !== undefined, {
    message: '必须提供文本或文档二进制内容',
  }) satisfies z.ZodType<PrepareChatDocInput>;

export const chatImagesInput = z
  .array(
    z.strictObject({
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
      byteLength: z.int().min(1).max(MAX_CHAT_IMAGE_BYTES),
      width: z.int().positive().optional(),
      height: z.int().positive().optional(),
      fileName: z.string().max(240).optional(),
    }),
  )
  .max(MAX_CHAT_IMAGES_PER_TURN);

export const chatDocsInput = z
  .array(
    z.strictObject({
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      fileName: z.string().min(1).max(240),
      byteLength: z.int().min(0).max(MAX_CHAT_DOC_BYTES + 256),
      totalLines: z.int().min(1),
      includedLines: z.int().min(1).max(MAX_CHAT_DOC_LINES),
      truncated: z.boolean(),
      content: z.string().max(MAX_CHAT_DOC_BYTES + 512),
    }),
  )
  .max(MAX_CHAT_DOCS_PER_TURN);

async function parseLargeJson<T>(req: IncomingMessage, shape: z.ZodType<T>, maxBytes = 16 * 1024 * 1024): Promise<T> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const part of req) {
    size += part.length;
    if (size > maxBytes) throw new ApiFault(413, 'BODY_TOO_LARGE');
    chunks.push(part);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new ApiFault(400, 'INVALID_JSON');
  }
  const parsed = shape.safeParse(body);
  if (!parsed.success) throw new ApiFault(400, 'INVALID_REQUEST');
  return parsed.data;
}

export class AttachmentService {
  constructor(private cas: StudioCas) {}

  async uploadImage(input: UploadChatImageInput): Promise<ChatImageAttachment> {
    const raw = input.bytesBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
    if (!raw || !/^[A-Za-z0-9+/=]+$/.test(raw)) {
      throw new ApiFault(400, 'INVALID_IMAGE_BASE64');
    }
    const bytes = Buffer.from(raw, 'base64');
    if (bytes.length === 0) throw new ApiFault(400, 'INVALID_IMAGE_BYTES');
    if (bytes.length > MAX_CHAT_IMAGE_BYTES) throw new ApiFault(413, 'IMAGE_TOO_LARGE');

    let inspected: ReturnType<typeof inspectStudioAsset>;
    try {
      inspected = inspectStudioAsset(bytes, 'image', input.mimeType);
    } catch (e) {
      throw new ApiFault(400, e instanceof MediaFault ? e.code : 'INVALID_IMAGE_FORMAT');
    }
    if (!ALLOWED_IMAGE_MIMES.has(inspected.mimeType as ChatImageMimeType)) {
      throw new ApiFault(400, 'UNSUPPORTED_IMAGE_MIME');
    }

    const stored = await this.cas.put(bytes, 'image', inspected.mimeType);
    const cleanName = input.fileName ? path.basename(input.fileName).slice(0, 120) : undefined;

    return {
      sha256: stored.sha256,
      mimeType: inspected.mimeType as ChatImageMimeType,
      byteLength: stored.byteLength,
      ...(inspected.width ? { width: inspected.width } : {}),
      ...(inspected.height ? { height: inspected.height } : {}),
      ...(cleanName ? { fileName: cleanName } : {}),
    };
  }

  async readImage(sha256: string): Promise<ChatImageBytes> {
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new ApiFault(400, 'INVALID_ASSET_HASH');
    let bytes: Buffer;
    try {
      bytes = await this.cas.read(sha256);
    } catch {
      throw new ApiFault(404, 'IMAGE_ATTACHMENT_NOT_FOUND');
    }
    if (bytes.length > MAX_CHAT_IMAGE_BYTES) throw new ApiFault(413, 'IMAGE_TOO_LARGE');
    const inspected = inspectStudioAsset(bytes, 'image');
    if (!ALLOWED_IMAGE_MIMES.has(inspected.mimeType as ChatImageMimeType)) {
      throw new ApiFault(400, 'UNSUPPORTED_IMAGE_MIME');
    }
    return {
      sha256,
      mimeType: inspected.mimeType as ChatImageMimeType,
      bytesBase64: bytes.toString('base64'),
    };
  }

  prepareDocument(input: PrepareChatDocInput): ChatDocAttachment {
    const cleanName = path.basename(input.fileName.trim());
    if (!cleanName || !ALLOWED_DOC_EXT.test(cleanName)) {
      throw new ApiFault(400, 'UNSUPPORTED_DOC_TYPE');
    }

    let docText = '';
    if (input.bytesBase64 !== undefined) {
      const rawB64 = input.bytesBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
      if (!rawB64 || !/^[A-Za-z0-9+/=]+$/.test(rawB64)) {
        throw new ApiFault(400, 'DOCUMENT_PARSE_FAILED');
      }
      const bytes = Buffer.from(rawB64, 'base64');
      if (bytes.length === 0) throw new ApiFault(400, 'DOCUMENT_PARSE_FAILED');
      if (bytes.length > MAX_RICH_DOC_BYTES) throw new ApiFault(413, 'DOCUMENT_TOO_LARGE');
      if (isRichDocumentPath(cleanName)) {
        try {
          const parsed = parseDocumentBytes(cleanName, bytes);
          docText = parsed.markdown;
          if (!docText.trim()) throw new ApiFault(400, 'DOCUMENT_PARSE_FAILED');
        } catch (err) {
          if (err instanceof ApiFault) throw err;
          throw new ApiFault(400, err instanceof CapabilityFault ? err.code : 'DOCUMENT_PARSE_FAILED');
        }
      } else {
        if (bytes.includes(0)) throw new ApiFault(400, 'BINARY_DOCUMENT_REJECTED');
        try {
          docText = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
          throw new ApiFault(400, 'DOCUMENT_PARSE_FAILED');
        }
      }
    } else if (input.text !== undefined) {
      if (isBinaryRichDocumentPath(cleanName)) {
        throw new ApiFault(400, 'DOCUMENT_PARSE_FAILED');
      }
      if (input.text.includes('\0')) {
        throw new ApiFault(400, 'BINARY_DOCUMENT_REJECTED');
      }
      if (isRichDocumentPath(cleanName)) {
        try {
          docText = parseDocumentBytes(cleanName, Buffer.from(input.text, 'utf8')).markdown;
        } catch (err) {
          throw new ApiFault(400, err instanceof CapabilityFault ? err.code : 'DOCUMENT_PARSE_FAILED');
        }
      } else {
        docText = input.text;
      }
    }

    const scrubbed = redactSecrets(docText.replace(/\r\n/g, '\n').replace(/\r/g, '\n')).text;
    const allLines = scrubbed.split('\n');
    const totalLines = Math.max(1, allLines.length);

    const keptLines: string[] = [];
    let byteCount = 0;
    let truncated = false;

    for (let i = 0; i < allLines.length; i++) {
      if (keptLines.length >= MAX_CHAT_DOC_LINES) {
        truncated = true;
        break;
      }
      const row = allLines[i]!;
      const rowBytes = Buffer.byteLength(row, 'utf8') + (keptLines.length > 0 ? 1 : 0);
      if (byteCount + rowBytes > MAX_CHAT_DOC_BYTES) {
        if (keptLines.length === 0) {
          keptLines.push(row.slice(0, MAX_CHAT_DOC_BYTES));
          byteCount = Buffer.byteLength(keptLines[0]!, 'utf8');
        }
        truncated = true;
        break;
      }
      keptLines.push(row);
      byteCount += rowBytes;
    }

    const content = keptLines.join('\n');
    const sha256 = createHash('sha256').update(content, 'utf8').digest('hex');

    return {
      sha256,
      fileName: cleanName,
      byteLength: Buffer.byteLength(content, 'utf8'),
      totalLines,
      includedLines: Math.max(1, keptLines.length),
      truncated,
      content,
    };
  }

  async verifyAndBuildDocEvidence(
    images?: ChatImageAttachment[],
    docs?: ChatDocAttachment[],
  ): Promise<string | undefined> {
    if (images?.length) {
      if (images.length > MAX_CHAT_IMAGES_PER_TURN) throw new ApiFault(400, 'TOO_MANY_IMAGES');
      for (const img of images) {
        const loaded = await this.readImage(img.sha256);
        if (loaded.mimeType !== img.mimeType) throw new ApiFault(400, 'IMAGE_MIME_MISMATCH');
      }
    }
    if (!docs?.length) return undefined;
    if (docs.length > MAX_CHAT_DOCS_PER_TURN) throw new ApiFault(400, 'TOO_MANY_DOCUMENTS');

    return docs
      .map((d) => {
        const cleanName = path.basename(d.fileName);
        if (!ALLOWED_DOC_EXT.test(cleanName)) throw new ApiFault(400, 'UNSUPPORTED_DOC_TYPE');
        const safeText = redactSecrets(d.content).text;
        const rangeTag = d.truncated
          ? `前 ${d.includedLines}/${d.totalLines} 行（超长已安全截断）`
          : `共 ${d.includedLines} 行`;
        return `[参考文档 ${cleanName} · ${rangeTag} · sha256:${d.sha256}]\n${safeText}`;
      })
      .join('\n\n');
  }

  async hydrateMessages(messages: ChatMessage[]): Promise<ChatMessage[]> {
    const needsHydration = messages.some((m) =>
      m.parts.some((p) => p.type === 'image' && !p.bytesBase64),
    );
    if (!needsHydration) return messages;

    const out: ChatMessage[] = [];
    for (const m of messages) {
      const hasImg = m.parts.some((p) => p.type === 'image' && !p.bytesBase64);
      if (!hasImg) {
        out.push(m);
        continue;
      }
      const nextParts = await Promise.all(
        m.parts.map(async (p) => {
          if (p.type !== 'image' || p.bytesBase64) return p;
          const loaded = await this.readImage(p.sha256);
          return { ...p, bytesBase64: loaded.bytesBase64 };
        }),
      );
      out.push({ ...m, parts: nextParts });
    }
    return out;
  }

  async route(req: IncomingMessage, url: URL): Promise<{ status: number; data: unknown } | undefined> {
    const p = url.pathname;
    const method = req.method;

    if (p === '/api/attachments/image' && method === 'POST') {
      const body = await parseLargeJson(req, uploadChatImageInput);
      return { status: 201, data: await this.uploadImage(body) };
    }
    if (p.startsWith('/api/attachments/image/') && method === 'GET') {
      const sha = p.slice('/api/attachments/image/'.length);
      return { status: 200, data: await this.readImage(sha) };
    }
    if (p === '/api/attachments/document' && method === 'POST') {
      const body = await parseLargeJson(req, prepareChatDocInput, 12 * 1024 * 1024);
      return { status: 200, data: this.prepareDocument(body) };
    }
    return undefined;
  }
}
