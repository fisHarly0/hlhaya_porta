import {
  requestEnvelope,
  requireBridge,
  type DaemonConnectionConfig,
  type PortaDesktopBridge,
} from "./daemon-client";

type Operation =
  | "listDirectory"
  | "readText"
  | "saveText"
  | "workingDiff"
  | "fileChanges"
  | "undoFile"
  | "previewRestore"
  | "restoreFile";
type Payload<K extends Operation> = Parameters<PortaDesktopBridge[K]>[1];
type Result<K extends Operation> = Awaited<ReturnType<PortaDesktopBridge[K]>>;
export type WorkspaceDescriptor = Awaited<ReturnType<PortaDesktopBridge["listWorkspaces"]>>[number];
export type WorkspaceDocument = Result<"readText">;
export type WorkspaceFileChange = Result<"fileChanges">[number];
export type WorkspaceSelection = NonNullable<
  NonNullable<Parameters<PortaDesktopBridge["turn"]>[3]>["selections"]
>[number];

export function workspaceClient(cfg: DaemonConnectionConfig) {
  function connected() {
    if (cfg.mode === "mock") throw new Error("请连接 Core 或桌面宿主读取授权工作区。");
  }
  function endpoint<K extends Operation>(
    name: K,
    invoke: (bridge: PortaDesktopBridge, id: string, p: Payload<K>) => Promise<Result<K>>,
  ) {
    return (id: string, payload: Payload<K>): Promise<Result<K>> => {
      connected();
      if (cfg.mode === "desktop") return invoke(requireBridge(), id, payload);
      return requestEnvelope(cfg, `/api/workspaces/${encodeURIComponent(id)}/${name}`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
    };
  }
  return {
    async listWorkspaces(): Promise<WorkspaceDescriptor[]> {
      connected();
      if (cfg.mode === "desktop") return requireBridge().listWorkspaces();
      return requestEnvelope(cfg, "/api/workspaces");
    },
    listDirectory: endpoint("listDirectory", (b, id, p) => b.listDirectory(id, p)),
    readText: endpoint("readText", (b, id, p) => b.readText(id, p)),
    saveText: endpoint("saveText", (b, id, p) => b.saveText(id, p)),
    workingDiff: endpoint("workingDiff", (b, id, p) => b.workingDiff(id, p)),
    fileChanges: endpoint("fileChanges", (b, id, p) => b.fileChanges(id, p)),
    undoFile: endpoint("undoFile", (b, id, p) => b.undoFile(id, p)),
    previewRestore: endpoint("previewRestore", (b, id, p) => b.previewRestore(id, p)),
    restoreFile: endpoint("restoreFile", (b, id, p) => b.restoreFile(id, p)),
  };
}
export type WorkspaceClient = ReturnType<typeof workspaceClient>;
