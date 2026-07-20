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
