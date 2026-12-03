import path from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const checkout = path.basename(path.resolve(__dirname, "../.."));
const windows = process.platform === "win32";
const buildDir = process.env.HLHAYA_PORTA_BUILD_ROOT ?? path.join(windows ? "F:/dev/build/hlhaya_porta" : path.join(tmpdir(), "hlhaya_porta-build"), checkout);
const cacheDir = path.join(windows ? "F:/dev/cache/hlhaya_porta" : tmpdir(), checkout, "vite-web");

export default defineConfig({
  base: "./",
  plugins: [react()],
  cacheDir,
  resolve: {
    alias: {
      "@hlhaya-porta/contracts": path.resolve(__dirname, "../../packages/contracts/src/index.ts"),
    },
  },
  build: {
    outDir: path.join(buildDir, "packages/web/dist"),
    emptyOutDir: true,
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: false,
  },
});
