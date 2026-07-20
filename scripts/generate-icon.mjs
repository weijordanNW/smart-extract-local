// 生成 B站风格的插件图标
// 使用 trae-api-cn 的 text_to_image 接口生成原图，然后用 sharp 缩放为 16/32/48/128
import { URL } from "node:url";
import { writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

// 构建提示词：B站卡通娘风格（22娘/33娘），TV 吉祥物，下载箭头，粉蓝渐变
// 加入随机种子避免缓存
const seed = Date.now();
const prompt =
  `Cute chibi anime mascot girl icon, Bilibili 22 girl style, a kawaii young anime girl character with long twin-tail hair in pink and blue colors, big sparkly anime eyes, smiling, wearing a dress with Bilibili pink #FB7299 and blue #00A1D6 colors, she is hugging a small retro television set with bunny-ear antenna, a white download arrow icon floating at the bottom center, beautiful pink to blue gradient background, soft cel shading anime illustration, high quality detailed anime art, modern app icon, centered, rounded square, no text, seed ${seed}`;

const imageSize = "square_hd"; // 高清正方形
const apiUrl = `https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?prompt=${encodeURIComponent(
  prompt
)}&image_size=${imageSize}`;

console.log("正在生成图标，调用文生图接口...");
console.log("API URL:", apiUrl);

async function fetchImage() {
  const res = await fetch(apiUrl);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${res.statusText}`);
  }
  const contentType = res.headers.get("content-type") || "";
  console.log("响应类型:", contentType);
  const buffer = Buffer.from(await res.arrayBuffer());
  return buffer;
}

async function main() {
  const tmpDir = path.join(projectRoot, "tmp-icon");
  if (!existsSync(tmpDir)) {
    await mkdir(tmpDir, { recursive: true });
  }

  const rawFile = path.join(tmpDir, "icon-raw.png");
  let buf;
  try {
    buf = await fetchImage();
    await writeFile(rawFile, buf);
    console.log(`原图已保存到: ${rawFile} (${buf.length} 字节)`);
  } catch (e) {
    console.error("生成图标失败:", e.message);
    process.exit(1);
  }
}

main();
