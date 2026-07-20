// sidepanel 入口
//
// 原 sidepanel.html 通过 3 个 <script src> 顺序加载：
//   1. extension-config.js  (全局配置) - 已在 index.html 中通过 ../vendor/ 引入
//   2. jszip.min.js          (ZIP 打包库) - 已在 index.html 中通过 ../vendor/ 引入
//   3. script.js             (业务逻辑) - 这里通过 import 旧 script.legacy.js 接入
//
// 保持加载顺序: config -> jszip -> script.legacy, 与原项目完全等价。

import "../vendor/script.legacy.js";

// ============================================================================
// 视频列表筛选条
// 不侵入旧版 script.legacy.js：在表格行渲染完成后，按当前筛选条件对 tbody 中的
// <tr> 进行显示/隐藏。通过 MutationObserver 监听 #videoTableBody 的变化，确保
// 旧逻辑重新渲染表格时筛选状态依然生效。
// ============================================================================
(function initVideoFilterBar() {
  // 筛选条件：null/空值表示该条件不生效
  const filterState = {
    keyword: "", // 标题/作者关键词
    subtitleStatus: "" as "" | "has" | "none", // 字幕状态
    dateStart: "", // 发布日期起 (YYYY-MM-DD)
    dateEnd: "", // 发布日期止 (YYYY-MM-DD)
    active: false, // 是否已应用筛选（点击"查询"后置为 true）
  };

  function $(id: string): HTMLElement | null {
    return document.getElementById(id);
  }

  // 判断一行是否是"有字幕"
  // 旧渲染逻辑里：有字幕时单元格内会出现绿色 ✅ 标记 (外挂字幕/转写字幕)
  function rowHasSubtitle(statusCell: HTMLElement): boolean {
    const txt = (statusCell.textContent || "").trim();
    if (!txt) return false;
    // 绿色标记会带 ✅；同时兜底匹配已知有字幕文案
    if (txt.includes("✅")) return true;
    return ["外挂字幕", "转写字幕", "已获取AI字幕", "已获取字幕", "B站字幕", "获取成功"].some(
      (s) => txt.includes(s)
    );
  }

  // 解析单元格中的日期文本，返回 YYYY-MM-DD 字符串；解析失败返回 ""
  function parseCellDate(text: string): string {
    const t = (text || "").trim();
    if (!t || t === "-") return "";
    // 直接是 YYYY-MM-DD
    const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    // 兼容 YYYY/MM/DD
    const m2 = t.match(/^(\d{4})\/(\d{2})\/(\d{2})/);
    if (m2) return `${m2[1]}-${m2[2]}-${m2[3]}`;
    // 尝试 Date 解析
    const d = new Date(t);
    if (!isNaN(d.getTime())) {
      const y = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, "0");
      const da = String(d.getDate()).padStart(2, "0");
      return `${y}-${mo}-${da}`;
    }
    return "";
  }

  // 单行是否匹配当前筛选条件
  function rowMatches(row: HTMLTableRowElement): boolean {
    // 占位行（暂无视频）始终展示
    if (!row.cells || row.cells.length < 7) return true;

    const titleCell = row.cells[1];
    const authorCell = row.cells[2];
    const dateCell = row.cells[3];
    const statusCell = row.cells[4];

    // 1. 关键词：标题或作者包含
    if (filterState.keyword) {
      const kw = filterState.keyword.toLowerCase();
      const title = (titleCell?.textContent || "").toLowerCase();
      const author = (authorCell?.textContent || "").toLowerCase();
      if (!title.includes(kw) && !author.includes(kw)) return false;
    }

    // 2. 字幕状态
    if (filterState.subtitleStatus) {
      const has = rowHasSubtitle(statusCell);
      if (filterState.subtitleStatus === "has" && !has) return false;
      if (filterState.subtitleStatus === "none" && has) return false;
    }

    // 3. 发布日期范围（闭区间）
    if (filterState.dateStart || filterState.dateEnd) {
      const cellDate = parseCellDate(dateCell?.textContent || "");
      if (!cellDate) return false; // 日期无效/缺失时不匹配
      if (filterState.dateStart && cellDate < filterState.dateStart) return false;
      if (filterState.dateEnd && cellDate > filterState.dateEnd) return false;
    }

    return true;
  }

  // 应用筛选：遍历 tbody 行，按匹配结果设置可见性
  function applyFilter() {
    const tbody = $("videoTableBody") as HTMLTableSectionElement | null;
    const info = $("filterResultInfo");
    if (!tbody) return;

    const rows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>("tr"));
    let visibleCount = 0;
    let dataRowCount = 0;

    rows.forEach((row) => {
      const isDataRow = row.cells && row.cells.length >= 7;
      if (isDataRow) dataRowCount++;

      if (!filterState.active) {
        row.classList.remove("filter-hidden");
        if (isDataRow) visibleCount++;
        return;
      }

      if (rowMatches(row)) {
        row.classList.remove("filter-hidden");
        if (isDataRow) visibleCount++;
      } else {
        row.classList.add("filter-hidden");
      }
    });

    // 更新结果提示
    if (info) {
      if (filterState.active && dataRowCount > 0) {
        info.style.display = "block";
        info.classList.add("active");
        info.innerHTML = `筛选结果：共 <span class="count-num">${visibleCount}</span> / ${dataRowCount} 条`;
      } else {
        info.style.display = "none";
        info.classList.remove("active");
        info.innerHTML = "";
      }
    }
  }

  // 读取表单值到 filterState
  function readFormToState() {
    const kw = ($("filterKeyword") as HTMLInputElement | null)?.value.trim() || "";
    const status =
      (($("filterSubtitleStatus") as HTMLSelectElement | null)?.value as "" | "has" | "none") || "";
    const ds = ($("filterDateStart") as HTMLInputElement | null)?.value || "";
    const de = ($("filterDateEnd") as HTMLInputElement | null)?.value || "";
    filterState.keyword = kw;
    filterState.subtitleStatus = status;
    filterState.dateStart = ds;
    filterState.dateEnd = de;
  }

  // 重置筛选条件并清空表单
  function resetFilter() {
    const kw = $("filterKeyword") as HTMLInputElement | null;
    const sel = $("filterSubtitleStatus") as HTMLSelectElement | null;
    const ds = $("filterDateStart") as HTMLInputElement | null;
    const de = $("filterDateEnd") as HTMLInputElement | null;
    if (kw) kw.value = "";
    if (sel) sel.value = "";
    if (ds) ds.value = "";
    if (de) de.value = "";
    filterState.keyword = "";
    filterState.subtitleStatus = "";
    filterState.dateStart = "";
    filterState.dateEnd = "";
    filterState.active = false;
    applyFilter();
  }

  // 点击"查询"
  function onApply() {
    readFormToState();
    // 校验：起止日期同时存在时，起 <= 止
    if (filterState.dateStart && filterState.dateEnd && filterState.dateStart > filterState.dateEnd) {
      const info = $("filterResultInfo");
      if (info) {
        info.style.display = "block";
        info.classList.add("active");
        info.innerHTML = `<span style="color: var(--rose);">起始日期不能晚于结束日期</span>`;
      }
      return;
    }
    // 任意条件非空才视为激活
    const hasAny =
      !!filterState.keyword ||
      !!filterState.subtitleStatus ||
      !!filterState.dateStart ||
      !!filterState.dateEnd;
    filterState.active = hasAny;
    applyFilter();
  }

  // 回车触发查询
  function onKeydown(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      onApply();
    }
  }

  function setup() {
    const tbody = $("videoTableBody");
    if (!tbody) return;

    const kw = $("filterKeyword");
    const sel = $("filterSubtitleStatus");
    const ds = $("filterDateStart");
    const de = $("filterDateEnd");
    const applyBtn = $("filterApplyBtn");
    const resetBtn = $("filterResetBtn");

    applyBtn?.addEventListener("click", onApply);
    resetBtn?.addEventListener("click", resetFilter);
    kw?.addEventListener("keydown", onKeydown);
    sel?.addEventListener("keydown", onKeydown);
    ds?.addEventListener("keydown", onKeydown);
    de?.addEventListener("keydown", onKeydown);

    // 监听旧逻辑重渲染表格：childList 变化时重新应用筛选
    const observer = new MutationObserver(() => {
      applyFilter();
    });
    observer.observe(tbody, { childList: true });

    // 首次应用一次（初始化状态）
    applyFilter();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", setup);
  } else {
    setup();
  }
})();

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