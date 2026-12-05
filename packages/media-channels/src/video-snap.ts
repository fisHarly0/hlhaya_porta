/**
 * Adapted and extended from nexu-io/open-design (apps/daemon/src/media-adapters/video.ts)
 * Copyright 2026 Open Design contributors
 * Licensed under the Apache License, Version 2.0 (see THIRD_PARTY_NOTICES.md).
 * Modifications for hlhaya_porta: added Kling family rules, coercive string-duration parsing,
 * explicit snappedNote audit trail, and strict pure-function integration with Studio prepare.
 */
import type { VideoModelFamily } from '@hlhaya-porta/contracts';

export interface VideoSnapCapability {
  family?: VideoModelFamily;
  supportedDurations?: number[];
  supportedSizes?: string[];
}

export interface VideoSnapInput {
  model: string;
  prompt: string;
  durationSec?: number | string;
  size?: string;
  resolution?: string;
  aspectRatio?: string;
  seed?: number;
  generateAudio?: boolean;
  firstFrameDataUrl?: string;
  lastFrameDataUrl?: string;
  capability?: VideoSnapCapability;
}

const VEO_VALID_SIZES = new Set(['1280x720', '720x1280', '1920x1080', '1080x1920']);
const SORA_DEFAULT_SIZES = ['1280x720', '720x1280', '1920x1080', '1080x1920'];
const KLING_VALID_RATIOS = new Set(['16:9', '9:16', '1:1']);

export function deriveVideoFamily(
  wireModel: string,
  cap?: VideoSnapCapability,
): VideoModelFamily {
  if (cap?.family) return cap.family;
  const m = wireModel.trim().toLowerCase();
  if (m.startsWith('doubao-seedance-') || m.includes('seedance')) return 'seedance';
  if (m.startsWith('wan') || m.startsWith('happyhorse')) return 'wan';
  if (m.startsWith('veo')) return 'veo';
  if (m.startsWith('kling')) return 'kling';
  return 'generic';
}

function defaultAllowedDurations(family: VideoModelFamily): number[] | undefined {
  if (family === 'veo') return [4, 6, 8];
  if (family === 'wan') return [5, 10];
  if (family === 'kling') return [5, 10];
  if (family === 'seedance') return [5, 10];
  return [4, 8, 12];
}

export function snapDuration(
  requested: number | string | undefined,
  allowed?: number[],
): number {
  const numeric =
    typeof requested === 'string' ? Number.parseFloat(requested.trim()) : requested;
  const req = typeof numeric === 'number' && Number.isFinite(numeric) ? numeric : 5;
  if (!allowed || allowed.length === 0) {
    return Math.min(12, Math.max(3, Math.round(req)));
  }
  return allowed.reduce(
    (best, v) => (Math.abs(v - req) < Math.abs(best - req) ? v : best),
    allowed[0]!,
  );
}

export function snapResolutionToken(
  resolution: string | undefined,
  size: string | undefined,
): string {
  const token = (resolution ?? '').trim().toLowerCase();
  if (/^(480|720|1080)p$/.test(token)) return token;
  const m = /^(\d+)\s*[xX\u00d7]\s*(\d+)$/.exec((size ?? resolution ?? '').trim());
  if (m) {
    const shortSide = Math.min(Number.parseInt(m[1]!, 10), Number.parseInt(m[2]!, 10));
    if (shortSide <= 480) return '480p';
    if (shortSide <= 720) return '720p';
    return '1080p';
  }
  return '720p';
}

export function snapVeoSize(size: string | undefined, aspectRatio?: string): string {
  const s = (size ?? '').trim().toLowerCase().replace('\u00d7', 'x');
  if (VEO_VALID_SIZES.has(s)) return s;
  const m = /^(\d+)\s*x\s*(\d+)$/.exec(s);
  if (m) {
    return Number.parseInt(m[2]!, 10) > Number.parseInt(m[1]!, 10) ? '720x1280' : '1280x720';
  }
  if (aspectRatio === '9:16' || aspectRatio === '2:3' || aspectRatio === '3:4') {
    return '720x1280';
  }
  return '1280x720';
}

export function snapSizeToSupported(
  size: string | undefined,
  supported: string[] | undefined,
): string | undefined {
  if (!supported || supported.length === 0) return size;
  const norm = (v: string) => v.trim().toLowerCase().replace('\u00d7', 'x');
  const s = norm(size ?? '');
  const exact = supported.find((v) => norm(v) === s);
  if (exact) return exact;
  const dims = /^(\d+)\s*x\s*(\d+)$/.exec(s);
  const portrait = dims ? Number.parseInt(dims[2]!, 10) > Number.parseInt(dims[1]!, 10) : false;
  const match = supported.find((v) => {
    const m = /^(\d+)\s*x\s*(\d+)$/.exec(norm(v));
    return m ? (Number.parseInt(m[2]!, 10) > Number.parseInt(m[1]!, 10)) === portrait : false;
  });
  return match ?? supported[0];
}

function snapKlingRatio(aspectRatio?: string, size?: string): string {
  if (aspectRatio && KLING_VALID_RATIOS.has(aspectRatio)) return aspectRatio;
  const m = /^(\d+)\s*x\s*(\d+)$/i.exec((size ?? '').trim());
  if (m) {
    const w = Number.parseInt(m[1]!, 10);
    const h = Number.parseInt(m[2]!, 10);
    if (w === h) return '1:1';
    return h > w ? '9:16' : '16:9';
  }
  return '16:9';
}

