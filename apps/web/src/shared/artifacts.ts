import type { ArtifactKind, ChatArtifactItem } from "@hlhaya-porta/contracts";

export const STRICT_ARTIFACT_CSP =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none';";

export type MessageRenderSegment =
  | { kind: "prose"; text: string }
  | { kind: "code"; lang: string; code: string }
  | { kind: "artifact"; artifact: ChatArtifactItem };

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function inferArtifactKind(lang: string, body: string): ArtifactKind | null {
  const low = lang.trim().toLowerCase();
  const trimmed = body.trim();
  if (!trimmed) return null;
  if (low === "html" || low === "htm") {
    return trimmed.includes("<") ? "html" : null;
  }
  if (low === "svg" || (low === "xml" && /^<svg[\s>]/i.test(trimmed))) {
    return "svg";
  }
  if (low === "mermaid") {
    return "mermaid";
  }
  if (low === "markdown" || low === "md") {
    const lines = trimmed.split("\n").length;
    return lines >= 4 || /^#\s+/m.test(trimmed) ? "markdown" : null;
  }
  return null;
}

function inferArtifactTitle(kind: ArtifactKind, infoHint: string, body: string, index: number): string {
  const hint = infoHint.trim();
  if (hint) return hint.slice(0, 60);
  if (kind === "html") {
    const mTitle = /<title[^>]*>([^<]+)<\/title>/i.exec(body);
    if (mTitle?.[1]?.trim()) return mTitle[1].trim().slice(0, 60);
    const mH1 = /<h1[^>]*>([^<]+)<\/h1>/i.exec(body);
    if (mH1?.[1]?.trim()) return mH1[1].trim().slice(0, 60);
    return `HTML 界面原型 #${index}`;
  }
  if (kind === "svg") return `SVG 矢量图形 #${index}`;
  if (kind === "mermaid") return `Mermaid 架构图 #${index}`;
  const mMd = /^#{1,3}\s+(.+)$/m.exec(body);
  if (mMd?.[1]?.trim()) return mMd[1].trim().slice(0, 60);
  return `Markdown 结构报告 #${index}`;
}

export function parseMessageSegments(messageId: string, text: string): MessageRenderSegment[] {
  if (!text.includes("```")) return [{ kind: "prose", text }];

  const fenceRe = /```([a-zA-Z0-9_-]*)([^\n]*)\n([\s\S]*?)```/g;
  const segments: MessageRenderSegment[] = [];
  let cursor = 0;
  let artifactIdx = 0;

  for (const match of text.matchAll(fenceRe)) {
    const start = match.index ?? 0;
    if (start > cursor) {
      const before = text.slice(cursor, start);
      if (before.trim()) segments.push({ kind: "prose", text: before });
    }
    const lang = match[1] ?? "";
    const infoHint = match[2] ?? "";
    const body = (match[3] ?? "").replace(/\n$/, "");
    const artKind = inferArtifactKind(lang, body);
    if (artKind) {
      artifactIdx += 1;
      const lineCount = Math.max(1, body.split("\n").length);
      const byteLength = new TextEncoder().encode(body).byteLength;
      segments.push({
        kind: "artifact",
        artifact: {
          id: `${messageId}:art:${artifactIdx}`,
          messageId,
          kind: artKind,
          title: inferArtifactTitle(artKind, infoHint, body, artifactIdx),
          content: body,
          lineCount,
          byteLength,
        },
      });
    } else {
      segments.push({ kind: "code", lang: lang || "text", code: body });
    }
    cursor = start + match[0].length;
  }

  if (cursor < text.length) {
    const tail = text.slice(cursor);
    if (tail.trim()) segments.push({ kind: "prose", text: tail });
  }

  return segments.length ? segments : [{ kind: "prose", text }];
}

export function buildSandboxedHtmlSrcDoc(rawHtml: string): string {
  // 三重纵深防御：剥离内嵌脚本/内联事件及 CSP/base 覆盖标签 + 零脚本/零外网 CSP + sandbox="" 不透明 null 源
  const cleaned = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, "")
    .replace(/<base\b[^>]*>/gi, "");
  const headInjection = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${STRICT_ARTIFACT_CSP}">`;
  if (/<head[\s>]/i.test(cleaned)) {
    return cleaned.replace(/<head([^>]*)>/i, `<head$1>${headInjection}`);
  }
  if (/<html[\s>]/i.test(cleaned)) {
    return cleaned.replace(/<html([^>]*)>/i, `<html$1><head>${headInjection}</head>`);
  }
  return `<!doctype html><html><head>${headInjection}</head><body>${cleaned}</body></html>`;
}

