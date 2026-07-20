import { defineConfig } from "vite";
import { crx } from "@crxjs/vite-plugin";
import { manifest } from "./src/manifest.config";

export default defineConfig({
  plugins: [crx({ manifest, browser: "chrome" })],
  build: {
    target: "chrome110",
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        chunkFileNames: "assets/[name]-[hash].js",
        entryFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
  publicDir: "public",
  server: {
    port: 5173,
    strictPort: true,
    hmr: {
      port: 5174,
    },
  },
});
