// sidepanel 入口
//
// 原 sidepanel.html 通过 3 个 <script src> 顺序加载：
//   1. extension-config.js  (全局配置) - 已在 index.html 中通过 ../vendor/ 引入
//   2. jszip.min.js          (ZIP 打包库) - 已在 index.html 中通过 ../vendor/ 引入
//   3. script.js             (业务逻辑) - 这里通过 import 旧 script.legacy.js 接入
//
// 保持加载顺序: config -> jszip -> script.legacy, 与原项目完全等价。

import "../vendor/script.legacy.js";

// 运行时设置 sidepanel 的 <title>,与 manifest.name 保持一致。
// 此文件仅由 sidepanel 加载,可以安全访问 document。
// 不能放在 src/vendor/extension-config.js 中,因为该文件被 SW 共享,SW 无 document 会导致崩溃。
document.title = __LOCAL_MODE__
  ? "SmartExtract - B站字幕批量处理工具-本地版"
  : "SmartExtract - B站字幕批量处理工具-商店版";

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

  // 排序状态：null = 无排序（恢复原始 q 顺序），"asc" = 升序，"desc" = 降序
  const sortState = {
    direction: null as null | "asc" | "desc",
  };

  // DOM 重排标志：我们自己改变 tbody 子节点时为 true，避免 MutationObserver 递归
  let isMutatingDom = false;

  function $(id: string): HTMLElement | null {
    return document.getElementById(id);
  }

  // 判断一行是否是"有字幕"
  // 旧渲染逻辑里：有字幕时单元格内会出现绿色 ✅ 标记 (外挂字幕/转写字幕)
  // 替换文案后："外挂字幕" → "有字幕"
  function rowHasSubtitle(statusCell: HTMLElement): boolean {
    const txt = (statusCell.textContent || "").trim();
    if (!txt) return false;
    // 绿色标记会带 ✅；同时兜底匹配已知有字幕文案（含替换后的"有字幕"）
    if (txt.includes("✅")) return true;
    return [
      "有字幕",
      "转写字幕",
      "已获取AI字幕",
      "已获取字幕",
      "B站字幕",
      "获取成功",
      "外挂字幕",
    ].some((s) => txt.includes(s));
  }

  // 重写状态单元格的显示文案：
  //   "外挂字幕"     → "有字幕"
  //   "无外挂字幕"   → "无字幕"
  // 注意：必须先替换 "无外挂字幕"，否则会被 "外挂字幕" 规则命中。
  // 仅修改文本节点，保留 span 等样式元素。
  function reformatStatusCell(statusCell: HTMLElement) {
    const walker = document.createTreeWalker(statusCell, NodeFilter.SHOW_TEXT, null);
    let node: Text | null = walker.nextNode() as Text | null;
    while (node) {
      const original = node.nodeValue || "";
      if (!original) {
        node = walker.nextNode() as Text | null;
        continue;
      }
      const replaced = original
        .replace(/无外挂字幕/g, "无字幕")
        .replace(/外挂字幕/g, "有字幕");
      if (replaced !== original) {
        node.nodeValue = replaced;
      }
      node = walker.nextNode() as Text | null;
    }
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

  // ============================================================================
  // 排序：按"发布日期"列排序表格行。
  //
  // 兼容性：
  //   - 与筛选兼容：筛选仅修改 row 的 class/display，不改变 DOM 顺序。
  //     排序改变 DOM 顺序后，applyFilter 仍能正确显示/隐藏行。
  //   - 与旧逻辑重渲染兼容：通过 MutationObserver 监听 childList 变化。
  //     检测到 legacy 重新渲染时，先分配 data-original-index 记录 q 顺序，
  //     再重新应用排序，保持 sortState 跨重渲染持续生效。
  //   - 避免递归：DOM 重排时设置 isMutatingDom 标志跳过 observer 回调。
  // ============================================================================

  // 给当前 tbody 中的所有行按当前 DOM 顺序分配 data-original-index，
  // 用于"无排序"状态下恢复 legacy 渲染时的原始顺序（q 数组顺序）。
  // 应在 legacy 重新渲染后立即调用。
  function assignOriginalIndices() {
    const tbody = $("videoTableBody");
    if (!tbody) return;
    const rows = tbody.querySelectorAll<HTMLTableRowElement>("tr");
    rows.forEach((row, i) => {
      row.dataset.originalIndex = String(i);
    });
  }

  // 根据 sortState.direction 排序 tbody 中的行；同时更新表头视觉状态。
  // - direction === null：按 data-originalIndex 升序恢复 q 顺序
  // - direction === "asc"：按发布日期升序（无效日期排到末尾）
  // - direction === "desc"：按发布日期降序（无效日期排到末尾）
  function applySort() {
    // 更新表头视觉状态
    const th = $("publishDateTh");
    if (th) {
      th.classList.remove("sort-asc", "sort-desc");
      if (sortState.direction === "asc") th.classList.add("sort-asc");
      else if (sortState.direction === "desc") th.classList.add("sort-desc");
    }

    const tbody = $("videoTableBody");
    if (!tbody) return;

    const allRows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>("tr"));
    if (allRows.length === 0) return;

    // 占位行（如"暂无视频"）始终排到末尾，不参与排序
    const dataRows = allRows.filter((r) => r.cells && r.cells.length >= 7);
    const placeholderRows = allRows.filter((r) => !r.cells || r.cells.length < 7);

    if (sortState.direction === "asc" || sortState.direction === "desc") {
      const dir = sortState.direction;
      dataRows.sort((a, b) => {
        const aDate = parseCellDate(a.cells[3]?.textContent || "");
        const bDate = parseCellDate(b.cells[3]?.textContent || "");
        // 无效日期一律排到最后（与方向无关，保持稳定）
        if (!aDate && !bDate) return 0;
        if (!aDate) return 1;
        if (!bDate) return -1;
        const cmp = aDate.localeCompare(bDate);
        return dir === "asc" ? cmp : -cmp;
      });
    } else {
      // 无排序：按原始 q 顺序恢复
      dataRows.sort((a, b) => {
        const ai = parseInt(a.dataset.originalIndex || "0", 10);
        const bi = parseInt(b.dataset.originalIndex || "0", 10);
        return ai - bi;
      });
    }

    // 重新插入：数据行在前，占位行在后
    isMutatingDom = true;
    dataRows.forEach((r) => tbody.appendChild(r));
    placeholderRows.forEach((r) => tbody.appendChild(r));
    isMutatingDom = false;
  }

  // 排序按钮点击：循环切换 无 -> 升序 -> 降序 -> 无
  function onSortClick() {
    if (sortState.direction === null) sortState.direction = "asc";
    else if (sortState.direction === "asc") sortState.direction = "desc";
    else sortState.direction = null;
    applySort();
    requestAnimationFrame(updateOverflowTitles);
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
  // 同时对字幕状态单元格做文案重写（外挂字幕→有字幕 / 无外挂字幕→无字幕）
  function applyFilter() {
    const tbody = $("videoTableBody") as HTMLTableSectionElement | null;
    const info = $("filterResultInfo");
    if (!tbody) return;

    const rows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>("tr"));
    let visibleCount = 0;
    let dataRowCount = 0;

    rows.forEach((row) => {
      const isDataRow = row.cells && row.cells.length >= 7;
      if (isDataRow) {
        dataRowCount++;
        // 重写状态文案（幂等，多次调用安全）
        reformatStatusCell(row.cells[4] as HTMLElement);
      }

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

  // 简易防抖：延迟 ms 后执行 fn，期间再次调用会重置计时器
  function debounce(fn: () => void, ms: number): () => void {
    let timer: ReturnType<typeof setTimeout> | null = null;
    return () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn();
      }, ms);
    };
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

    // 关键词：实时防抖查询（300ms）
    const debouncedApply = debounce(onApply, 300);
    kw?.addEventListener("input", debouncedApply);
    kw?.addEventListener("keydown", onKeydown);

    // 字幕状态下拉：change 时立即查询
    sel?.addEventListener("change", onApply);
    sel?.addEventListener("keydown", onKeydown);

    // 日期范围：change 时立即查询（用户已完成选择）
    ds?.addEventListener("change", onApply);
    de?.addEventListener("change", onApply);
    ds?.addEventListener("keydown", onKeydown);
    de?.addEventListener("keydown", onKeydown);

    // 监听旧逻辑重渲染表格：childList 变化时重新应用筛选 + 排序
    const observer = new MutationObserver(() => {
      // 我们自己重排 DOM 时不处理，避免递归
      if (isMutatingDom) return;
      // legacy 重新渲染后，DOM 顺序即为 q 顺序，记录原始索引
      // 以便用户切换到"无排序"时能恢复
      assignOriginalIndices();
      applyFilter();
      applySort();
      // 表格行重渲染后，给溢出的 td 补 title，使鼠标悬浮可看完整内容
      requestAnimationFrame(updateOverflowTitles);
    });
    observer.observe(tbody, { childList: true });

    // 排序表头点击：循环切换 升序 -> 降序 -> 无
    $("publishDateTh")?.addEventListener("click", onSortClick);

    // 首次应用一次（初始化状态）
    assignOriginalIndices();
    applyFilter();
    applySort();
    requestAnimationFrame(updateOverflowTitles);
  }

  // 表格 fixed 布局下，对溢出的单元格（scrollWidth > clientWidth）
  // 同步设置 title 属性，使鼠标悬浮时浏览器原生 tooltip 可见完整文本。
  // 跳过：
  //   - col 2（标题）：保留换行，不截断
  //   - col 7（操作）：内部按钮已自带 title
  function updateOverflowTitles() {
    const tbody = $("videoTableBody");
    if (!tbody) return;
    const rows = tbody.querySelectorAll<HTMLTableRowElement>("tr");
    rows.forEach((row) => {
      const cells = row.cells;
      if (!cells || cells.length < 7) return;
      for (let i = 0; i < cells.length; i++) {
        // 跳过标题列（索引 1）和操作列（索引 6）
        if (i === 1 || i === 6) continue;
        const cell = cells[i] as HTMLElement;
        const text = (cell.textContent || "").trim();
        if (!text) {
          if (cell.hasAttribute("title")) cell.removeAttribute("title");
          continue;
        }
        // 溢出则加 title，未溢出则移除以避免遗留
        if (cell.scrollWidth > cell.clientWidth) {
          if (cell.getAttribute("title") !== text) {
            cell.setAttribute("title", text);
          }
        } else if (cell.hasAttribute("title")) {
          cell.removeAttribute("title");
        }
      }
    });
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