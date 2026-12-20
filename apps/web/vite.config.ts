import {readFileSync} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const buildDir = process.env.HLHAYA_PORTA_BUILD_ROOT?.trim()
  ? path.resolve(process.env.HLHAYA_PORTA_BUILD_ROOT.trim())
  : path.join(repoRoot, "build");
const cacheRoot = process.env.HLHAYA_PORTA_CACHE_ROOT?.trim()
  ? path.resolve(process.env.HLHAYA_PORTA_CACHE_ROOT.trim())
  : path.join(repoRoot, ".cache");
const cacheDir = path.join(cacheRoot, "vite-web");

export default defineConfig({
  base: "./",
  define:{__PORTA_VERSION__:JSON.stringify(readFileSync(path.resolve(__dirname,'../../VERSION'),'utf8').trim())},
  plugins: [
    react(),
    {
      name: "workbench-csp",
      apply: "build",
      transformIndexHtml() {
        return [
          {
            tag: "meta",
            injectTo: "head-prepend",
            attrs: {
              "http-equiv": "Content-Security-Policy",
              content:
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; connect-src 'self' http://127.0.0.1:* http://localhost:*; frame-src porta-sandbox: data:; object-src 'none'; base-uri 'none'; form-action 'none'",
            },
          },
        ];
      },
    },
  ],
  cacheDir,
  resolve: {
    alias: {
      "@hlhaya-porta/contracts": path.resolve(__dirname, "../../packages/contracts/src/index.ts"),
    },
  },
  build: {
    outDir: path.join(buildDir, "packages/web/dist"),
    emptyOutDir: true,
    rollupOptions: {
      output: { manualChunks: { "react-runtime": ["react", "react-dom/client"] } },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: false,
  },
});