export function normalizeVideoRequestByFamily(input: VideoSnapInput): {
  wireModel: string;
  family: VideoModelFamily;
  body: Record<string, unknown>;
  durationSec: number;
  snappedNote?: string;
} {
  const wireModel = input.model.trim();
  const family = deriveVideoFamily(wireModel, input.capability);
  const allowedDurations =
    input.capability?.supportedDurations ?? defaultAllowedDurations(family);
  const durationSec = snapDuration(input.durationSec, allowedDurations);
  const notes: string[] = [];

  if (input.durationSec !== undefined && Number(input.durationSec) !== durationSec || typeof input.durationSec === 'string') {
    notes.push(`duration ${String(input.durationSec)} -> ${durationSec}s`);
  }

  let body: Record<string, unknown>;
  if (family === 'seedance') {
    const resToken = snapResolutionToken(input.resolution, input.size);
    if (input.size || (input.resolution && input.resolution !== resToken)) {
      notes.push(`resolution ${input.resolution ?? input.size} -> ${resToken}`);
    }
    const content: Array<Record<string, unknown>> = [{ type: 'text', text: input.prompt }];
    if (input.firstFrameDataUrl) {
      content.push({
        type: 'image_url',
        image_url: { url: input.firstFrameDataUrl },
        role: 'first_frame',
      });
    }
    if (input.lastFrameDataUrl) {
      content.push({
        type: 'image_url',
        image_url: { url: input.lastFrameDataUrl },
        role: 'last_frame',
      });
    }
    body = {
      model: wireModel,
      prompt: input.prompt,
      duration: durationSec,
      resolution: resToken,
      content,
    };
    if (input.aspectRatio) body.ratio = input.aspectRatio;
    if (typeof input.generateAudio === 'boolean') body.generate_audio = input.generateAudio;
    if (typeof input.seed === 'number') body.seed = input.seed;
  } else if (family === 'wan') {
    const resUpper = snapResolutionToken(input.resolution, input.size).toUpperCase();
    if (input.size || (input.resolution && input.resolution !== resUpper)) {
      notes.push(`resolution ${input.resolution ?? input.size} -> ${resUpper}`);
    }
    const wanInput: Record<string, unknown> = { prompt: input.prompt };
    if (input.firstFrameDataUrl) {
      const media: Array<Record<string, unknown>> = [
        { type: 'first_frame', url: input.firstFrameDataUrl },
      ];
      if (input.lastFrameDataUrl) {
        media.push({ type: 'last_frame', url: input.lastFrameDataUrl });
      }
      wanInput.media = media;
    }
    const parameters: Record<string, unknown> = {
      resolution: resUpper,
      duration: durationSec,
      prompt_extend: true,
      watermark: false,
    };
    if (input.aspectRatio) parameters.aspect_ratio = input.aspectRatio;
    if (typeof input.seed === 'number') parameters.seed = input.seed;
    body = { model: wireModel, input: wanInput, parameters };
  } else if (family === 'veo') {
    const veoSize = snapVeoSize(input.size, input.aspectRatio);
    if (input.size && input.size.toLowerCase() !== veoSize) {
      notes.push(`size ${input.size} -> ${veoSize}`);
    }
    if (input.aspectRatio) {
      notes.push(`omitted aspect_ratio=${input.aspectRatio} for veo`);
    }
    body = {
      model: wireModel,
      prompt: input.prompt,
      seconds: durationSec,
      size: veoSize,
    };
    if (typeof input.generateAudio === 'boolean') body.generate_audio = input.generateAudio;
    if (typeof input.seed === 'number') body.seed = input.seed;
  } else if (family === 'kling') {
    const ratio = snapKlingRatio(input.aspectRatio, input.size);
    if ((input.aspectRatio && input.aspectRatio !== ratio) || input.size) {
      notes.push(`aspect_ratio ${input.aspectRatio ?? input.size} -> ${ratio}`);
    }
    body = {
      model_name: wireModel,
      prompt: input.prompt,
      duration: String(durationSec),
      aspect_ratio: ratio,
      mode: 'std',
    };
    if (input.firstFrameDataUrl) body.image = input.firstFrameDataUrl;
    if (input.lastFrameDataUrl) body.image_tail = input.lastFrameDataUrl;
    if (typeof input.seed === 'number') body.seed = input.seed;
  } else {
    const supported = input.capability?.supportedSizes ?? SORA_DEFAULT_SIZES;
    const snappedSize = snapSizeToSupported(input.size, supported);
    if (input.size && snappedSize && input.size.toLowerCase() !== snappedSize.toLowerCase()) {
      notes.push(`size ${input.size} -> ${snappedSize}`);
    }
    if (input.aspectRatio) {
      notes.push(`omitted aspect_ratio=${input.aspectRatio} for generic`);
    }
    body = {
      model: wireModel,
      prompt: input.prompt,
      seconds: String(durationSec),
    };
    if (snappedSize) body.size = snappedSize;
    if (input.firstFrameDataUrl) body.input_reference = input.firstFrameDataUrl;
    if (typeof input.generateAudio === 'boolean') body.generate_audio = input.generateAudio;
    if (typeof input.seed === 'number') body.seed = input.seed;
  }

  return {
    wireModel,
    family,
    body,
    durationSec,
    snappedNote: notes.length > 0 ? `[${family}] ${notes.join('; ')}` : undefined,
  };
}
