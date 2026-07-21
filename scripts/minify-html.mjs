// 构建后压缩 HTML: 把产物目录下所有 .html 文件压缩为单行。
//
// 用法:
//   node scripts/minify-html.mjs dist-store
//   node scripts/minify-html.mjs dist-local
//
// 为什么不放在 Vite 插件里?
// @crxjs/vite-plugin 会在 closeBundle 中继续重写 HTML(替换 script src 等),
// 内联插件的压缩时机不可靠。用独立 post-build 脚本最稳。
import { readFile, writeFile } from "node:fs/promises";
import { readdirSync, statSync } from "node:fs";
import { join, resolve, extname } from "node:path";
import { minify } from "html-minifier-terser";

const targetDir = process.argv[2];
if (!targetDir) {
  console.error("\u2717 用法: node scripts/minify-html.mjs <dist-dir>");
  process.exit(1);
}

const root = resolve(import.meta.dirname, "..");
const distDir = join(root, targetDir);

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (extname(name).toLowerCase() === ".html") out.push(full);
  }
  return out;
}

const htmlFiles = walk(distDir);
if (htmlFiles.length === 0) {
  console.log(`\u26a0 [minify-html] ${distDir} 下没有 .html 文件`);
  process.exit(0);
}

// 压缩选项说明:
// - collapseWhitespace + removeComments: 把多行 HTML 压成单行
// - minifyCSS / minifyJS: 压缩 <style> 和 <script> 内联内容
//   (sidepanel 的 2000 行内联 CSS、offscreen 的内联 JS 都会被压缩)
// - collapseBooleanAttributes / removeRedundantAttributes: 精简属性
// - useShortDoctype: <!doctype html> -> <!doctype html>
// - removeOptionalTags: false 不移除可选标签(如 </html>),避免破坏 @crxjs 注入的脚本引用
// - minifyJS 的 output: { inline_script: true } 不需要,默认会处理
const minifyOptions = {
  collapseWhitespace: true,
  removeComments: true,
  removeAttributeQuotes: false, // 保留属性引号,避免破坏带特殊字符的属性值
  collapseBooleanAttributes: true,
  removeRedundantAttributes: true,
  useShortDoctype: true,
  minifyCSS: true,
  minifyJS: {
    compress: {
      drop_console: false, // 保留 console.log,调试需要
      drop_debugger: true,
    },
    format: {
      comments: false,
    },
  },
  // 不要移除可选标签,@crxjs 重写后的 HTML 结构需要保留
  removeOptionalTags: false,
  // 不要 sortAttributes / sortClassName,避免 diff 噪音
  sortAttributes: false,
  sortClassName: false,
};

let totalOriginal = 0;
let totalMinified = 0;

// 剥离指向 extension-config chunk 的 <link rel="modulepreload">。
// crxjs 会为该 chunk 注入预加载,但它实际在另一个执行环境(world)里加载,
// 预加载资源在 sidepanel world 里用不上,浏览器会打印:
//   "A preload for '...extension-config-*.js' is found, but is not used
//    because it is a cross-world extension resource mismatch."
// 以及 "preloaded using link preload but not used..." 的警告。
// 移除这行预加载即可消除警告,不影响功能(chunk 仍按需在各自 world 加载)。
function stripCrossWorldPreload(html) {
  return html.replace(
    /<link\b[^>]*\brel=["']?modulepreload["']?[^>]*\bhref=["'][^"']*extension-config[^"']*["'][^>]*>\s*/gi,
    ""
  );
}

for (const file of htmlFiles) {
  const original = await readFile(file, "utf8");
  const originalSize = Buffer.byteLength(original);
  const minified = await minify(stripCrossWorldPreload(original), minifyOptions);
  const minifiedSize = Buffer.byteLength(minified);
  await writeFile(file, minified);
  const rel = file.slice(distDir.length + 1).replace(/\\/g, "/");
  const saved = ((1 - minifiedSize / originalSize) * 100).toFixed(1);
  console.log(
    `\u2713 [minify-html] ${rel}  ${originalSize} -> ${minifiedSize} B (-${saved}%)`
  );
  totalOriginal += originalSize;
  totalMinified += minifiedSize;
}

const totalSaved = ((1 - totalMinified / totalOriginal) * 100).toFixed(1);
console.log(
  `\u2713 [minify-html] total  ${totalOriginal} -> ${totalMinified} B (-${totalSaved}%) across ${htmlFiles.length} file(s)`
);
