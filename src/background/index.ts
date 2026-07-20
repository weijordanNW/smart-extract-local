// background service worker 入口
//
// 旧 background.js 通过 importScripts("extension-config.js") 加载全局配置，
// 在 ES module 模式下改为静态 import。然后加载业务逻辑（旧 background.legacy.js）。
//
// 旧代码内部的 chrome.runtime.getURL("libs/transformers.min.js") 和
// chrome.runtime.getURL("models/whisper-small") 仍可正常解析，
// 因为 libs/ 和 models/ 都在 public/ 下，构建后输出到 dist/libs 和 dist/models。

import "../vendor/extension-config.js";
import "../vendor/background.legacy.js";
