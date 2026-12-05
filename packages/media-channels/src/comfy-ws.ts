import type {
  ComfyLivePreviewEvent,
  ComfyNodeDef,
  MediaReferenceRole,
} from '@hlhaya-porta/contracts';
import { api, join, json, object, string, type StudioHttp } from './studio-http.js';
import { MediaFault, requireMedia } from './wire.js';

const JPEG_MAGIC_0 = 0xff;
const JPEG_MAGIC_1 = 0xd8;
const PNG_MAGIC = Buffer.from('89504e47', 'hex');
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function detectPreviewMime(bytes: Uint8Array, declaredHint?: number | string): 'image/jpeg' | 'image/png' | null {
  if (bytes.byteLength < 8) return null;
  const isJpeg = bytes[0] === JPEG_MAGIC_0 && bytes[1] === JPEG_MAGIC_1;
  const isPng =
    bytes[0] === PNG_MAGIC[0] &&
    bytes[1] === PNG_MAGIC[1] &&
    bytes[2] === PNG_MAGIC[2] &&
    bytes[3] === PNG_MAGIC[3];
  if (!isJpeg && !isPng) return null;
  if (declaredHint === 1 || declaredHint === 'image/jpeg') return isJpeg ? 'image/jpeg' : null;
  if (declaredHint === 2 || declaredHint === 'image/png') return isPng ? 'image/png' : null;
  return isPng ? 'image/png' : 'image/jpeg';
}

