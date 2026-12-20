import { defineConfig } from "vite";

export default defineConfig({
  // Relative to the repo root; the server serves ./public in production.
  root: ".",
  publicDir: false,
  build: {
    outDir: "public",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
    cssCodeSplit: false,
    reportCompressedSize: true,
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:3000",
    },
  },
});