export function buildSandboxedSvgSrcDoc(rawSvg: string): string {
  const safeSvg = rawSvg
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${STRICT_ARTIFACT_CSP}"><style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#f8f6f0;overflow:auto;padding:16px;box-sizing:border-box}svg{max-width:100%;max-height:100%;height:auto}</style></head><body>${safeSvg}</body></html>`;
}

export function renderOfflineMermaidSvg(source: string): string {
  const lines = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("%%"));
  const nodes = new Map<string, string>();
  const edges: Array<{ from: string; to: string; label?: string }> = [];

  const ensureNode = (rawToken: string): string => {
    const m = /^([A-Za-z0-9_.-]+)(?:\[["']?(.+?)["']?\]|\(["']?(.+?)["']?\)|\{["']?(.+?)["']?\})?$/.exec(
      rawToken.trim(),
    );
    const id = m?.[1] ?? rawToken.trim();
    const label = m?.[2] ?? m?.[3] ?? m?.[4];
    if (!nodes.has(id) || label) {
      nodes.set(id, label ?? nodes.get(id) ?? id);
    }
    return id;
  };

  for (const row of lines.slice(1)) {
    const edgeMatch = /^(.+?)\s*(?:-->|==>|-\.->|->>|-->>)\s*(?:\|([^|]+)\|\s*)?(.+?)(?:\s*:\s*(.+))?$/.exec(row);
    if (edgeMatch) {
      const from = ensureNode(edgeMatch[1]!);
      const to = ensureNode(edgeMatch[3]!);
      edges.push({ from, to, label: (edgeMatch[2] ?? edgeMatch[4])?.trim() });
    } else if (/^[A-Za-z0-9_.-]+[\[({]/.test(row)) {
      ensureNode(row);
    }
  }

  if (nodes.size === 0) {
    nodes.set("root", lines[0] ?? "Mermaid Diagram");
  }

  const ordered = [...nodes.entries()];
  const boxW = 200;
  const boxH = 40;
  const gapY = 38;
  const pad = 28;
  const width = 460;
  const height = pad * 2 + ordered.length * boxH + Math.max(0, ordered.length - 1) * gapY;
  const pos = new Map<string, { x: number; y: number }>();
  ordered.forEach(([id], idx) => {
    pos.set(id, { x: (width - boxW) / 2, y: pad + idx * (boxH + gapY) });
  });

  const edgeSvg = edges
    .map((e) => {
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      if (!a || !b) return "";
      const x1 = a.x + boxW / 2;
      const y1 = a.y + boxH;
      const x2 = b.x + boxW / 2;
      const y2 = b.y;
      const midY = (y1 + y2) / 2;
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#4a5550" stroke-width="1.5" marker-end="url(#arrow)" />${
        e.label
          ? `<text x="${x1 + 8}" y="${midY}" font-family="sans-serif" font-size="11" fill="#3d5e4d">${escapeHtml(e.label)}</text>`
          : ""
      }`;
    })
    .join("");

  const nodeSvg = ordered
    .map(([id, label]) => {
      const p = pos.get(id)!;
      return `<g transform="translate(${p.x},${p.y})"><rect width="${boxW}" height="${boxH}" rx="4" fill="#ffffff" stroke="#2c3e35" stroke-width="1.5"/><text x="${
        boxW / 2
      }" y="${
        boxH / 2 + 4
      }" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#1c2822">${escapeHtml(
        label.slice(0, 26),
      )}</text></g>`;
    })
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#4a5550"/></marker></defs>${edgeSvg}${nodeSvg}</svg>`;
  return buildSandboxedSvgSrcDoc(svg);
}

export function buildSandboxedMarkdownSrcDoc(md: string): string {
  const htmlLines = md.split(/\r?\n/).map((line) => {
    const h3 = /^###\s+(.+)$/.exec(line);
    if (h3) return `<h3>${escapeHtml(h3[1]!)}</h3>`;
    const h2 = /^##\s+(.+)$/.exec(line);
    if (h2) return `<h2>${escapeHtml(h2[1]!)}</h2>`;
    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1) return `<h1>${escapeHtml(h1[1]!)}</h1>`;
    const li = /^[-*]\s+(.+)$/.exec(line);
    if (li) return `<li>${escapeHtml(li[1]!)}</li>`;
    if (!line.trim()) return `<div class="sp"></div>`;
    return `<p>${escapeHtml(line)}</p>`;
  });
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${STRICT_ARTIFACT_CSP}"><style>body{margin:0;padding:20px 24px;font-family:system-ui,-apple-system,sans-serif;background:#f8f6f0;color:#1c2520;line-height:1.6;font-size:14px}h1,h2,h3{margin:14px 0 6px}p,li{margin:4px 0}.sp{height:8px}</style></head><body>${htmlLines.join("")}</body></html>`;
}
