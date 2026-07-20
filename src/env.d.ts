// 编译时常量声明: 由 vite.config.ts 的 define 注入。
//
// - local 构建: __LOCAL_MODE__ === true
// - store 构建: __LOCAL_MODE__ === false
//
// Vite 在打包时会把所有引用 __LOCAL_MODE__ 的位置替换为字面量 true/false,
// minifier 会进一步做死代码消除,商店版最终产物里不会保留本地转写分支。
declare const __LOCAL_MODE__: boolean;