export function decodeComfyBinaryFrame(
  buf: ArrayBuffer | Uint8Array,
): {
  eventType: 1 | 4;
  mimeType: 'image/jpeg' | 'image/png';
  meta?: Record<string, unknown>;
  imageBytes: Uint8Array;
} | null {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (bytes.byteLength < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eventType = view.getUint32(0, false);

  if (eventType === 1) {
    const formatCode = view.getUint32(4, false);
    const imageBytes = bytes.subarray(8);
    const mimeType = detectPreviewMime(imageBytes, formatCode === 1 || formatCode === 2 ? formatCode : undefined);
    if (!mimeType) return null;
    return { eventType: 1, mimeType, imageBytes };
  }

  if (eventType === 4) {
    const metaLen = view.getUint32(4, false);
    if (metaLen === 0 || metaLen > 64 * 1024 || 8 + metaLen + 8 > bytes.byteLength) return null;
    const metaBytes = bytes.subarray(8, 8 + metaLen);
    let meta: Record<string, unknown>;
    try {
      const parsed = JSON.parse(Buffer.from(metaBytes).toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      meta = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
    const imageBytes = bytes.subarray(8 + metaLen);
    const declaredType = typeof meta.image_type === 'string' ? meta.image_type : undefined;
    const mimeType = detectPreviewMime(imageBytes, declaredType);
    if (!mimeType) return null;
    return { eventType: 4, mimeType, meta, imageBytes };
  }

  return null;
}

export async function uploadComfyReference(
  http: StudioHttp,
  ref: {
    sha256: string;
    role: MediaReferenceRole;
    mimeType: string;
    bytes: Uint8Array;
  },
  originalRefFilename?: string,
): Promise<{ name: string; subfolder: string; type: string }> {
  const ext =
    ref.role === 'mask'
      ? 'png'
      : ref.mimeType === 'image/jpeg'
        ? 'jpg'
        : ref.mimeType === 'image/webp'
          ? 'webp'
          : 'png';
  const deterministicName = `porta_${ref.sha256.slice(0, 16)}.${ext}`;
  const form = new FormData();
  form.append(
    'image',
    new Blob([Uint8Array.from(ref.bytes)], { type: ref.role === 'mask' ? 'image/png' : ref.mimeType }),
    deterministicName,
  );
  form.append('type', 'input');
  form.append('overwrite', 'true');

  const route = ref.role === 'mask' ? 'upload/mask' : 'upload/image';
  if (ref.role === 'mask') {
    form.append(
      'original_ref',
      JSON.stringify({
        filename: originalRefFilename ?? deterministicName,
        subfolder: '',
        type: 'input',
      }),
    );
  }

  const res = await api(http, join(http.channel, route), 'POST', form);
  if (!res.ok) {
    await res.body?.cancel();
    throw new MediaFault('COMFY_UPLOAD_FAILED');
  }
  const out = await json(res);
  const name = string(out.name, 255) ?? deterministicName;
  const subfolder = typeof out.subfolder === 'string' ? out.subfolder.trim() : '';
  const type = string(out.type, 32) ?? 'input';
  requireMedia(
    !name.includes('..') &&
      !name.includes('/') &&
      !name.includes('\\') &&
      !subfolder.startsWith('/') &&
      !subfolder.includes('..') &&
      !subfolder.includes('\\'),
    'INVALID_PROVIDER_RESPONSE',
  );
  return { name, subfolder, type };
}

export async function interruptComfyPrompt(
  http: StudioHttp,
  promptId?: string,
): Promise<{ ok: boolean }> {
  const payload = promptId ? JSON.stringify({ prompt_id: promptId }) : JSON.stringify({});
  const res = await api(http, join(http.channel, 'interrupt'), 'POST', payload);
  await res.body?.cancel();
  if (!res.ok) throw new MediaFault('COMFY_INTERRUPT_FAILED');
  return { ok: true };
}

export async function freeComfyMemory(
  http: StudioHttp,
  opts: { unloadModels: boolean; freeMemory: boolean },
): Promise<{ ok: boolean }> {
  const body = JSON.stringify({
    unload_models: opts.unloadModels,
    free_memory: opts.freeMemory,
  });
  const res = await api(http, join(http.channel, 'free'), 'POST', body);
  await res.body?.cancel();
  if (!res.ok) throw new MediaFault('COMFY_FREE_FAILED');
  return { ok: true };
}

export async function fetchComfyObjectInfo(
  http: StudioHttp,
): Promise<Record<string, ComfyNodeDef>> {
  const res = await api(http, join(http.channel, 'object_info'), 'GET');
  if (!res.ok) {
    await res.body?.cancel();
    throw new MediaFault('COMFY_OBJECT_INFO_FAILED');
  }
  const raw = await json(res, true);
  const out = Object.create(null) as Record<string, ComfyNodeDef>;
  for (const [k, v] of Object.entries(raw)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = object(v) as ComfyNodeDef;
    }
  }
  return out;
}

export interface ComfyPreviewStreamOptions {
  endpointUrl: string;
  clientId: string;
  jobId: string;
  promptId?: string;
  getPromptId?: () => string | undefined;
  maxFps?: number;
  maxFrameBytes?: number;
  signal?: AbortSignal;
  onEvent: (event: ComfyLivePreviewEvent) => void;
  onClose?: () => void;
}

export function connectComfyPreviewStream(opts: ComfyPreviewStreamOptions): {
  close: () => void;
  ready: Promise<void>;
} {
  const base = new URL(opts.endpointUrl);
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  base.pathname = base.pathname.replace(/\/+$/, '') + '/ws';
  base.search = new URLSearchParams({ clientId: opts.clientId }).toString();

  const minIntervalMs = Math.max(50, Math.floor(1000 / (opts.maxFps ?? 4)));
  const maxFrameBytes = opts.maxFrameBytes ?? 512 * 1024;
  let lastFrameAt = 0;
  let closed = false;

  const ws = new WebSocket(base.href);
  ws.binaryType = 'arraybuffer';

  const close = () => {
    if (closed) return;
    closed = true;
    opts.onClose?.();
    try {
      ws.close();
    } catch {
      // 忽略关闭竞争异常
    }
  };
  opts.signal?.addEventListener('abort', close, { once: true });
  ws.addEventListener('close', close, { once: true });

  const ready = new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener(
      'error',
      () => {
        const wasClosed = closed;
        close();
        if (!wasClosed) reject(new MediaFault('COMFY_WS_ERROR'));
      },
      { once: true },
    );
  });

  const activePromptId = () => opts.getPromptId?.() ?? opts.promptId;

  ws.addEventListener('message', (ev) => {
    if (closed) return;
    const expectedPid = activePromptId();
    if (typeof ev.data === 'string') {
      try {
        const msg = JSON.parse(ev.data) as { type?: string; data?: Record<string, unknown> };
        const d = msg.data ?? {};
        const pid = typeof d.prompt_id === 'string' ? d.prompt_id : undefined;
        if (expectedPid && pid && pid !== expectedPid) return;
        if (msg.type === 'progress' && typeof d.value === 'number' && typeof d.max === 'number' && d.max > 0) {
          opts.onEvent({
            type: 'progress',
            jobId: opts.jobId,
            promptId: pid ?? expectedPid ?? '',
            nodeId: typeof d.node === 'string' ? d.node : undefined,
            step: d.value,
            maxSteps: d.max,
            progressPercent: Math.min(100, Math.round((d.value / d.max) * 100)),
          });
        } else if (msg.type === 'executing') {
          opts.onEvent({
            type: 'status',
            jobId: opts.jobId,
            remoteTaskId: pid ?? expectedPid,
            status: 'running',
            nodeId: typeof d.node === 'string' ? d.node : undefined,
          });
        }
      } catch {
        // 忽略未知文本帧
      }
      return;
    }

    const rawBuf =
      ev.data instanceof ArrayBuffer
        ? new Uint8Array(ev.data)
        : ArrayBuffer.isView(ev.data)
          ? new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength)
          : null;
    if (!rawBuf) return;

    const now = Date.now();
    if (now - lastFrameAt < minIntervalMs) return;
    const decoded = decodeComfyBinaryFrame(rawBuf);
    if (!decoded || decoded.imageBytes.byteLength > maxFrameBytes) return;
    const metaPid =
      decoded.meta && typeof decoded.meta.prompt_id === 'string'
        ? decoded.meta.prompt_id
        : undefined;
    if (expectedPid && metaPid && metaPid !== expectedPid) return;

    lastFrameAt = now;
    const b64 = Buffer.from(decoded.imageBytes).toString('base64');
    opts.onEvent({
      type: 'preview_frame',
      jobId: opts.jobId,
      promptId: metaPid ?? expectedPid,
      eventType: decoded.eventType,
      mimeType: decoded.mimeType,
      dataUrl: `data:${decoded.mimeType};base64,${b64}`,
      byteLength: decoded.imageBytes.byteLength,
      meta: decoded.meta,
    });
  });

  return { close, ready };
}
