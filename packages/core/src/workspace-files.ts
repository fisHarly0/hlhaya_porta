import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import type { z } from 'zod';
import {
  collectWorkspaceDiagnostics,
  findWorkspaceReferences,
  searchWorkspaceFiles,
  searchWorkspaceSymbols,
  type CapabilityBus,
} from '@hlhaya-porta/capability-bus';
import type {
  GitContextTarget,
  WorkspaceSelection,
  WorkspaceTextDocument,
} from '@hlhaya-porta/contracts';
import { ApiFault, type Store } from './store.js';
import { workspaceId } from './file-ledger.js';
import { contextWorkspaceInputs, workspaceInputs } from './file-inputs.js';
import { CheckService } from './check-service.js';
export { workspaceId };

type Parse = <T>(req: IncomingMessage, schema: z.ZodType<T>, maxBytes?: number) => Promise<T>;
export class WorkspaceFiles {
  private roots = new Map<string, CapabilityBus>();
  readonly checks: CheckService;
  constructor(private store: Store) {
    this.checks = store.checks((id) => this.roots.get(id));
  }
  close() {
    return this.checks.close();
  }
  unregister(bus: CapabilityBus) {
    this.roots.delete(workspaceId(bus));
  }
  register(bus: CapabilityBus) {
    this.roots.set(workspaceId(bus), bus);
  }
  async selected(bus: CapabilityBus | undefined, selections: WorkspaceSelection[]) {
    if (!bus || !selections.every((item) => item.workspaceId === workspaceId(bus)))
      throw new ApiFault(403, 'SELECTION_WORKSPACE_MISMATCH');
    const excerpts = [];
    let bytes = 0;
    for (const item of selections) {
      const text = await bus.workspace.selection(
        item.relativePath,
        item.startLine,
        item.endLine,
        item.sha256,
      );
      bytes += Buffer.byteLength(text);
      if (bytes > 128 * 1024) throw new ApiFault(413, 'SELECTION_TOO_LARGE');
      excerpts.push({ ...item, text });
    }
    return excerpts.map((item) => JSON.stringify(item)).join('\n');
  }
  async gitContextEvidence(bus: CapabilityBus | undefined, targets: GitContextTarget[]) {
    if (!bus) throw new ApiFault(403, 'WORKSPACE_NOT_AUTHORIZED');
    const unique = [...new Set(targets)];
    const parts: string[] = [];
    for (const target of unique) {
      const ctx = await bus.git.contextDiff(target);
      parts.push(`[Git 受控上下文 ${ctx.summary} · sha256:${ctx.sha256}]\n${ctx.redactedPatch}`);
    }
    return parts.join('\n\n');
  }
  async route(req: IncomingMessage, url: URL, parse: Parse, signal?: AbortSignal) {
    if (url.pathname.includes('/checks')) {
      return this.checks.route(req, url, parse);
    }
    if (url.pathname === '/api/workspaces' && req.method === 'GET') {
      const data = [];
      for (const [id, bus] of this.roots) {
        try {
          await bus.workspace.verify();
        } catch (e) {
          if (['WORKSPACE_CHANGED', 'ENOENT', 'ENOTDIR'].includes(String((e as NodeJS.ErrnoException).code)))
            continue;
          throw e;
        }
        let branch = '';
        // 普通授权目录也可编辑；没有仓库时显示空分支。
        try {
          branch = await bus.git.currentBranch();
        } catch {}
        data.push({
          workspaceId: id,
          rootPath: bus.workspace.root,
          label: path.basename(bus.workspace.root),
          branch,
        });
      }
      return { status: 200, data };
    }
    const parts = url.pathname.split('/');
    if (parts.length !== 5 || parts[1] !== 'api' || parts[2] !== 'workspaces' || req.method !== 'POST')
      return;
    const [, , , id, action] = parts;
    const bus = this.roots.get(id);
    if (!bus) throw new ApiFault(403, 'WORKSPACE_NOT_AUTHORIZED');
    await bus.workspace.verify();
    const files = this.store.files;
    const ws = bus.workspace;
    let data: unknown;
    switch (action) {
      case 'listDirectory': {
        const p = await parse(req, workspaceInputs.listDirectory);
        const page = await ws.listDirectory(p.relativePath, p.cursor, p.limit);
        data = { ...page, entries: page.entries.map((entry) => ({ ...entry, id: entry.relativePath })) };
        break;
      }
      case 'readText': {
        const { relativePath } = await parse(req, workspaceInputs.readText);
        await files.recover(bus, relativePath);
        const raw = await ws.readText(relativePath).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') throw new ApiFault(404, 'FILE_NOT_FOUND');
          throw error;
        });
        const mixed = raw.newline === 'mixed' || raw.newline === 'cr';
        data = {
          workspaceId: id,
          relativePath,
          name: path.posix.basename(relativePath),
          sha256: raw.sha256,
          text: raw.text.replace(/\r\n?/g, '\n'),
          sourceText: (raw.bom ? '\uFEFF' : '') + raw.text,
          previewKind: /\.md$/i.test(relativePath) ? 'markdown' : 'text',
          encoding: {
            charset: 'utf-8',
            hasUtf8Bom: raw.bom,
            lineEnding: raw.newline,
            byteLength: raw.byteLength,
          },
          readonlyReason: mixed ? '此文件的换行格式仅支持只读预览' : undefined,
          pendingProposal: files.pending(bus, relativePath),
        } satisfies WorkspaceTextDocument;
        break;
      }
      case 'workingDiff': {
        const { relativePath } = await parse(req, workspaceInputs.workingDiff);
        data = await bus.git.workingDiff(relativePath);
        break;
      }
      case 'fileChanges': {
        const { relativePath } = await parse(req, workspaceInputs.fileChanges);
        await files.recover(bus, relativePath);
        await ws.locate(relativePath, { missing: true });
        data = files.list(id, relativePath);
        break;
      }
      case 'previewRestore': {
        const p = await parse(req, workspaceInputs.previewRestore);
        data = await bus.git.previewRestore(p.relativePath, p.commitSha);
        break;
      }
      case 'saveText': {
        const p = await parse(req, workspaceInputs.saveText, 2 * 1024 * 1024);
        data = await files.mutate(
          bus,
          p.relativePath,
          p.operationId,
          { actor: 'manual-save' },
          [p.expectedSha256, p.text],
          (hooks) => ws.saveText(p.relativePath, p.expectedSha256, p.text, hooks),
        );
        break;
      }
      case 'undoFile': {
        const p = await parse(req, workspaceInputs.undoFile);
        await files.recover(bus, p.relativePath);
        const target = files.get(id, p.relativePath, p.changeId);
        data = await files.mutate(
          bus,
          p.relativePath,
          p.operationId,
          { actor: 'undo', revertsChangeId: target.id },
          [target.id],
          (hooks) => ws.restoreBlob(p.relativePath, target.afterSha256, target.beforeSha256, hooks),
        );
        break;
      }
      case 'restoreFile': {
        const p = await parse(req, workspaceInputs.restoreFile);
        data = await files.mutate(
          bus,
          p.relativePath,
          p.operationId,
          { actor: 'vault-restore', commitSha: p.commitSha },
          [p.expectedSha256],
          (hooks) => bus.git.restoreFile(p.relativePath, p.commitSha, p.expectedSha256, hooks),
        );
        break;
      }
      case 'searchFiles': {
        const p = await parse(req, contextWorkspaceInputs.searchFiles);
        data = await searchWorkspaceFiles(ws, p.query, p.limit);
        break;
      }
      case 'searchSymbols': {
        const p = await parse(req, contextWorkspaceInputs.searchSymbols);
        data = await searchWorkspaceSymbols(ws, p.query, p.limit);
        break;
      }
      case 'findReferences': {
        const p = await parse(req, contextWorkspaceInputs.findReferences);
        data = await findWorkspaceReferences(ws, p, signal);
        break;
      }
      case 'diagnostics': {
        const p = await parse(req, contextWorkspaceInputs.diagnostics);
        const safe = this.store.extensionSettings.safe() || bus.isSafeMode();
        data = {
          workspaceId: id,
          ...(await collectWorkspaceDiagnostics(ws, { ...p, includeTsc: !safe && p.includeTsc !== false }, signal)),
        };
        break;
      }
      case 'gitContext': {
        const p = await parse(req, contextWorkspaceInputs.gitContext);
        data = { workspaceId: id, ...(await bus.git.contextDiff(p.target)) };
        break;
      }
      default:
        return;
    }
    return { status: 200, data };
  }
}
