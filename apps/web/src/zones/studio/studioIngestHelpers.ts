import type { ComfyApiNode, ComfyExposedField } from "@hlhaya-porta/contracts";
import { blobToDataUrl } from "./tools/pixelCutTools";

export function sniffPngTextKeys(bytes: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return out;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  const dec = new TextDecoder("utf-8", { fatal: false });
  while (pos + 12 <= bytes.length) {
    const len = view.getUint32(pos, false);
    const type = String.fromCharCode(
      bytes[pos + 4]!,
      bytes[pos + 5]!,
      bytes[pos + 6]!,
      bytes[pos + 7]!,
    );
    const start = pos + 8;
    const end = start + len;
    if (end + 4 > bytes.length) break;
    if (type === "tEXt") {
      const sub = bytes.subarray(start, end);
      const zero = sub.indexOf(0);
      if (zero > 0) {
        out[dec.decode(sub.subarray(0, zero))] = dec.decode(sub.subarray(zero + 1));
      }
    }
    pos = end + 4;
    if (type === "IEND") break;
  }
  return out;
}

export async function ensurePngDataUrl(dataUrl: string): Promise<string> {
  if (dataUrl.startsWith("data:image/png;base64,")) return dataUrl;
  if (!dataUrl.startsWith("data:image/")) {
    throw new Error("UNSUPPORTED_REF_IMAGE_FORMAT");
  }
  if (typeof document === "undefined" || typeof Image === "undefined") {
    return dataUrl;
  }
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = Math.max(1, img.naturalWidth || img.width || 1);
      const h = Math.max(1, img.naturalHeight || img.height || 1);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("CANVAS_2D_UNAVAILABLE"));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => reject(new Error("IMAGE_DECODE_FAILED"));
    img.src = dataUrl;
  });
}

export async function resolveRenderableDataUrl(src: string): Promise<string> {
  if (!src) return "";
  if (src.startsWith("data:")) return src;
  const resp = await fetch(src);
  const blob = await resp.blob();
  return blobToDataUrl(blob);
}

export function isComfyApiGraphObject(raw: unknown): raw is Record<string, ComfyApiNode> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0) return false;
  return entries.every(([, v]) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return false;
    const node = v as Record<string, unknown>;
    return typeof node.class_type === "string" && typeof node.inputs === "object" && node.inputs !== null;
  });
}

export function extractLocalComfyFields(
  graph: Record<string, ComfyApiNode>,
): ComfyExposedField[] {
  return Object.entries(graph).flatMap(([nId, n]) =>
    Object.entries(n.inputs ?? {})
      .filter(([, v]) => typeof v === "string" || typeof v === "number")
      .map(([inp, v]) => ({
        nodeId: nId,
        input: inp,
        label: `${String(n._meta?.title ?? n.class_type)} · ${inp}`,
        classType: n.class_type,
        control: (typeof v === "number" ? "number" : "text") as "number" | "text",
        defaultValue: v as string | number,
        explicitExpose: true,
      })),
  );
}
