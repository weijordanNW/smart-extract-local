// 使用 sharp 将原图缩放为 16/32/48/128 四个尺寸，并替换到两个 logo 目录
import sharp from "sharp";
import { readFile, mkdir, copyFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const rawFile = path.join(projectRoot, "tmp-icon", "icon-raw.png");
const tmpDir = path.join(projectRoot, "tmp-icon");

// 目标 logo 目录（public 是源目录，SmartExtract-local-v2.0.0 是构建产物目录）
const targetDirs = [
  path.join(projectRoot, "public", "images", "logo"),
  path.join(projectRoot, "SmartExtract-local-v2.0.0", "images", "logo"),
];

const sizes = [16, 32, 48, 128];

async function main() {
  if (!existsSync(rawFile)) {
    throw new Error(`原图不存在: ${rawFile}`);
  }

  const srcBuffer = await readFile(rawFile);
  console.log(`原图大小: ${srcBuffer.length} 字节`);

  // 先用 sharp 读取元数据确认图像正常
  const meta = await sharp(srcBuffer).metadata();
  console.log(`原图尺寸: ${meta.width} x ${meta.height} (format: ${meta.format})`);

  // 确保所有目标目录存在
  for (const dir of targetDirs) {
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true });
      console.log(`创建目录: ${dir}`);
    }
  }

  // 生成 4 个尺寸并复制到两个目标目录
  for (const size of sizes) {
    const outPath = path.join(tmpDir, `logo-${size}.png`);
    const pngBuffer = await sharp(srcBuffer)
      .resize(size, size, {
        fit: "cover",
        kernel: "lanczos3",
      })
      .png({
        compressionLevel: 9,
        palette: true,
      })
      .toFile(outPath);

    console.log(`生成 logo-${size}.png: ${pngBuffer.size} 字节`);

    // 复制到两个目标目录
    for (const dir of targetDirs) {
      const dest = path.join(dir, `logo-${size}.png`);
      await copyFile(outPath, dest);
      console.log(`  -> 复制到: ${dest}`);
    }
  }

  console.log("\n所有图标生成并替换完成！");
}

main().catch((e) => {
  console.error("处理失败:", e);
  process.exit(1);
});
