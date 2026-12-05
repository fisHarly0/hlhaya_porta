import type { CollaborationOverviewRow, SessionDetail } from "@hlhaya-porta/contracts";
import { SessionArchiveModal } from "../../../session-archive";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
import { CollaborationOverview } from "../collaboration/CollaborationOverview";
import type { useComposerContext } from "../hooks/useComposerContext";
import type { useSessionPro } from "../hooks/useSessionPro";
import { TavernSheet } from "../tavern/TavernSheet";
import type { TavernCardPreset, TavernStudioState } from "../tavern/tavernTypes";
import { PromptTemplatesModal } from "./ComposerContextPopover";
import { RewindModal } from "./RewindModal";
import {
  CompactSessionModal,
  RenameSessionModal,
  SessionTrashModal,
} from "./SessionModals";

export function ChatModalsHost({
  conn,
  current,
  overview,
  archiveOpen,
  tavernSheetOpen,
  tavern,
  matchedLoreIds = [],
  pro,
  ctx,
  onCloseOverview,
  onOpenTask,
  onCloseArchive,
  onImportSession,
  onTavernChange,
  onStartTavernGreeting,
  onCloseTavernSheet,
}: {
  conn: DaemonConnectionConfig;
  current?: SessionDetail;
  overview: boolean;
  archiveOpen: boolean;
  tavernSheetOpen: boolean;
  tavern: TavernStudioState;
  matchedLoreIds?: string[];
  pro: ReturnType<typeof useSessionPro>;
  ctx: ReturnType<typeof useComposerContext>;
  onCloseOverview: () => void;
  onOpenTask: (row: CollaborationOverviewRow) => void;
  onCloseArchive: () => void;
  onImportSession: (s: SessionDetail) => void;
  onTavernChange: (next: TavernStudioState) => void;
  onStartTavernGreeting: (preset: TavernCardPreset) => void;
  onCloseTavernSheet: () => void;
}) {
  return (
    <>
      {overview && (
        <CollaborationOverview conn={conn} open={onOpenTask} close={onCloseOverview} />
      )}
      <SessionArchiveModal
        open={archiveOpen}
        allowImport={conn.mode === "mock"}
        currentSession={current}
        onClose={onCloseArchive}
        onImportSession={onImportSession}
      />
      {pro.renameTarget && (
        <RenameSessionModal
          initialTitle={pro.renameTarget.title}
          busy={pro.busyAction}
          onClose={() => pro.setRenameTarget(null)}
          onSubmit={(t) => void pro.submitRename(t)}
        />
      )}
      {pro.trashOpen && (
        <SessionTrashModal
          items={pro.trashItems}
          busy={pro.busyAction}
          onClose={() => pro.setTrashOpen(false)}
          onRestore={(sid) => void pro.restoreFromTrash(sid)}
          onPurge={(sid) => void pro.purgeFromTrash(sid)}
        />
      )}
      {pro.compactOpen && current && (
        <CompactSessionModal
          session={current}
          busy={pro.busyAction}
          onClose={() => pro.setCompactOpen(false)}
          onSubmit={(req) => void pro.submitCompact(req)}
        />
      )}
      {ctx.templateModalOpen && (
        <PromptTemplatesModal
          initialItems={ctx.templates}
          onClose={() => ctx.setTemplateModalOpen(false)}
          onSave={(items) => void ctx.saveTemplates(items)}
        />
      )}
      {ctx.rewindTarget && (
        <RewindModal
          targetMessage={ctx.rewindTarget}
          preview={ctx.rewindPreview}
          busy={ctx.rewindBusy}
          onClose={() => ctx.setRewindTarget(null)}
          onExecute={(revertFiles) => void ctx.executeRewind(revertFiles)}
        />
      )}
      <TavernSheet
        open={tavernSheetOpen}
        state={tavern}
        matchedLoreIds={matchedLoreIds}
        onChange={onTavernChange}
        onStartGreetingSession={onStartTavernGreeting}
        onClose={onCloseTavernSheet}
      />
    </>
  );
}
