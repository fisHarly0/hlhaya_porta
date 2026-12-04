import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { isWorkspacePathAllowed, type CapabilityBus } from '@hlhaya-porta/capability-bus';
import type {
  ExportStoryboardInput,
  ExportStoryboardResult,
  SaveStoryboardInput,
  StoryboardProject,
  StoryboardShot,
  StudioAsset,
  StudioMaskUploadInput,
  StudioRef,
} from '@hlhaya-porta/contracts';
import { workspaceId } from './file-ledger.js';
import { mediaAssert, sha256, StudioCas } from './studio-cas.js';
import { StudioStore } from './studio-store.js';

const MAX_MASK_BYTES = 4 * 1024 * 1024;
const id = z.uuid();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const safeRel = z
  .string()
  .min(1)
  .max(512)
  .refine((s) =>
    s
      .split('/')
      .every((part) => part && part !== '.' && part !== '..' && !/[\\:<>"?*|\x00-\x1f]/.test(part)),
  );
const line = z.number().int().positive().max(131073);
const docSchema = z
  .strictObject({
    relativePath: safeRel,
    startLine: line.optional(),
    endLine: line.optional(),
  })
  .refine(
    (s) =>
      (s.startLine === undefined && s.endLine === undefined) ||
      (!!s.startLine && !!s.endLine && s.startLine <= s.endLine),
  );

export const studioMaskUploadInput = z.strictObject({
  sessionId: id,
  parentAssetId: id.optional(),
  bytesBase64: z.string().min(8).max(Math.ceil((MAX_MASK_BYTES * 4) / 3) + 64),
}) satisfies z.ZodType<StudioMaskUploadInput>;

export const storyboardSaveInput = z.strictObject({
  sessionId: id,
  title: z.string().trim().min(1).max(160),
  shots: z
    .array(
      z.strictObject({
        id,
        title: z.string().trim().min(1).max(120),
        prompt: z.string().max(16000),
        document: docSchema.optional(),
        boundDocSha256: hash.optional(),
        firstFrameJobId: id.optional(),
        firstFrameAssetId: id.optional(),
        videoJobId: id.optional(),
        videoAssetId: id.optional(),
      }),
    )
    .max(32),
}) satisfies z.ZodType<SaveStoryboardInput>;

export const storyboardExportInput = z.strictObject({
  sessionId: id,
  relativeDir: safeRel,
}) satisfies z.ZodType<ExportStoryboardInput>;

function extForMime(mimeType: string): string {
  switch (mimeType) {
    case 'image/png':
      return '.png';
    case 'image/jpeg':
      return '.jpg';
    case 'image/webp':
      return '.webp';
    case 'video/mp4':
      return '.mp4';
    case 'video/webm':
      return '.webm';
    case 'video/x-msvideo':
      return '.avi';
    default:
      return '.bin';
  }
}

async function ensureSafeWorkspaceSubdir(bus: CapabilityBus, relativeDir: string): Promise<string> {
  mediaAssert(isWorkspacePathAllowed(relativeDir), 'EXPORT_PATH_DENIED', 403);
  await bus.workspace.verify();
  const segments = relativeDir.split('/');
  mediaAssert(
    segments.every((seg) => seg !== '.git' && !seg.toLowerCase().startsWith('.env')),
    'EXPORT_PATH_DENIED',
    403,
  );
  let cur = bus.workspace.root;
  for (const seg of segments) {
    cur = path.join(cur, seg);
    try {
      const st = await fs.lstat(cur);
      mediaAssert(!st.isSymbolicLink() && st.isDirectory(), 'EXPORT_PATH_SYMLINK_OR_FILE', 403);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      await fs.mkdir(cur, { mode: 0o700 });
    }
  }
  const realTarget = await fs.realpath(cur);
  const relBack = path.relative(bus.workspace.root, realTarget);
  mediaAssert(
    Boolean(relBack) && !relBack.startsWith('..') && !path.isAbsolute(relBack),
    'EXPORT_PATH_ESCAPE',
    403,
  );
  return realTarget;
}

export class StudioV2Service {
  constructor(
    private readonly store: StudioStore,
    private readonly cas: StudioCas,
    private readonly getBus: (sessionId: string) => Promise<CapabilityBus>,
  ) {}

  async uploadMask(input: StudioMaskUploadInput): Promise<StudioAsset> {
    const bus = await this.getBus(input.sessionId);
    const ws = workspaceId(bus);
    const cleaned = input.bytesBase64.replace(/^data:image\/png;base64,/i, '').trim();
    mediaAssert(/^[A-Za-z0-9+/=\r\n]+$/.test(cleaned), 'INVALID_MASK_BASE64');
    const bytes = Buffer.from(cleaned, 'base64');
    mediaAssert(bytes.length > 0 && bytes.length <= MAX_MASK_BYTES, 'MASK_SIZE_LIMIT');
    const parentRefs: StudioRef[] = [];
    let source = undefined;
    if (input.parentAssetId) {
      const parent = this.store.asset(input.parentAssetId, ws);
      mediaAssert(parent.kind === 'image', 'MASK_PARENT_MUST_BE_IMAGE');
      parentRefs.push({
        assetId: parent.id,
        role: 'style_ref',
        expectedSha256: parent.sha256,
      });
      source = parent.source;
    }
    const content = await this.cas.put(bytes, 'image', 'image/png');
    mediaAssert(content.mimeType === 'image/png', 'MASK_MUST_BE_PNG');
    return this.store.importAsset({
      ...content,
      id: randomUUID(),
      workspaceId: ws,
      source,
      parentRefs,
      createdAt: new Date().toISOString(),
    });
  }

  async getStoryboard(sessionId: string): Promise<StoryboardProject> {
    const bus = await this.getBus(sessionId);
    const ws = workspaceId(bus);
    const saved = this.store.storyboard(ws) ?? {
      id: randomUUID(),
      workspaceId: ws,
      title: '主线分镜板',
      shots: [],
      updatedAt: new Date().toISOString(),
    };
    const hydratedShots: StoryboardShot[] = [];
    for (const shot of saved.shots) {
      let excerpt: string | undefined;
      let drift: StoryboardShot['drift'];
      const frameAsset = shot.firstFrameAssetId
        ? this.safeAsset(shot.firstFrameAssetId, ws)
        : undefined;
      const boundSha = frameAsset?.source?.sha256 ?? shot.boundDocSha256;
      if (shot.document) {
        try {
          const data = await bus.workspace.readText(shot.document.relativePath);
          excerpt =
            shot.document.startLine && shot.document.endLine
              ? await bus.workspace.selection(
                  shot.document.relativePath,
                  shot.document.startLine,
                  shot.document.endLine,
                  data.sha256,
                )
              : data.text;
          if (boundSha && data.sha256 !== boundSha) {
            drift = {
              kind: 'doc_changed',
              oldSha256: boundSha,
              currentSha256: data.sha256,
            };
          }
        } catch {
          excerpt = undefined;
        }
      }
      hydratedShots.push({
        ...shot,
        boundDocSha256: boundSha,
        excerpt,
        drift,
      });
    }
    return {
      ...saved,
      workspaceId: ws,
      shots: hydratedShots,
    };
  }

  async saveStoryboard(input: SaveStoryboardInput): Promise<StoryboardProject> {
    const bus = await this.getBus(input.sessionId);
    const ws = workspaceId(bus);
    const existing = this.store.storyboard(ws);
    const prevById = new Map(existing?.shots.map((s) => [s.id, s]) ?? []);
    const normalized: StoryboardShot[] = [];
    for (const raw of input.shots) {
      const frameAsset = raw.firstFrameAssetId ? this.store.asset(raw.firstFrameAssetId, ws) : undefined;
      if (raw.videoAssetId) this.store.asset(raw.videoAssetId, ws);
      if (raw.firstFrameJobId) this.store.job(raw.firstFrameJobId, ws);
      if (raw.videoJobId) this.store.job(raw.videoJobId, ws);
      const prev = prevById.get(raw.id);
      const sameDoc =
        prev?.document?.relativePath === raw.document?.relativePath &&
        prev?.document?.startLine === raw.document?.startLine &&
        prev?.document?.endLine === raw.document?.endLine;
      let boundDocSha256 = frameAsset?.source?.sha256 ?? (sameDoc ? prev?.boundDocSha256 : undefined) ?? raw.boundDocSha256;
      if (raw.document && !boundDocSha256) {
        try {
          const data = await bus.workspace.readText(raw.document.relativePath);
          boundDocSha256 = data.sha256;
        } catch {}
      }
      normalized.push({
        id: raw.id,
        title: raw.title.trim(),
        prompt: raw.prompt,
        document: raw.document,
        boundDocSha256,
        firstFrameJobId: raw.firstFrameJobId,
        firstFrameAssetId: raw.firstFrameAssetId,
        videoJobId: raw.videoJobId,
        videoAssetId: raw.videoAssetId,
      });
    }
    this.store.saveStoryboard({
      id: existing?.id ?? randomUUID(),
      workspaceId: ws,
      title: input.title.trim(),
      shots: normalized,
      updatedAt: new Date().toISOString(),
    });
    return this.getStoryboard(input.sessionId);
  }

  async exportStoryboard(input: ExportStoryboardInput): Promise<ExportStoryboardResult> {
    const bus = await this.getBus(input.sessionId);
    const ws = workspaceId(bus);
    const project = await this.getStoryboard(input.sessionId);
    mediaAssert(project.shots.length > 0, 'STORYBOARD_EMPTY');
    const targetDir = await ensureSafeWorkspaceSubdir(bus, input.relativeDir);
    const exportedFiles: string[] = [];
    const shotRecords = [];
    for (const [idx, shot] of project.shots.entries()) {
      const prefix = 'shot-' + String(idx + 1).padStart(2, '0');
      let frameEntry: Record<string, unknown> | null = null;
      let videoEntry: Record<string, unknown> | null = null;
      if (shot.firstFrameAssetId) {
        const asset = this.store.asset(shot.firstFrameAssetId, ws);
        const bytes = await this.cas.read(asset.sha256);
        const filename = prefix + '-frame' + extForMime(asset.mimeType);
        await this.writeSafeExportFile(targetDir, filename, bytes);
        const relFile = input.relativeDir + '/' + filename;
        exportedFiles.push(relFile);
        frameEntry = {
          assetId: asset.id,
          file: filename,
          sha256: asset.sha256,
          mimeType: asset.mimeType,
          byteLength: asset.byteLength,
          source: asset.source ?? null,
          recipe: asset.recipe ?? null,
          parentRefs: asset.parentRefs,
        };
      }
      if (shot.videoAssetId) {
        const asset = this.store.asset(shot.videoAssetId, ws);
        const bytes = await this.cas.read(asset.sha256);
        const filename = prefix + '-clip' + extForMime(asset.mimeType);
        await this.writeSafeExportFile(targetDir, filename, bytes);
        const relFile = input.relativeDir + '/' + filename;
        exportedFiles.push(relFile);
        videoEntry = {
          assetId: asset.id,
          file: filename,
          sha256: asset.sha256,
          mimeType: asset.mimeType,
          byteLength: asset.byteLength,
          source: asset.source ?? null,
          recipe: asset.recipe ?? null,
          parentRefs: asset.parentRefs,
        };
      }
      shotRecords.push({
        shotNumber: idx + 1,
        id: shot.id,
        title: shot.title,
        prompt: shot.prompt,
        document: shot.document ?? null,
        boundDocSha256: shot.boundDocSha256 ?? null,
        drift: shot.drift ?? null,
        firstFrame: frameEntry,
        videoClip: videoEntry,
      });
    }
    const lineagePayload = JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        workspaceId: ws,
        storyboardId: project.id,
        title: project.title,
        shots: shotRecords,
      },
      null,
      2,
    ) + '\n';
    const lineageBytes = Buffer.from(lineagePayload, 'utf8');
    await this.writeSafeExportFile(targetDir, 'lineage.json', lineageBytes);
    const lineageRelativePath = input.relativeDir + '/lineage.json';
    exportedFiles.push(lineageRelativePath);
    return {
      relativeDir: input.relativeDir,
      lineageRelativePath,
      lineageSha256: sha256(lineageBytes),
      exportedFiles,
      shotCount: project.shots.length,
    };
  }

  private async writeSafeExportFile(targetDir: string, filename: string, bytes: Buffer) {
    const dest = path.join(targetDir, filename);
    try {
      const st = await fs.lstat(dest);
      mediaAssert(!st.isSymbolicLink() && st.isFile(), 'EXPORT_FILE_SYMLINK', 403);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    const tmp = path.join(targetDir, '.porta-export-' + randomUUID() + '.tmp');
    await fs.writeFile(tmp, bytes, { mode: 0o600 });
    await fs.rename(tmp, dest);
  }

  private safeAsset(id: string, ws: string): StudioAsset | undefined {
    try {
      return this.store.asset(id, ws);
    } catch {
      return undefined;
    }
  }
}
