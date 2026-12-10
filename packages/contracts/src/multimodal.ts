export type ChatImageMimeType = "image/png" | "image/jpeg" | "image/webp";

export interface ChatImageAttachment {
  sha256: string;
  mimeType: ChatImageMimeType;
  byteLength: number;
  width?: number;
  height?: number;
  fileName?: string;
}

export interface UploadChatImageInput {
  mimeType?: string;
  bytesBase64: string;
  fileName?: string;
}

export interface ChatImageBytes {
  sha256: string;
  mimeType: ChatImageMimeType;
  bytesBase64: string;
}

export interface ChatDocAttachment {
  sha256: string;
  fileName: string;
  byteLength: number;
  totalLines: number;
  includedLines: number;
  truncated: boolean;
  content: string;
}

export interface PrepareChatDocInput {
  fileName: string;
  text?: string;
  bytesBase64?: string;
}

export type ArtifactKind = "html" | "svg" | "mermaid" | "markdown";

export interface ChatArtifactItem {
  id: string;
  messageId: string;
  kind: ArtifactKind;
  title: string;
  content: string;
  lineCount: number;
  byteLength: number;
}
