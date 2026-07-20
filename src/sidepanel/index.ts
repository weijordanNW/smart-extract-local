// sidepanel 入口
//
// 原 sidepanel.html 通过 3 个 <script src> 顺序加载：
//   1. extension-config.js  (全局配置) - 已在 index.html 中通过 ../vendor/ 引入
//   2. jszip.min.js          (ZIP 打包库) - 已在 index.html 中通过 ../vendor/ 引入
//   3. script.js             (业务逻辑) - 这里通过 import 旧 script.legacy.js 接入
//
// 保持加载顺序: config -> jszip -> script.legacy, 与原项目完全等价。

import "../vendor/script.legacy.js";

// 免责声明折叠：默认收起，用 chrome.storage.local 记忆用户的展开/收起状态。
(function initDisclaimerToggle() {
  const STORAGE_KEY = "disclaimerCollapsed";

  function setup() {
    const box = document.getElementById("disclaimerBox");
    const toggle = document.getElementById("disclaimerToggle");
    const body = document.getElementById("disclaimerBody");
    if (!box || !toggle || !body) return;

    function apply(collapsed: boolean) {
      box!.setAttribute("data-open", collapsed ? "false" : "true");
      toggle!.setAttribute("aria-expanded", collapsed ? "false" : "true");
      if (collapsed) {
        body!.setAttribute("hidden", "");
      } else {
        body!.removeAttribute("hidden");
      }
    }

    // 读取记忆状态，缺省视为收起。
    try {
      chrome.storage.local.get([STORAGE_KEY], (res) => {
        const collapsed = res && typeof res[STORAGE_KEY] === "boolean" ? res[STORAGE_KEY] : true;
        apply(collapsed);
      });
    } catch {
      apply(true);
    }

    toggle.addEventListener("click", () => {
      const collapsed = toggle.getAttribute("aria-expanded") === "true"; // 当前展开 -> 点击后收起
      apply(collapsed);
      try {
        chrome.storage.local.set({ [STORAGE_KEY]: collapsed });
      } catch {
        /* storage 不可用时忽略，仅本次会话生效 */
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", setup);
  } else {
    setup();
  }
})();