import { defineManifest } from "@crxjs/vite-plugin";
import pkg from "../package.json";

export const manifest = defineManifest({
  manifest_version: 3,
  name: "SmartExtract - B站字幕批量下载工具",
  version: pkg.version,
  description:
    "一键批量下载B站(Bilibili)视频字幕，支持导出SRT/TXT/MD/DOC格式。支持批量处理个人主页、收藏夹、合集、视频选集、单个视频的字幕，本地处理，安全高效。",
  icons: {
    16: "images/logo/logo-16.png",
    32: "images/logo/logo-32.png",
    48: "images/logo/logo-48.png",
    128: "images/logo/logo-128.png",
  },
  action: {
    default_icon: {
      16: "images/logo/logo-16.png",
      32: "images/logo/logo-32.png",
      48: "images/logo/logo-48.png",
      128: "images/logo/logo-128.png",
    },
  },
  permissions: [
    "sidePanel",
    "activeTab",
    "tabs",
    "storage",
    "scripting",
    "cookies",
    "offscreen",
    "downloads",
  ],
  host_permissions: [
    "https://api.bilibili.com/*",
    "https://www.bilibili.com/*",
    "https://i0.hdslb.com/*",
    "https://i1.hdslb.com/*",
    "https://i2.hdslb.com/*",
    "https://aisubtitle.hdslb.com/*",
    "https://upos-sz-mirrorhw.bilivideo.com/*",
    "https://*.bilivideo.com/*",
    "https://cors-anywhere.herokuapp.com/*",
    "https://cdn.jsdelivr.net/*",
    "https://*.bilibili.com/*",
    "https://smart-draw.weijordan.cn/*",
    "http://localhost:5173/*",
    "http://localhost:8788/*",
  ],
  web_accessible_resources: [
    {
      resources: ["models/*", "libs/*", "src/offscreen/index.html"],
      matches: ["<all_urls>"],
    },
  ],
  content_scripts: [
    {
      matches: [
        "https://smart-draw.weijordan.cn/*",
        "http://localhost:5173/*",
        "http://localhost:8788/*",
      ],
      js: ["src/content/smartdraw-relay.ts"],
      run_at: "document_idle",
      world: "ISOLATED",
    },
  ],
  background: {
    service_worker: "src/background/index.ts",
    type: "module",
  },
  side_panel: {
    default_path: "src/sidepanel/index.html",
  },
  content_security_policy: {
    extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
  },
});
