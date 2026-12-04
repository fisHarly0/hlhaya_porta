import type {
  ChatDocAttachment,
  ChatImageAttachment,
  ChatImageBytes,
  PrepareChatDocInput,
  UploadChatImageInput,
} from "@hlhaya-porta/contracts";
import {
  requestEnvelope,
  requireBridge,
  type DaemonConnectionConfig,
} from "./daemon-client";

export const attachmentClient = {
  async uploadImage(
    cfg: DaemonConnectionConfig,
    input: UploadChatImageInput,
  ): Promise<ChatImageAttachment> {
    if (cfg.mode === "desktop") {
      return requireBridge().uploadChatImage(input);
    }
    return requestEnvelope<ChatImageAttachment>(cfg, "/api/attachments/image", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async readImage(
    cfg: DaemonConnectionConfig,
    sha256: string,
  ): Promise<ChatImageBytes> {
    if (cfg.mode === "desktop") {
      return requireBridge().readChatImage(sha256);
    }
    return requestEnvelope<ChatImageBytes>(
      cfg,
      `/api/attachments/image/${encodeURIComponent(sha256)}`,
      { method: "GET" },
    );
  },

  async prepareDocument(
    cfg: DaemonConnectionConfig,
    input: PrepareChatDocInput,
  ): Promise<ChatDocAttachment> {
    if (cfg.mode === "desktop") {
      return requireBridge().prepareChatDocument(input);
    }
    return requestEnvelope<ChatDocAttachment>(
      cfg,
      "/api/attachments/document",
      { method: "POST", body: JSON.stringify(input) },
    );
  },
};
