import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: "./",
  plugins: [react()],
  cacheDir: "F:/dev/cache/hlhaya_porta/vite-web",
  resolve: {
    alias: {
      "@hlhaya-porta/contracts": path.resolve(__dirname, "../../packages/contracts/src/index.ts"),
    },
  },
  build: {
    outDir: "F:/dev/build/hlhaya_porta/web",
    emptyOutDir: true,
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: false,
  },
});
