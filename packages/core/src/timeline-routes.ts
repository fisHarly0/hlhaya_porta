import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import type { StudioAsset, TimelineRenderResult } from '@hlhaya-porta/contracts';
import { buildSrtText, FfmpegService, resolveBundledFfmpeg } from './ffmpeg-service.js';
import type { MemoryService } from './memory-service.js';
import { compileOmniPrompt } from './omni-compiler.js';
import {
  DesignContractSettings,
  dispatchHyperFramesAndDesignRoutes,
} from './hyperframes-routes.js';
import type { HyperFramesService } from './hyperframes-service.js';
import { PersonaStore, savePersonaInputSchema } from './persona-store.js';
import { ApiFault } from './store.js';
import type { StudioService } from './studio-service.js';

type Parse = <T>(req: IncomingMessage, schema: z.ZodType<T>, maxBytes?: number) => Promise<T>;

const tailLinkSchema = z.strictObject({
  sessionId: z.uuid(),
  videoAssetId: z.uuid(),
});

const omniCompileSchema = z.strictObject({
  sessionId: z.uuid(),
  rawPrompt: z.string().max(16000),
  mediaKind: z.enum(['image', 'video']),
  maxRefs: z.number().int().min(1).max(8).optional(),
  explicitRefs: z
    .array(
      z.strictObject({
        assetId: z.uuid(),
        role: z.enum([
          'first_frame',
          'last_frame',
          'style_ref',
          'subject_ref',
          'mask',
          'controlnet',
          'audio_track',
        ]),
        expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .max(8)
    .optional(),
});

const audioIngestSchema = z.strictObject({
  sessionId: z.uuid(),
  mimeType: z.enum(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mpeg', 'audio/ogg']),
  bytesBase64: z.string().min(16).max(32 * 1024 * 1024),
  label: z.string().max(160).optional(),
});

const timelineClipVideoSchema = z.strictObject({
  id: z.string().trim().min(1).max(120),
  assetId: z.uuid(),
  kind: z.enum(['video', 'image']),
  trimStartSec: z.number().min(0).max(3600),
  trimEndSec: z.number().min(0).max(3600),
  durationSec: z.number().min(0.2).max(600),
  personaIds: z.array(z.string().min(1).max(160)).max(16).optional(),
  label: z.string().max(200).optional(),
});

const timelineClipAudioSchema = z.strictObject({
  id: z.string().trim().min(1).max(120),
  assetId: z.uuid(),
  timelineStartSec: z.number().min(0).max(3600),
  trimStartSec: z.number().min(0).max(3600),
  durationSec: z.number().min(0.1).max(600),
  gainDb: z.number().min(-24).max(12),
  label: z.string().max(200).optional(),
});

const timelineCaptionSchema = z.strictObject({
  id: z.string().trim().min(1).max(120),
  startSec: z.number().min(0).max(3600),
  endSec: z.number().min(0).max(3600),
  speaker: z.string().max(120).optional(),
  text: z.string().max(1000),
});

export const timelineRenderInputSchema = z.strictObject({
  sessionId: z.uuid(),
  width: z.number().int().min(320).max(1920).optional(),
  height: z.number().int().min(240).max(1920).optional(),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]).optional(),
  subtitleMode: z.enum(['soft_mov_text', 'hard_burn_in', 'external_srt_only']).optional(),
  timeline: z.strictObject({
    videoClips: z.array(timelineClipVideoSchema).min(1).max(64),
    audioClips: z.array(timelineClipAudioSchema).max(16),
    captions: z.array(timelineCaptionSchema).max(256),
  }),
});

export interface PersonaAndTimelineDeps {
  personas: PersonaStore;
  ffmpeg: FfmpegService;
  studio: StudioService;
  memory: MemoryService;
  busFor: (sessionId: string) => CapabilityBus | undefined;
  designSettings?: DesignContractSettings;
  hyperframes?: HyperFramesService;
}

async function resolvePersonaScope(
  sessionId: string | undefined,
  deps: PersonaAndTimelineDeps,
): Promise<{ workspaceScope: string; isolatedClientRepo: boolean }> {
  if (!sessionId || !z.uuid().safeParse(sessionId).success) {
    return { workspaceScope: '', isolatedClientRepo: false };
  }
  const bus = deps.busFor(sessionId);
  if (!bus) {
    return { workspaceScope: '', isolatedClientRepo: false };
  }
  const { ctx } = await deps.memory.boundContext(sessionId, bus);
  return { workspaceScope: ctx.workspaceId, isolatedClientRepo: ctx.isolated };
}

export async function dispatchPersonaAndTimelineRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  parse: Parse,
  deps: PersonaAndTimelineDeps,
  signal?: AbortSignal,
): Promise<{ status: number; data: unknown } | 'handled' | undefined> {
  const pathname = url.pathname;
  const method = req.method ?? 'GET';

  if (deps.designSettings && deps.hyperframes) {
    const hf = await dispatchHyperFramesAndDesignRoutes(req, url, parse, {
      designSettings: deps.designSettings,
      hyperframes: deps.hyperframes,
      studio: deps.studio,
      busFor: deps.busFor,
    });
    if (hf) return hf;
  }

  if (pathname === '/api/personas' || pathname.startsWith('/api/personas/')) {
    const rawSeg = pathname.slice('/api/personas/'.length).trim();
    if (rawSeg.includes('/')) throw new ApiFault(404, 'NOT_FOUND');
    let id = '';
    if (rawSeg) {
      try {
        id = decodeURIComponent(rawSeg).trim();
      } catch {
        throw new ApiFault(400, 'INVALID_REQUEST');
      }
      if (!id || id.includes('/')) throw new ApiFault(400, 'INVALID_REQUEST');
    }
    const sessionParam = url.searchParams.get('sessionId') ?? undefined;
    if (!id && method === 'GET') {
      const scope = await resolvePersonaScope(sessionParam, deps);
      return { status: 200, data: deps.personas.list(scope.workspaceScope, scope.isolatedClientRepo) };
    }
    if (!id && method === 'POST') {
      const body = await parse(req, savePersonaInputSchema, 2 * 1024 * 1024);
      const scope = await resolvePersonaScope(body.sessionId ?? sessionParam, deps);
      return {
        status: 200,
        data: deps.personas.save(body, scope.workspaceScope, scope.isolatedClientRepo),
      };
    }
    if (id && method === 'GET') {
      const scope = await resolvePersonaScope(sessionParam, deps);
      return { status: 200, data: deps.personas.get(id, scope.workspaceScope, scope.isolatedClientRepo) };
    }
    if (id && method === 'DELETE') {
      const scope = await resolvePersonaScope(sessionParam, deps);
      return {
        status: 200,
        data: deps.personas.remove(id, scope.workspaceScope, scope.isolatedClientRepo),
      };
    }
    throw new ApiFault(404, 'NOT_FOUND');
  }

  if (pathname === '/api/studio/ffmpeg/info' && method === 'GET') {
    return { status: 200, data: await resolveBundledFfmpeg() };
  }

  if (pathname === '/api/studio/omni-compile' && method === 'POST') {
    const body = await parse(req, omniCompileSchema);
    const workspaceId = await deps.studio.key(body.sessionId);
    const scope = await resolvePersonaScope(body.sessionId, deps);
    return {
      status: 200,
      data: compileOmniPrompt(
        {
          rawPrompt: body.rawPrompt,
          workspaceId,
          isolatedClientRepo: scope.isolatedClientRepo,
          mediaKind: body.mediaKind,
          explicitRefs: body.explicitRefs,
          maxRefs: body.maxRefs,
        },
        { personas: deps.personas, studio: deps.studio.store },
      ),
    };
  }

  if (pathname === '/api/studio/audio/ingest' && method === 'POST') {
    const body = await parse(req, audioIngestSchema, 36 * 1024 * 1024);
    const workspaceId = await deps.studio.key(body.sessionId);
    const raw = Buffer.from(body.bytesBase64.replace(/^data:[^,]+,/, ''), 'base64');
    const canonicalMime =
      body.mimeType === 'audio/x-wav' || body.mimeType === 'audio/wave'
        ? 'audio/wav'
        : body.mimeType;
    const stored = await deps.studio.cas.put(raw, 'audio', canonicalMime);
    const asset: StudioAsset = {
      id: randomUUID(),
      kind: 'audio',
      mimeType: stored.mimeType,
      sha256: stored.sha256,
      byteLength: stored.byteLength,
      workspaceId,
      parentRefs: [],
      ...(body.label
        ? {
            recipe: {
              channelId: 'local-audio-import',
              driver: 'local-mock',
              prompt: body.label,
            },
          }
        : {}),
      createdAt: new Date().toISOString(),
    };
    return { status: 200, data: deps.studio.store.importAsset(asset) };
  }

  if (pathname === '/api/studio/shots/tail-link' && method === 'POST') {
    const body = await parse(req, tailLinkSchema);
    const workspaceId = await deps.studio.key(body.sessionId);
    const { frameAsset, width, height } = await deps.ffmpeg.extractVideoTailFrameToCas(
      body.videoAssetId,
      workspaceId,
      signal,
    );
    return {
      status: 200,
      data: {
        frameAssetId: frameAsset.id,
        frameSha256: frameAsset.sha256,
        width,
        height,
        asset: frameAsset,
      },
    };
  }

  if (pathname === '/api/studio/timeline/render' && method === 'POST') {
    const body = await parse(req, timelineRenderInputSchema, 2 * 1024 * 1024);
    const workspaceId = await deps.studio.key(body.sessionId);
    const rendered = await deps.ffmpeg.composeTimelineToMp4Cas(body, workspaceId, signal);
    const result: TimelineRenderResult & { asset: StudioAsset } = {
      videoAssetId: rendered.videoAsset.id,
      videoSha256: rendered.videoAsset.sha256,
      durationSec: rendered.durationSec,
      srtText: rendered.srtText,
      encoderUsed: rendered.encoderUsed,
      asset: rendered.videoAsset,
    };
    return { status: 200, data: result };
  }

  if (pathname === '/api/studio/timeline/srt' && method === 'POST') {
    const body = await parse(
      req,
      z.strictObject({
        captions: z.array(timelineCaptionSchema).max(256),
      }),
    );
    const srt = buildSrtText(body.captions);
    res.writeHead(200, {
      'Content-Type': 'application/x-subrip; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(srt);
    return 'handled';
  }

  return undefined;
}
