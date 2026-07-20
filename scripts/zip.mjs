// 把构建产物打包成可上架/分发的 zip。
//
// 用法:
//   node scripts/zip.mjs             # 默认 local,打包 dist-local/
//   node scripts/zip.mjs store       # 打包 dist-store/ (谷歌商店版)
//   node scripts/zip.mjs local       # 打包 dist-local/ (本地模式版)
import AdmZip from "adm-zip";
import { readdirSync, statSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";

const mode = process.argv[2] === "store" ? "store" : "local";
const root = resolve(import.meta.dirname, "..");
const distDir = join(root, mode === "store" ? "dist-store" : "dist-local");

if (!existsSync(distDir)) {
  console.error(`\u2717 产物目录不存在: ${distDir}`);
  console.error(`  请先执行 npm run build:${mode}`);
  process.exit(1);
}

const version = JSON.parse(
  await import("node:fs/promises").then((m) => m.readFile(join(root, "package.json"), "utf8"))
).version;
const outZip = join(root, `SmartExtract-${mode}-v${version}.zip`);

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const zip = new AdmZip();
for (const file of walk(distDir)) {
  const rel = file.slice(distDir.length + 1).replace(/\\/g, "/");
  // addLocalFile 第二个参数是"目录前缀",会保留原文件名;
  // 直接传完整相对路径会导致每个文件被套一层同名目录。
  // 正确做法:传相对路径的目录部分,根目录文件传空串。
  const dir = dirname(rel);
  zip.addLocalFile(file, dir === "." ? "" : dir);
}
zip.writeZip(outZip);
console.log(`\u2713 [${mode}] ${outZip} (${(zip.toBuffer().length / 1024).toFixed(1)} KB)`);
