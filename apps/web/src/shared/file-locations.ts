export interface FileLocation {
  path: string;
  line: number;
  label: string;
}
const locations =
  /(?:^|[\s"'\x60([{])((?:(?:[\p{L}\p{N}_.@-]+[\\/])*[\p{L}\p{N}_.@-]+\.[a-zA-Z0-9]{1,12}))(?::(\d+)(?::\d+)?|\((\d+),\d+\))/gu;

export function fileLocationRanges(text: string) {
  const result: (FileLocation & { start: number; end: number })[] = [];
  for (const match of text.matchAll(locations)) {
    const path = match[1].replaceAll("\\", "/").replace(/^\.\//, "");
    if (path.split("/").some((part) => !part || part === ".." || part === ".")) continue;
    const line = Number(match[2] ?? match[3]);
    if (!Number.isSafeInteger(line) || line < 1) continue;
    const label = path + ":" + line;
    const start = match.index + match[0].indexOf(match[1]);
    result.push({ path, line, label, start, end: match.index + match[0].length });
  }
  return result;
}

export function findFileLocations(text: string): FileLocation[] {
  return [...new Map(fileLocationRanges(text).map((r) => [r.label, r])).values()];
}

export function toolResultText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(toolResultText).join("\n");
  if (value && typeof value === "object") return Object.values(value).map(toolResultText).join("\n");
  return "";
}
