// 从 SVG 生成 16/32/48/128 四个尺寸的 PNG 图标
import sharp from "sharp";
import { readFile, copyFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const svgFile = path.join(projectRoot, "tmp-icon", "icon.svg");

const targetDirs = [
  path.join(projectRoot, "public", "images", "logo"),
  path.join(projectRoot, "SmartExtract-local-v2.0.0", "images", "logo"),
];

const sizes = [16, 32, 48, 128];

async function main() {
  if (!existsSync(svgFile)) {
    throw new Error(`SVG 文件不存在: ${svgFile}`);
  }

  const svgBuffer = await readFile(svgFile);
  console.log(`SVG 文件大小: ${svgBuffer.length} 字节`);

  for (const dir of targetDirs) {
    if (!existsSync(dir)) {
      await import("node:fs/promises").then((m) => m.mkdir(dir, { recursive: true }));
    }
  }

  for (const size of sizes) {
    const outFile = path.join(projectRoot, "tmp-icon", `logo-${size}.png`);
    const info = await sharp(svgBuffer, { density: 384 })
      .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png({ compressionLevel: 9 })
      .toFile(outFile);

    console.log(`生成 logo-${size}.png: ${info.size} 字节 (${info.width}x${info.height})`);

    for (const dir of targetDirs) {
      const dest = path.join(dir, `logo-${size}.png`);
      await copyFile(outFile, dest);
      console.log(`  -> 复制到: ${dest}`);
    }
  }

  console.log("\n所有 SVG -> PNG 图标生成完成！");
}

main().catch((e) => {
  console.error("处理失败:", e);
  process.exit(1);
});
