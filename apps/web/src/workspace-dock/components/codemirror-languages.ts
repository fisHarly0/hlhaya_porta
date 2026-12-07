import type { Extension } from "@codemirror/state";

type LangLoader = () => Promise<Extension>;

const cache = new Map<string, Promise<Extension>>();

const EXT_INFO: Record<string, { label: string; key?: string; loader?: LangLoader }> = {
  ts: {
    label: "TypeScript",
    key: "ts",
    loader: () => import("@codemirror/lang-javascript").then((m) => m.javascript({ typescript: true })),
  },
  tsx: {
    label: "TSX",
    key: "tsx",
    loader: () =>
      import("@codemirror/lang-javascript").then((m) => m.javascript({ typescript: true, jsx: true })),
  },
  mts: {
    label: "TypeScript",
    key: "ts",
    loader: () => import("@codemirror/lang-javascript").then((m) => m.javascript({ typescript: true })),
  },
  cts: {
    label: "TypeScript",
    key: "ts",
    loader: () => import("@codemirror/lang-javascript").then((m) => m.javascript({ typescript: true })),
  },
  js: {
    label: "JavaScript",
    key: "js",
    loader: () => import("@codemirror/lang-javascript").then((m) => m.javascript()),
  },
  mjs: {
    label: "JavaScript",
    key: "js",
    loader: () => import("@codemirror/lang-javascript").then((m) => m.javascript()),
  },
  cjs: {
    label: "JavaScript",
    key: "js",
    loader: () => import("@codemirror/lang-javascript").then((m) => m.javascript()),
  },
  jsx: {
    label: "JSX",
    key: "jsx",
    loader: () => import("@codemirror/lang-javascript").then((m) => m.javascript({ jsx: true })),
  },
  json: {
    label: "JSON",
    key: "json",
    loader: () => import("@codemirror/lang-json").then((m) => m.json()),
  },
  jsonc: {
    label: "JSON",
    key: "json",
    loader: () => import("@codemirror/lang-json").then((m) => m.json()),
  },
  css: {
    label: "CSS",
    key: "css",
    loader: () => import("@codemirror/lang-css").then((m) => m.css()),
  },
  html: {
    label: "HTML",
    key: "html",
    loader: () => import("@codemirror/lang-html").then((m) => m.html()),
  },
  htm: {
    label: "HTML",
    key: "html",
    loader: () => import("@codemirror/lang-html").then((m) => m.html()),
  },
  svg: {
    label: "SVG/HTML",
    key: "html",
    loader: () => import("@codemirror/lang-html").then((m) => m.html()),
  },
  md: {
    label: "Markdown",
    key: "md",
    loader: () => import("@codemirror/lang-markdown").then((m) => m.markdown()),
  },
  markdown: {
    label: "Markdown",
    key: "md",
    loader: () => import("@codemirror/lang-markdown").then((m) => m.markdown()),
  },
  py: {
    label: "Python",
    key: "py",
    loader: () => import("@codemirror/lang-python").then((m) => m.python()),
  },
  rs: {
    label: "Rust",
    key: "rs",
    loader: () => import("@codemirror/lang-rust").then((m) => m.rust()),
  },
  sql: {
    label: "SQL",
    key: "sql",
    loader: () => import("@codemirror/lang-sql").then((m) => m.sql()),
  },
};

function fileExtension(filePath: string): string {
  const base = filePath.split(/[\\/]/).at(-1) ?? "";
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function detectLanguageLabel(filePath: string): string {
  const ext = fileExtension(filePath);
  return EXT_INFO[ext]?.label ?? (ext ? ext.toUpperCase() : "Plain Text");
}

export async function loadLanguageExtension(filePath: string): Promise<Extension | null> {
  const ext = fileExtension(filePath);
  const spec = EXT_INFO[ext];
  if (!spec?.key || !spec.loader) return null;
  let pending = cache.get(spec.key);
  if (!pending) {
    pending = spec.loader();
    cache.set(spec.key, pending);
  }
  return pending;
}
