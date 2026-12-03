import type {
  FileChangeAuditRecord,
  WorkspaceFsPort,
} from "./contracts";
import { isTabDirty, makeWorkspaceFileKey, type WorkspaceTabRecord } from "./tab-draft-store";

export async function executeManualSave(
  port: WorkspaceFsPort,
  tab: WorkspaceTabRecord,
  forceOverwriteBaseSha?: string,
): Promise<
  | {
      ok: true;
      updatedTab: WorkspaceTabRecord;
      audit: FileChangeAuditRecord;
      notice: string;
    }
  | {
      ok: false;
      updatedTab: WorkspaceTabRecord;
      notice: string;
    }
> {
  const beforeDoc = tab.conflictDiskDocument ?? tab.document;
  const targetEol: "lf" | "crlf" =
    beforeDoc.encoding.lineEnding === "crlf" ? "crlf" : "lf";
  const expectedSha256 = forceOverwriteBaseSha ?? tab.draftBaseSha256;

  const outcome = await port.saveFile({
    workspaceId: tab.workspaceId,
    relativePath: tab.relativePath,
    expectedSha256,
    normalizedText: tab.draftText,
    preserveBom: beforeDoc.encoding.hasUtf8Bom,
    targetLineEnding: targetEol,
  });

  if (!outcome.ok) {
    return {
      ok: false,
      updatedTab: {
        ...tab,
        conflictKind: "manual-vs-disk",
        conflictMessage: outcome.message,
        conflictDiskDocument: outcome.latestDiskDocument ?? tab.conflictDiskDocument,
      },
      notice: outcome.message,
    };
  }

  const savedDoc = outcome.document;
  return {
    ok: true,
    updatedTab: {
      ...tab,
      document: savedDoc,
      editing: false,
      draftText: savedDoc.text,
      draftBaseSha256: savedDoc.sha256,
      conflictKind: undefined,
      conflictDiskDocument: undefined,
      conflictMessage: undefined,
    },
    audit: {
      id: `chg-${Date.now().toString(36)}`,
      workspaceId: tab.workspaceId,
      relativePath: tab.relativePath,
      actor: "manual-save",
      actorLabel: "人工手改 · 已保存",
      beforeSha256: expectedSha256,
      afterSha256: savedDoc.sha256,
      beforeNormalizedText: beforeDoc.text,
      createdAt: new Date().toTimeString().slice(0, 8),
    },
    notice: `已通过 expectedSha256 校验保存手改 (${savedDoc.sha256.slice(0, 10)}…)，未触发多余二次审批。`,
  };
}

export async function executeAgentProposalApply(
  port: WorkspaceFsPort,
  tab: WorkspaceTabRecord,
): Promise<{
  updatedTab?: WorkspaceTabRecord;
  audit?: FileChangeAuditRecord;
  notice: string;
}> {
  const proposal = tab.document.pendingProposal;
  if (!proposal) return { notice: "当前文件没有待批模型提案。" };
  if (isTabDirty(tab)) {
    return {
      notice:
        "检测到当前页签有未保存手改草稿：已阻止覆盖你的草稿，请先保存或丢弃手改后再核对提案。",
    };
  }

  const outcome = await port.saveFile({
    workspaceId: tab.workspaceId,
    relativePath: tab.relativePath,
    expectedSha256: proposal.targetBaseSha256,
    normalizedText: proposal.proposedText,
    preserveBom: tab.document.encoding.hasUtf8Bom,
    targetLineEnding: tab.document.encoding.lineEnding === "crlf" ? "crlf" : "lf",
  });

  if (!outcome.ok) {
    return {
      updatedTab: {
        ...tab,
        conflictKind: "stale-proposal",
        conflictMessage: `模型提案 #${proposal.approvalId} 基于旧哈希 ${proposal.targetBaseSha256.slice(0, 8)}…，与你刚保存的磁盘版本 (${tab.document.sha256.slice(0, 8)}…) 冲突，系统已拦截落盘。`,
        conflictDiskDocument: outcome.latestDiskDocument ?? tab.document,
      },
      notice: `已拦截过期模型提案 #${proposal.approvalId}：需基于新版本刷新提案后再批准。`,
    };
  }

  const nextDoc = { ...outcome.document, pendingProposal: undefined };
  return {
    updatedTab: {
      ...tab,
      document: nextDoc,
      draftText: nextDoc.text,
      draftBaseSha256: nextDoc.sha256,
      conflictKind: undefined,
      conflictDiskDocument: undefined,
      conflictMessage: undefined,
    },
    audit: {
      id: `chg-${Date.now().toString(36)}`,
      workspaceId: tab.workspaceId,
      relativePath: tab.relativePath,
      actor: "agent-proposal",
      actorLabel: `模型提案 · 已应用 #${proposal.approvalId}`,
      beforeSha256: proposal.targetBaseSha256,
      afterSha256: nextDoc.sha256,
      beforeNormalizedText: tab.document.text,
      linkedApprovalId: proposal.approvalId,
      createdAt: new Date().toTimeString().slice(0, 8),
    },
    notice: `已校验前像并应用模型提案 #${proposal.approvalId}。`,
  };
}

export async function executeAuditRevert(
  port: WorkspaceFsPort,
  tabs: WorkspaceTabRecord[],
  record: FileChangeAuditRecord,
): Promise<{
  tabKey: string;
  updatedDoc?: WorkspaceTabRecord["document"];
  audit?: FileChangeAuditRecord;
  notice: string;
}> {
  const tabKey = makeWorkspaceFileKey(record.workspaceId, record.relativePath);
  const tab = tabs.find((t) => t.tabKey === tabKey);
  const currentDoc =
    tab?.document ?? (await port.readFile(record.workspaceId, record.relativePath));
  const outcome = await port.saveFile({
    workspaceId: record.workspaceId,
    relativePath: record.relativePath,
    expectedSha256: record.afterSha256,
    normalizedText: record.beforeNormalizedText,
    preserveBom: currentDoc.encoding.hasUtf8Bom,
    targetLineEnding: currentDoc.encoding.lineEnding === "crlf" ? "crlf" : "lf",
  });

  if (!outcome.ok) {
    return {
      tabKey,
      notice: "无法直接回退：当前磁盘已被后续修改推进，前像保护拒绝覆盖。",
    };
  }

  return {
    tabKey,
    updatedDoc: outcome.document,
    audit: {
      id: `chg-${Date.now().toString(36)}`,
      workspaceId: record.workspaceId,
      relativePath: record.relativePath,
      actor: "vault-restore",
      actorLabel: `存档回退 · 恢复至 ${record.beforeSha256.slice(0, 8)}`,
      beforeSha256: record.afterSha256,
      afterSha256: outcome.document.sha256,
      beforeNormalizedText: currentDoc.text,
      createdAt: new Date().toTimeString().slice(0, 8),
    },
    notice: `已安全回退 ${record.relativePath} 至变更前内容。`,
  };
}
