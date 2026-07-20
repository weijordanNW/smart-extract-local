import { defineManifest } from "@crxjs/vite-plugin";
import pkg from "../package.json";

// 构建模式: "store" = 谷歌商店版(无本地转写); "local" = 本地模式版(含 whisper 转写)
// 默认 local,与原行为一致。通过 cross-env BUILD_MODE=store 切换。
const isStore = process.env.BUILD_MODE === "store";

// 商店版描述去掉"本地处理"措辞,降低审核风险;
// 本地版保留原描述。
const description = isStore
  ? "一键批量下载B站(Bilibili)视频字幕，支持导出SRT/TXT/MD/DOC格式。支持批量处理个人主页、收藏夹、合集、视频选集、单个视频的字幕，安全高效。"
  : "一键批量下载B站(Bilibili)视频字幕，支持导出SRT/TXT/MD/DOC格式。支持批量处理个人主页、收藏夹、合集、视频选集、单个视频的字幕，本地处理，安全高效。";

// 扩展名称按构建模式区分: 本地版 / 商店版
const name = isStore
  ? "SmartExtract - B站字幕批量处理工具-商店版"
  : "SmartExtract - B站字幕批量处理工具-本地版";

// 商店版不需要 offscreen 权限(offscreen document 仅用于本地 whisper 转写)。
// 详见 src/offscreen/index.html。
const permissions = [
  "sidePanel",
  "activeTab",
  "tabs",
  "storage",
  "scripting",
  "cookies",
  ...(isStore ? [] : ["offscreen"]),
  "downloads",
];

// 商店版不打包 models/* 和 libs/*,因此 web_accessible_resources 也不暴露它们。
const webAccessibleResources = isStore
  ? [
      {
        resources: ["src/offscreen/index.html"],
        matches: ["<all_urls>"],
      },
    ]
  : [
      {
        resources: ["models/*", "libs/*", "src/offscreen/index.html"],
        matches: ["<all_urls>"],
      },
    ];

// 商店版不需要 wasm-unsafe-eval(没有 ORT wasm 执行需求),用更严格的 CSP。
// 本地版保留 wasm-unsafe-eval 以允许 transformers.js 加载 ORT wasm。
const contentSecurityPolicy = {
  extension_pages: isStore
    ? "script-src 'self'; object-src 'self'"
    : "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
};

export const manifest = defineManifest({
  manifest_version: 3,
  name,
  version: pkg.version,
  description,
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
  permissions,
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
  web_accessible_resources: webAccessibleResources,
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
  content_security_policy: contentSecurityPolicy,
});
