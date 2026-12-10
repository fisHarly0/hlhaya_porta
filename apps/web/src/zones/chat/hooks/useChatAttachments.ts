import { useState, type ClipboardEvent, type DragEvent } from "react";
import type { ChatDocAttachment, ChatImageAttachment } from "@hlhaya-porta/contracts";
import { attachmentClient } from "../../../shared/attachment-client";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
import { formatPortaErrorMessage } from "../../../shared/error-presenter";

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const ALLOWED_TEXT_DOC_EXT = /\.(?:md|txt|json|csv|tsv|log|html|htm)$/i;
const ALLOWED_BINARY_DOC_EXT = /\.(?:pdf|docx|xlsx|pptx)$/i;
const MAX_RICH_DOC_FILE_BYTES = 8 * 1024 * 1024;

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function useChatAttachments(
  conn: DaemonConnectionConfig,
  setStatusNotice: (msg: string) => void,
) {
  const [images, setImages] = useState<ChatImageAttachment[]>([]);
  const [documents, setDocuments] = useState<ChatDocAttachment[]>([]);
  const [uploading, setUploading] = useState(false);

  const attachFiles = async (fileList: File[]) => {
    if (!fileList.length || conn.mode === "mock") return;
    setUploading(true);
    try {
      for (const file of fileList) {
        const lowerName = file.name.toLowerCase();
        const isImg =
          ALLOWED_IMAGE_TYPES.has(file.type) || /\.(?:png|jpe?g|webp)$/i.test(lowerName);
        if (isImg) {
          if (file.size > 10 * 1024 * 1024) {
            throw new Error(`图片「${file.name || "剪贴板截图"}」超过 10 MiB 上限。`);
          }
          const b64 = arrayBufferToBase64(await file.arrayBuffer());
          const uploaded = await attachmentClient.uploadImage(conn, {
            mimeType: file.type || undefined,
            bytesBase64: b64,
            fileName: file.name || "clipboard.png",
          });
          setImages((prev) => {
            if (prev.some((x) => x.sha256 === uploaded.sha256)) return prev;
            if (prev.length >= 4) {
              setStatusNotice("单轮最多附加 4 张图片。");
              return prev;
            }
            return [...prev, uploaded];
          });
          continue;
        }

        if (ALLOWED_BINARY_DOC_EXT.test(lowerName)) {
          if (file.size > MAX_RICH_DOC_FILE_BYTES) {
            throw new Error(`文档「${file.name}」超过 8 MiB 上限。`);
          }
          const bytesBase64 = arrayBufferToBase64(await file.arrayBuffer());
          const doc = await attachmentClient.prepareDocument(conn, {
            fileName: file.name,
            bytesBase64,
          });
          setDocuments((prev) => {
            const filtered = prev.filter((d) => d.fileName !== doc.fileName);
            if (filtered.length >= 4) {
              setStatusNotice("单轮最多附加 4 份本地参考文档。");
              return prev;
            }
            return [...filtered, doc];
          });
          continue;
        }

        if (ALLOWED_TEXT_DOC_EXT.test(lowerName)) {
          if (file.size > 4 * 1024 * 1024) {
            throw new Error(`文本文档「${file.name}」超过 4 MiB 上限。`);
          }
          const text = await file.text();
          const doc = await attachmentClient.prepareDocument(conn, {
            fileName: file.name,
            text,
          });
          setDocuments((prev) => {
            const filtered = prev.filter((d) => d.fileName !== doc.fileName);
            if (filtered.length >= 4) {
              setStatusNotice("单轮最多附加 4 份本地参考文档。");
              return prev;
            }
            return [...filtered, doc];
          });
          continue;
        }

        throw new Error(
          `不支持的附件类型「${file.name}」（支持 PNG/JPEG/WebP 图像及 MD/TXT/JSON/CSV/TSV/HTML/PDF/DOCX/XLSX/PPTX 文档）。`,
        );
      }
    } catch (e) {
      setStatusNotice(`附件挂载失败：${formatPortaErrorMessage(e)}`);
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.kind === "file" && ALLOWED_IMAGE_TYPES.has(item.type)) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void attachFiles(imageFiles);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    const dropped = Array.from(e.dataTransfer?.files ?? []);
    if (dropped.length > 0) {
      e.preventDefault();
      void attachFiles(dropped);
    }
  };

  const removeImage = (sha256: string) => {
    setImages((prev) => prev.filter((x) => x.sha256 !== sha256));
  };

  const removeDocument = (fileName: string) => {
    setDocuments((prev) => prev.filter((d) => d.fileName !== fileName));
  };

  const clearAttachments = () => {
    setImages([]);
    setDocuments([]);
  };

  return {
    images,
    documents,
    uploading,
    attachFiles,
    handlePaste,
    handleDrop,
    removeImage,
    removeDocument,
    clearAttachments,
  };
}
