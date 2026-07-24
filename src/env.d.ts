// 编译时常量声明: 由 vite.config.ts 的 define 注入。
//
// - local 构建: __LOCAL_MODE__ === true
// - store 构建: __LOCAL_MODE__ === false
//
// Vite 在打包时会把所有引用 __LOCAL_MODE__ 的位置替换为字面量 true/false,
// minifier 会进一步做死代码消除,商店版最终产物里不会保留本地转写分支。
declare const __LOCAL_MODE__: boolean;

// 转写质量设置：由 sidepanel/index.ts 维护，script.legacy.js 的
// buildWhisperGenerateOptions 在每次生成时同步读取。
//   antiRepeat    抗重复优化（no_repeat_ngram_size + repetition_penalty），默认开
//   accuracyFirst 准确率优先（beam search，慢 2-4 倍），默认关
interface Window {
  __SmartExtractTranscribeQuality?: {
    antiRepeat?: boolean;
    accuracyFirst?: boolean;
  };
  // script.legacy.js 暴露给上传模式复用的转写链路
  SmartExtractDecodeAudio?: (bytes: Uint8Array | number[] | ArrayBuffer) => Promise<AudioBuffer>;
  SmartExtractTranscribeAudio?: (
    buffer: AudioBuffer,
    cb?: (progress: number, message?: string) => void
  ) => Promise<{
    text: string;
    chunks: Array<{ text: string; timestamp: [number, number] }>;
    srtContent: string;
    language: string;
    languageName: string;
  }>;
}
