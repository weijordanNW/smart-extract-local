# SmartExtract - B站字幕批量下载工具（local edition）

> 一键批量下载 B 站（Bilibili）视频字幕，本地处理 Whisper 音频转写，安全高效。

Chrome MV3 浏览器扩展。支持从单视频、个人主页、收藏夹、合集、视频选集批量抓取字幕，并内置本地 Whisper 语音转写能力（无字幕视频也能自动生成字幕）。

## 功能特性

### 字幕批量下载
- **批量入口**：单视频 / 个人主页 / 收藏夹 / 合集 / 视频选集 / 搜索结果
- **多类型字幕**：B 站普通 CC 字幕 + AI 字幕自动识别
- **导出格式**：SRT + ZIP 打包（多文件批量导出）
- **元信息嵌入**：可在字幕顶部追加视频标题、UP 主、BV 号等字段

### 本地音频转写（local 版核心能力）
- 完全本地推理，无云端调用，无音频上传
- 内置 Whisper-Small 模型（约 150 MB）
- 通过 Transformers.js + ONNX Runtime Web 在浏览器中跑 ASR
- 支持 4 种语言：中文 / 英文 / 日文 / 韩文
- 充电专属视频自动拦截，避免误用

### 其他
- 侧边栏 UI（side panel），不占用标签页
- B 站 Cookie 自动获取与持久化
- 设置项记忆（导出格式、文件名格式、元信息字段等）

## 快速开始

### 环境要求

- **Node.js** ≥ 18（推荐 20+）
- **Chrome** ≥ 110（支持 MV3 + service worker module）
- 操作系统：Windows / macOS / Linux 均可

### 安装依赖

```bash
npm install
```

### 下载模型文件（首次使用必读）

> ⚠️ Whisper ONNX 模型文件体积较大（合计约 775 MB），**未包含在 git 仓库中**（已在 `.gitignore` 中排除 `*.onnx`）。clone 仓库后必须手动下载，否则扩展运行时音频转写功能不可用。

需要下载的 4 个文件：

| 模型 | 文件 | 大小 | 用途 |
|------|------|------|------|
| whisper-small | `encoder_model_quantized.onnx` | 88 MB | 默认 WASM 推理（必装） |
| whisper-small | `decoder_model_merged_quantized.onnx` | 149 MB | 默认 WASM 推理（必装） |
| whisper-large-v3-turbo | `encoder_model_q4f16.onnx` | 352 MB | WebGPU 加速（可选） |
| whisper-large-v3-turbo | `decoder_model_merged_q4f16.onnx` | 184 MB | WebGPU 加速（可选） |

#### 一键下载（推荐）

项目内置了 `scripts/fetch-models.ps1` 脚本，使用 `huggingface-cli` 从 Hugging Face 拉取，**国内默认走 `hf-mirror.com` 镜像加速**：

```powershell
# 前置：需要 Python 3.8+ 和 pip（脚本会自动安装 huggingface_hub）
.\scripts\fetch-models.ps1
```

脚本会自动完成：
1. 检查并安装 `huggingface_hub`
2. 设置 HF 镜像（如未指定 `HF_ENDPOINT`）
3. 下载 whisper-small 的 `onnx/*` 到 `public/models/whisper-small/`
4. 下载 whisper-large-v3-turbo 的 `onnx/*` 到 `public/models/whisper-large-v3-turbo/`

#### 手动下载

如果想自己控制下载过程，也可以直接运行 `huggingface-cli`：

```powershell
# 安装 huggingface_hub
pip install -U huggingface_hub

# 国内用户建议启用镜像加速
$env:HF_ENDPOINT = "https://hf-mirror.com"

# 下载 whisper-small（必装，~238 MB）
huggingface-cli download Xenova/whisper-small `
  --include "onnx/*" `
  --local-dir public/models/whisper-small

# 下载 whisper-large-v3-turbo（可选，~537 MB，仅 WebGPU 模式用）
huggingface-cli download onnx-community/whisper-large-v3-turbo `
  --include "onnx/*" `
  --local-dir public/models/whisper-large-v3-turbo
```

#### 验证安装

下载完成后，目录结构应为：

```
public/models/
├── whisper-small/
│   ├── config.json
│   ├── tokenizer.json
│   └── onnx/
│       ├── encoder_model_quantized.onnx       ← 88 MB
│       └── decoder_model_merged_quantized.onnx ← 149 MB
└── whisper-large-v3-turbo/
    ├── config.json
    ├── tokenizer.json
    └── onnx/
        ├── encoder_model_q4f16.onnx            ← 352 MB
        └── decoder_model_merged_q4f16.onnx     ← 184 MB
```

