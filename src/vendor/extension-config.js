// 全局配置: 在构建时根据 __LOCAL_MODE__ 编译常量确定 edition 与 enableAudioTranscription。
//
// - local 模式 (默认): enableAudioTranscription = true
//   UI 显示"转写无字幕"按钮,background 接受 transcribeAudio 消息,加载 whisper 模型。
//
// - store 模式 (BUILD_MODE=store): enableAudioTranscription = false
//   UI 隐藏"转写无字幕"按钮,background 在 isAudioTranscriptionEnabled() 守卫处直接拒绝,
//   不会执行到 chrome.runtime.getURL("libs/...") 等本地资源加载逻辑。
//
// __LOCAL_MODE__ 由 vite.config.ts 的 define 注入,Vite 打包时替换为字面量 true/false,
// minifier 会做 DCE,商店版最终代码里不会留下本地转写的开关分支。
globalThis.SmartExtractExtensionConfig = {
  edition: __LOCAL_MODE__ ? "local" : "store",
  enableAudioTranscription: __LOCAL_MODE__,
};

// 注意: 此文件同时被 SW (src/background/index.ts) 和 sidepanel (index.html) 静态 import。
// 不要在此处访问 document 等 DOM API —— SW 环境无 document,会导致 SW 崩溃 (No SW),
// 也会触发 "cross-world extension resource mismatch" 警告。
// sidepanel 的 <title> 设置放在 src/sidepanel/index.ts 中,仅由 sidepanel 加载。
