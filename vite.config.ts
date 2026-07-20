import { defineConfig } from "vite";
import { crx } from "@crxjs/vite-plugin";
import { manifest } from "./src/manifest.config";

// 构建模式: "store" = 谷歌商店版(无本地转写); "local" = 本地模式版(含 whisper 转写)
// 默认 local,与原行为一致。通过 cross-env BUILD_MODE=store 切换。
const buildMode = process.env.BUILD_MODE === "store" ? "store" : "local";
const isStore = buildMode === "store";
const outDir = isStore ? "dist-store" : "dist-local";

export default defineConfig({
  plugins: [crx({ manifest, browser: "chrome" })],
  // 编译时常量,供 extension-config.js 等按模式分支。
  // Vite 会在打包时把 __LOCAL_MODE__ 替换为字面量 true/false,minifier 会做 DCE。
  define: {
    __LOCAL_MODE__: JSON.stringify(!isStore),
  },
  build: {
    target: "chrome110",
    outDir,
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
