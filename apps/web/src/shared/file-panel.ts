import { createContext, useContext } from "react";
import type { useWorkspaceDock } from "../workspace-dock/useWorkspaceDock";
export type FilePanel = ReturnType<typeof useWorkspaceDock>;
export const FilePanelContext: React.Context<FilePanel | null> = createContext<FilePanel | null>(null);
export function useFilePanel(): FilePanel {
  const panel = useContext(FilePanelContext);
  if (!panel) throw new Error("未挂载文件工作区");
  return panel;
}