> 模型来源：[Xenova/whisper-small](https://huggingface.co/Xenova/whisper-small) 和 [onnx-community/whisper-large-v3-turbo](https://huggingface.co/onnx-community/whisper-large-v3-turbo)，由 transformers.js 社区量化发布。

### 三种使用方式

#### 1. 加载构建产物（验证功能 / 日常使用）

```bash
npm run build
```

构建后产物在 `dist/`，加载方法：

1. 打开 Chrome → 地址栏输入 `chrome://extensions`
2. 右上角开启「开发者模式」
3. 点「加载已解压的扩展程序」
4. 选择项目根目录的 `dist/` 文件夹
5. 访问任意 B 站视频页面，点击浏览器工具栏的 SmartExtract 图标

#### 2. 开发模式 + HMR（二次开发推荐）

```bash
npm run dev
```

启动 Vite dev server。Chrome 加载 `dist/` 后，修改 `src/` 下任何文件会自动热更新（sidepanel 自动刷新，service worker 自动重载），无需手动 reload 扩展。

#### 3. 打包成 zip（上架发布）

```bash
npm run zip
```

把 `dist/` 打成 `SmartExtract-local-v2.0.0.zip`，可直接上传 Chrome Web Store。

## 工程结构

```
SmartExtract-local-v2.0.0/
├── src/                              # 源码
│   ├── manifest.config.ts            # CRXJS manifest 配置（动态生成 dist/manifest.json）
│   ├── background/
│   │   └── index.ts                  # service worker 入口
│   ├── sidepanel/
│   │   ├── index.html                # 侧边栏页面
│   │   └── index.ts                  # 侧边栏入口
│   ├── offscreen/
│   │   └── index.html                # offscreen 文档（音频下载）
│   └── vendor/                       # 旧代码（已格式化，原样接入）
│       ├── extension-config.js       # 全局配置
│       ├── jszip.min.js              # ZIP 打包库
│       ├── background.legacy.js       # service worker 业务逻辑（2297 行）
│       └── script.legacy.js          # 侧边栏业务逻辑（4367 行）
├── public/                           # 静态资源（Vite publicDir）
│   ├── images/                      # logo 图标
│   ├── libs/                        # transformers.js + ONNX Runtime WASM
│   └── models/                      # Whisper / SenseVoice ONNX 模型（~781 MB）
├── scripts/
│   └── zip.mjs                       # 打包脚本
├── legacy-backup/                    # 迁移前的原始文件备份（9 个文件）
├── dist/                             # 构建产物（gitignored）
├── package.json
├── tsconfig.json
├── vite.config.ts
└── .prettierrc.json
```

## npm 命令一览

| 命令 | 作用 |
|------|------|
| `npm run dev` | 启动 Vite dev server，HMR 热更新 |
| `npm run build` | 构建生产产物到 `dist/` |
| `npm run zip` | 把 `dist/` 打成可上架 zip 包 |
| `npm run preview` | 本地预览构建产物 |
| `npm run type-check` | TypeScript 类型检查（不输出文件） |

## 架构说明

### 资源加载链路

```
manifest.json (生成自 src/manifest.config.ts)
├── background.service_worker = service-worker-loader.js
│   └── 引用 dist/assets/index.ts-[hash].js (含 background.legacy.js 全部代码)
├── side_panel.default_path = src/sidepanel/index.html
│   └── 3 个 <script type="module"> 顺序加载:
│       1. ../vendor/extension-config.js   (全局配置)
│       2. ../vendor/jszip.min.js         (ZIP 库)
│       3. ./index.ts                     (import script.legacy.js)
└── web_accessible_resources
    ├── models/*                          (Whisper 模型，~781 MB)
    ├── libs/*                            (transformers.js + ort wasm)
    └── src/offscreen/index.html          (音频下载文档)
```

### 渐进式 TS 迁移策略

工程采用 **渐进式 TypeScript** 策略：

- `tsconfig.json` 启用 `allowJs: true` + `checkJs: false`
- 旧代码（`src/vendor/*.legacy.js`）保持 JavaScript，不参与类型检查
- 新代码用 TypeScript 写（`.ts`），享受类型检查和 IDE 提示
- 后续可逐步把旧代码拆成 ES module 用 TS 重写，不破坏现有功能

### service worker 入口适配

原 `background.js` 用 `importScripts("extension-config.js")` 加载全局配置，这在 MV3 service worker 的 module 模式下不可用。迁移方案：

- `src/background/index.ts` 顶部静态 `import "./vendor/extension-config.js"`
- `src/vendor/background.legacy.js` 首部的 `try { importScripts(...) } catch {}` 删除（5 行小改）
- 其余业务代码完全不动

`chrome.runtime.getURL("libs/transformers.min.js")` 等动态资源路径保留不变，因为 `libs/` 和 `models/` 放在 `public/` 下，构建后输出到 `dist/libs/` 和 `dist/models/`，运行时路径仍然正确。

## 二次开发指南

### 改动现有业务代码

旧代码在 `src/vendor/` 下，已格式化（不是单行压缩），可以直接编辑：

- `background.legacy.js`：service worker 逻辑（B 站 API 调用、字幕下载、Whisper 转写）
- `script.legacy.js`：sidepanel UI 逻辑（表格、导出、设置）
- `sidepanel/index.html`：UI 结构与样式（44 KB 单文件，含内联 `<style>`）

修改后跑 `npm run build` 或在 dev 模式下自动 HMR。

### 新增功能（推荐方式）

新功能用 TypeScript 写独立模块，再从入口文件 import。示例：

```typescript
// src/background/transcribers/sensevoice.ts
export class SenseVoiceTranscriber {
  async initialize() { /* ... */ }
  async transcribe(audio: Float32Array) { /* ... */ }
}
```

```typescript
// src/background/index.ts
import "./vendor/extension-config.js";
import "./vendor/background.legacy.js";
import "./transcribers/sensevoice";  // 新功能入口
```

### 扩展点（适合添加新功能的位置）

| 想加的功能 | 改动位置 |
|----------|---------|
| 新字幕导出格式（TXT/MD/DOCX） | `script.legacy.js` 里 `convertToSRT` 旁边加 `convertToTxt` 等；UI 的 `defaultExportFormat` 下拉加选项 |
| 切换 Whisper 模型（小/大/SenseVoice） | `background.legacy.js` 里 `WhisperTranscriber.initialize` 把 `models/whisper-small` 改为从 `chrome.storage` 读 |
| 翻译字幕 | 新建 `src/background/translate.ts`，接 OpenAI/DeepSeek API，从 sidepanel 收到字幕后调翻译 |
| 历史记录 | 新建 `src/background/history.ts`，用 IndexedDB（Dexie.js）存任务记录 |
| 任务队列 / 重试 | 新建 `src/background/queue.ts`，包装现有 fetch 调用 |

## 测试与验证

### 加载到 Chrome 测试

1. 跑 `npm run build`
2. Chrome → `chrome://extensions` → 开启「开发者模式」
3. 「加载已解压的扩展程序」→ 选 `dist/` 目录
4. 扩展应正常加载，无红色错误

### 功能验证清单

| # | 测试 | 操作 | 期望 |
|---|------|------|------|
| 1 | 扩展加载 | chrome://extensions 加载 dist/ | 出现 SmartExtract 卡片，无错误 |
| 2 | sidepanel 打开 | 点击工具栏图标 | 侧边栏弹出，UI 正常 |
| 3 | Cookie 获取 | sidepanel 点「获取 Cookie」 | 显示已获取 B 站 Cookie |
| 4 | 单视频字幕 | 输入 BV 号 → 批量获取字幕 | 表格出现视频行，状态「有字幕」 |
| 5 | SRT 导出 | 选中行 → 导出 | 下载 .srt 文件，内容合法 |
| 6 | ZIP 批量导出 | 多选 → 选 ZIP 导出 | 下载 .zip，解压含多个文件 |
| 7 | 用户主页批量 | 输入 UP 主空间 URL | 拉取该 UP 主视频列表 |
| 8 | 收藏夹批量 | 输入收藏夹 URL | 拉取收藏夹视频 |
| 9 | 合集批量 | 输入合集 URL | 拉取合集视频 |
| 10 | 音频转写 | 无字幕视频 → 点「转写音频」 | Whisper 加载 → 生成 SRT |
| 11 | 设置持久化 | 改导出格式 → 关闭 sidepanel → 重开 | 设置保留 |

### 常见错误排查

| 错误信息 | 原因 | 修复 |
|---------|------|------|
| `Cannot use import statement outside a module` | service worker 未识别为 module | 检查 `dist/manifest.json` 的 `background.type` 是否为 `"module"` |
| `Failed to fetch chrome-extension://.../libs/transformers.min.js` | public/ 路径配置错误 | 跑 `npm run build` 重新生成 dist/ |
| `Whisper model not found` | models/ 未复制到 dist/ | 同上，重新 build |
| sidepanel 空白 | script 加载失败 | sidepanel 右键 → 检查 → Console 看具体错误 |
| Cookie 获取失败 | host_permissions 缺失 | 检查 manifest 是否含 `https://*.bilibili.com/*` |
| 与原版冲突 | 同时装了原版 SmartExtract | 在 chrome://extensions 关闭原版 |

## 已知限制与差距

### 与 manifest 描述的差距

manifest 描述里提到「支持导出 SRT/TXT/MD/DOC 格式」，但**实际代码只实现了 SRT**。TXT/MD/DOC 是计划中未完成的功能。详见 `script.legacy.js` 里 `convertToSRT` 函数 —— 这是迁移后可以补齐的扩展点。

### 模型选择

`models/` 下放了 3 个模型（`whisper-small`、`whisper-large-v3-turbo`、`sensevoice-small-int8`），但 `background.legacy.js` 的 `WhisperTranscriber.initialize` **硬编码只用 `whisper-small`**。其他两个模型未启用，可作为后续优化点。

### 任务可靠性

当前批量任务没有真正的队列机制：单次失败即报错返回，无断点续传、无失败重试、无并发限流。处理 100+ 视频合集时可靠性有限，是后续优化的重点。

## 迁移历史

本项目原本是压缩版（minify）的 Chrome 扩展，三个核心源文件均为单行代码：

- `background.js`：1 行 55865 字符 → 格式化后 2297 行
- `script.js`：1 行 98385 字符 → 格式化后 4367 行
- `sidepanel.html`：1 行 44293 字符

迁移过程（详见 `.trae/documents/vite-crxjs-migration-plan.md`）：

1. 用 Prettier 格式化原压缩代码
2. 建立 Vite + CRXJS 工程
3. 旧代码原样作为 `src/vendor/*.legacy.js` 接入
4. 新入口用 TypeScript 写（2-3 行 import）
5. 仅改动 `background.legacy.js` 顶部 5 行（删除 `importScripts` 块）
6. 其他业务代码完全不动

迁移后功能与原扩展完全等价，但获得：HMR 热更新、TypeScript 类型检查、模块化拆分能力、npm 生态可用。

原始压缩版备份在 `legacy-backup/` 目录，迁移失败可随时回退。

## 技术栈

| 层 | 技术 |
|----|------|
| 浏览器扩展 | Chrome Manifest V3 |
| 构建工具 | Vite 5 + @crxjs/vite-plugin 2 |
| 类型系统 | TypeScript 5（渐进式接入） |
| 音频转写 | Transformers.js + ONNX Runtime Web + Whisper-Small |
| 字幕打包 | JSZip |
| UI | 原生 HTML + CSS + JavaScript（无框架） |

## 免责声明

本工具（以下简称"本工具"）仅用于个人学习、技术研究与学术交流目的，严禁用于任何商业用途或任何违反法律法规及平台规则的用途。

使用者应严格遵守中华人民共和国相关法律法规（包括但不限于《中华人民共和国著作权法》《网络安全法》《数据安全法》《个人信息保护法》等）以及哔哩哔哩（B 站）平台的服务协议与社区规范，并确保使用行为不侵犯任何第三方合法权益（包括但不限于著作权、肖像权、隐私权、商业秘密等）。

使用者因使用本工具所产生的一切行为及由此产生的全部法律责任，均由使用者本人独立承担，与本工具开发者无任何关联。

本工具开发者不对本工具的可用性、准确性、完整性作任何明示或暗示的担保，亦不对因使用或无法使用本工具所导致的任何直接或间接损失（包括但不限于数据丢失、利润损失、业务中断）承担责任。

下载、安装或使用本工具即视为使用者已阅读、理解并同意本声明全部内容。如不同意，请立即删除本工具并停止使用。

## 致谢

- 原版 SmartExtract 扩展作者
- [Transformers.js](https://huggingface.co/docs/transformers.js)（Xenova）
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime)