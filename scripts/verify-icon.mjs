// 验证生成的 PNG 文件是否有效
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const files = [
  "tmp-icon/icon-raw.png",
  "public/images/logo/logo-16.png",
  "public/images/logo/logo-32.png",
  "public/images/logo/logo-48.png",
  "public/images/logo/logo-128.png",
];

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

for (const rel of files) {
  const file = path.join(projectRoot, rel);
  try {
    const buf = await readFile(file);
    const isPng = buf.slice(0, 8).equals(PNG_SIGNATURE);
    const meta = await sharp(buf).metadata();
    console.log(`${rel}`);
    console.log(`  大小: ${buf.length} 字节`);
    console.log(`  PNG签名: ${isPng ? "有效" : "无效"}`);
    console.log(`  元数据: ${meta.width}x${meta.height} format=${meta.format} channels=${meta.channels} hasAlpha=${meta.hasAlpha}`);
    console.log("");
  } catch (e) {
    console.log(`${rel}: 错误 - ${e.message}`);
  }
}
