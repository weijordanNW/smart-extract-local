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

  // 排序状态：'none' = 原序, 'asc' = 升序(旧→新), 'desc' = 降序(新→旧)
  const sortState = {
    direction: "none" as "none" | "asc" | "desc",
  };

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

  // 排序异常提示（节流：5 秒内仅提示一次，避免刷屏）
  // 复用页面已有的 errorToast 组件做轻量提示
  let lastSortWarningTime = 0;
  function notifySortWarning(count: number) {
    const now = Date.now();
    if (now - lastSortWarningTime < 5000) return;
    lastSortWarningTime = now;
    const toast = $("errorToast");
    const msg = toast?.querySelector<HTMLElement>(".error-toast-message");
    if (msg && toast) {
      msg.textContent = `检测到 ${count} 条视频发布日期格式异常，已将其置于排序末尾`;
      toast.classList.add("show");
      window.setTimeout(() => toast.classList.remove("show"), 3000);
    }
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

  // ============================================================================
  // 发布日期排序
  // - 与筛选协同：排序负责行顺序，筛选负责行可见性，两者互不干扰
  // - 通过 MutationObserver 在表格重渲染后自动重新应用
  // - "已排序检测"避免无谓 DOM 操作，防止观察者自身触发无限循环
  // - 无效日期统一置于末尾并提示
  // ============================================================================
  function applySort() {
    if (sortState.direction === "none") return;
    const tbody = $("videoTableBody") as HTMLTableSectionElement | null;
    if (!tbody) return;

    const allRows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>("tr"));
    if (allRows.length === 0) return;

    // 分离数据行（>=7 个单元格）与占位行；占位行不参与排序
    const dataRows = allRows.filter((r) => r.cells && r.cells.length >= 7);
    if (dataRows.length < 2) return;

    // 解析日期（复用 parseCellDate，返回 YYYY-MM-DD 可直接做字符串比较）
    let invalidCount = 0;
    const keyed = dataRows.map((row) => {
      const dateStr = parseCellDate(row.cells[3]?.textContent || "");
      if (!dateStr) invalidCount++;
      return { row, dateStr };
    });

    // 异常日期提示
    if (invalidCount > 0) {
      notifySortWarning(invalidCount);
    }

    const dir = sortState.direction === "asc" ? 1 : -1;
    // 稳定排序（ES2019+ 保证）：同值/无效项保持原相对顺序
    keyed.sort((a, b) => {
      if (!a.dateStr && !b.dateStr) return 0;
      if (!a.dateStr) return 1; // 无效日期置后（无论升降序）
      if (!b.dateStr) return -1;
      if (a.dateStr === b.dateStr) return 0;
      return (a.dateStr < b.dateStr ? -1 : 1) * dir;
    });

    // 已排序检测：若顺序未变则跳过 DOM 操作，避免 MutationObserver 循环
    let changed = false;
    for (let i = 0; i < keyed.length; i++) {
      if (keyed[i].row !== dataRows[i]) {
        changed = true;
        break;
      }
    }
    if (!changed) return;

    // 重建：占位行（若有）保持在前 + 排序后数据行
    // 使用 DocumentFragment 批量插入，减少重排
    const nonDataRows = allRows.filter((r) => !(r.cells && r.cells.length >= 7));
    const fragment = document.createDocumentFragment();
    nonDataRows.forEach((r) => fragment.appendChild(r));
    keyed.forEach((item) => fragment.appendChild(item.row));
    tbody.appendChild(fragment);
  }

  // 更新表头排序指示器 UI（class + aria-sort）
  function updateSortHeaderUI() {
    const th = $("dateSortHeader");
    if (!th) return;
    th.classList.remove("sort-asc", "sort-desc");
    if (sortState.direction === "asc") th.classList.add("sort-asc");
    else if (sortState.direction === "desc") th.classList.add("sort-desc");
    th.setAttribute(
      "aria-sort",
      sortState.direction === "asc"
        ? "ascending"
        : sortState.direction === "desc"
          ? "descending"
          : "none"
    );
  }

  // 切换排序方向：none → asc → desc → none（三态循环）
  function toggleSort() {
    if (sortState.direction === "none") {
      sortState.direction = "asc";
    } else if (sortState.direction === "asc") {
      sortState.direction = "desc";
    } else {
      sortState.direction = "none";
    }
    updateSortHeaderUI();
    applySort();
    // 排序后重新应用筛选，确保可见性正确
    applyFilter();
    requestAnimationFrame(updateOverflowTitles);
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

    // 发布日期表头排序：点击切换方向，Enter/Space 键盘可达
    const dateHeader = $("dateSortHeader");
    dateHeader?.addEventListener("click", toggleSort);
    dateHeader?.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggleSort();
      }
    });

    // 监听旧逻辑重渲染表格：childList 变化时重新应用排序与筛选
    // applySort 内部有"已排序检测"，自身 DOM 操作不会触发无限循环
    const observer = new MutationObserver(() => {
      applySort();
      applyFilter();
      // 表格行重渲染后，给溢出的 td 补 title，使鼠标悬浮可看完整内容
      requestAnimationFrame(updateOverflowTitles);
    });
    observer.observe(tbody, { childList: true });

    // 首次应用一次（初始化状态）
    applySort();
    applyFilter();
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

// 免责声明折叠：首次使用默认展开，之后用 chrome.storage.local 记忆用户的展开/收起状态。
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

    // 读取记忆状态；首次使用（无记忆值）默认展开，之后严格沿用用户上次的展开/收起选择。
    try {
      chrome.storage.local.get([STORAGE_KEY], (res) => {
        const collapsed = res && typeof res[STORAGE_KEY] === "boolean" ? res[STORAGE_KEY] : false;
        apply(collapsed);
      });
    } catch {
      apply(false);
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

// ============================================================================
// 地址输入与自动识别模块
// 监听 #urlInput 的输入，根据 B 站地址格式特征自动识别地址类型，
// 并通过模拟点击下拉选项来同步 #urlTypeDropdown 的选中状态。
// 不侵入旧版 script.legacy.js：仅通过 DOM 事件触发其内部的 Ye() 状态切换逻辑。
// 识别规则（按优先级从高到低）：
//   1. 搜索页面  search.bilibili.com/(all|video)?keyword=...
//   2. 收藏夹    space.bilibili.com/{mid}/favlist
//                www.bilibili.com/medialist/(detail|play)/ml{fid}
//                www.bilibili.com/(fav|list)/(ml)?{fid}
//                www.bilibili.com/favlist?fid={fid}
//   3. 合集      space.bilibili.com/{mid}/lists/{season_id}
//   4. 个人主页  space.bilibili.com/{mid} 或 space.bilibili.com/{mid}/video
//   5. 视频选集  bilibili.com/video/(BVxxx|avxxx)?p=N (N > 1)
//   6. 单个视频  bilibili.com/video/(BVxxx|avxxx) 或 b23.tv/{code}
// ============================================================================
(function initUrlAutoDetect() {
  type UrlType = "video" | "user" | "favorite" | "collection" | "selection" | "search";

  // B 站地址类型识别：返回 null 表示无法识别
  function detectUrlType(url: string): UrlType | null {
    const raw = String(url || "").trim();
    if (!raw) return null;

    // 规范化：补全 https:// 协议，便于后续 URL 解析
    let normalized = raw;
    if (!/^[a-z][a-z\d+\-.]*:\/\//i.test(normalized)) {
      if (
        /^(www\.|space\.|search\.)?bilibili\.com(\/|$)/i.test(normalized) ||
        /^b23\.tv(\/|$)/i.test(normalized)
      ) {
        normalized = `https://${normalized}`;
      } else {
        return null; // 非 B 站地址
      }
    }

    let urlObj: URL;
    try {
      urlObj = new URL(normalized);
    } catch {
      return null;
    }

    const host = urlObj.hostname.toLowerCase();
    const path = urlObj.pathname;

    // 1. 搜索页面：search.bilibili.com/(all|video)?keyword=...
    if (
      /^search\.bilibili\.com$/i.test(host) &&
      /^\/(all|video)\/?$/i.test(path) &&
      urlObj.searchParams.get("keyword")
    ) {
      return "search";
    }

    // 2. 收藏夹（多种格式）
    // 2a. space.bilibili.com/{mid}/favlist
    if (/^space\.bilibili\.com$/i.test(host) && /^\/\d+\/favlist\/?$/i.test(path)) {
      return "favorite";
    }
    // 2b. www.bilibili.com/medialist/(detail|play)/ml{fid}
    if (
      /(^|\.)bilibili\.com$/i.test(host) &&
      /^\/medialist\/(?:detail|play)\/ml\d+\/?$/i.test(path)
    ) {
      return "favorite";
    }
    // 2c. www.bilibili.com/(fav|list)/(ml)?{fid}
    if (
      /(^|\.)bilibili\.com$/i.test(host) &&
      /^\/(?:fav|list)\/(?:ml)?\d+\/?$/i.test(path)
    ) {
      return "favorite";
    }
    // 2d. www.bilibili.com/favlist?fid={fid}
    if (
      /(^|\.)bilibili\.com$/i.test(host) &&
      /^\/favlist\/?$/i.test(path) &&
      urlObj.searchParams.get("fid")
    ) {
      return "favorite";
    }

    // 3. 合集：space.bilibili.com/{mid}/lists/{season_id}
    if (/^space\.bilibili\.com$/i.test(host) && /^\/\d+\/lists\/\d+\/?$/i.test(path)) {
      return "collection";
    }

    // 4. 个人主页：space.bilibili.com/{mid} 或 space.bilibili.com/{mid}/video
    if (/^space\.bilibili\.com$/i.test(host)) {
      const parts = path.split("/").filter(Boolean);
      if (parts.length === 1 && /^\d+$/.test(parts[0])) {
        return "user";
      }
      if (parts.length === 2 && /^\d+$/.test(parts[0]) && parts[1] === "video") {
        return "user";
      }
    }

    // 5. 视频选集 / 单个视频：bilibili.com/video/(BVxxx|avxxx)
    if (/(^|\.)bilibili\.com$/i.test(host) && /^\/video\/(BV\w+|av\d+)/i.test(path)) {
      const p = urlObj.searchParams.get("p");
      if (p && parseInt(p, 10) > 1) {
        return "selection";
      }
      return "video";
    }

    // 6. b23.tv 短链：默认视为单个视频
    if (/^b23\.tv$/i.test(host) && urlObj.pathname.replace(/^\/+/, "")) {
      return "video";
    }

    return null;
  }

  // 读取当前下拉框的选中类型
  function getCurrentDropdownType(): UrlType | null {
    const dropdown = document.getElementById("urlTypeDropdown");
    if (!dropdown) return null;
    const selected = dropdown.querySelector<HTMLElement>(".custom-select-option.selected");
    return (selected?.getAttribute("data-value") as UrlType | null) ?? null;
  }

  // 通过模拟点击下拉选项来同步选中状态
  // 旧版 script.legacy.js 的 Ye() 会处理选中样式、placeholder、按钮显隐等
  function syncDropdown(type: UrlType): boolean {
    const dropdown = document.getElementById("urlTypeDropdown");
    if (!dropdown) return false;
    const option = dropdown.querySelector<HTMLElement>(
      `.custom-select-option[data-value="${type}"]`
    );
    if (!option) return false;
    if (option.classList.contains("selected")) return false;
    option.click();
    return true;
  }

  // 简易防抖：延迟 ms 后执行 fn，期间再次调用会重置计时器
  function debounce<T extends (...args: any[]) => void>(
    fn: T,
    ms: number
  ): (...args: Parameters<T>) => void {
    let timer: ReturnType<typeof setTimeout> | null = null;
    return (...args: Parameters<T>) => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn(...args);
      }, ms);
    };
  }

  function setup() {
    const inputEl = document.getElementById("urlInput") as HTMLInputElement | null;
    if (!inputEl) return;
    const input: HTMLInputElement = inputEl;

    // 检测当前输入框中的 URL 并同步下拉框选中状态
    function detect() {
      const url = input.value.trim();
      if (!url) return;
      const type = detectUrlType(url);
      if (!type) return; // 无法识别时不强制切换，避免覆盖用户手动选择
      const current = getCurrentDropdownType();
      if (type === current) return; // 已同步
      syncDropdown(type);
    }

    const debouncedDetect = debounce(detect, 250);

    // 用户输入（覆盖键盘输入与粘贴）
    input.addEventListener("input", debouncedDetect);

    // "获取地址"按钮：旧逻辑会异步设置 input.value，不触发 input 事件
    // 用轮询检测 input.value 变化，最长等待 2 秒
    const getPageUrlBtn = document.getElementById("getPageUrlBtn");
    getPageUrlBtn?.addEventListener("click", () => {
      const prev = input.value;
      let attempts = 0;
      const check = () => {
        if (input.value !== prev || attempts > 20) {
          detect();
        } else {
          attempts++;
          setTimeout(check, 100);
        }
      };
      setTimeout(check, 100);
    });

    // 清空按钮：旧逻辑会清空 input.value 并 focus
    const clearBtn = document.querySelector<HTMLButtonElement>("#urlInput + .clear-btn");
    clearBtn?.addEventListener("click", () => {
      setTimeout(detect, 0);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", setup);
  } else {
    setup();
  }
})();

// ============================================================================
// 转写阶段驱动 (进度弹窗内的分阶段清单)
//
// 弹窗里有 4 个阶段（下载解码 / 加载模型 / 识别转写 / 完成）。旧版 legacy 在
// 转写各环节会更新 #progressSubText 的文案（如"在前端解码音频""加载...模型"
// "转写中"等）。这里不侵入 legacy：用 MutationObserver 监听该文案变化，按关键词
// 把清单点亮到对应阶段。这样自定义模式手动点转写、直接/发送模式自动转写，
// 三种入口都能看到一致的阶段进度。
// ============================================================================
(function initTranscribeStages() {
  const containerEl = document.getElementById("progressContainer");
  const subTextEl = document.getElementById("progressSubText");
  const stagesRoot = document.getElementById("transcribeStages");
  const reminder = document.getElementById("transcribeProgressReminder");
  if (!containerEl || !subTextEl || !stagesRoot) return;
  // 收窄为非空局部量，便于在下方闭包中安全引用（TS 不会把上面的 guard 带入闭包）。
  const container: HTMLElement = containerEl;
  const subText: HTMLElement = subTextEl;
  const stagesEl: HTMLElement = stagesRoot;

  const stageItems = Array.from(
    stagesEl.querySelectorAll<HTMLElement>(".transcribe-stage")
  );

  // 文案关键词 → 阶段序号 (1..4)。返回 0 表示与转写无关（如获取字幕/导出），
  // 此时隐藏阶段清单，保持弹窗的通用进度形态。
  function stageOf(text: string): number {
    const t = text || "";
    // 阶段4：全部完成。只认最终的批量完成文案，避免被
    // "音频解码完成，开始转写..."/"模型加载完成，开始转写..." 这类
    // 含"转写"+"完成"的中间态误判为完成。
    if (t.includes("批量转写") && t.includes("完成")) return 4;
    // 阶段3：识别并转写语音。用"开始转写音频"全词，避免匹配到
    // 解码/模型阶段里带"开始转写..."的过渡文案。
    if (
      t.includes("转写中") ||
      t.includes("开始转写音频") ||
      t.includes("处理音频特征") ||
      t.includes("识别")
    )
      return 3;
    // 阶段2：加载 AI 模型
    if (t.includes("模型")) return 2;
    // 阶段1：下载并解码音频 / 准备转写
    if (
      t.includes("解码") ||
      t.includes("下载音频") ||
      t.includes("准备转写") ||
      t.includes("音频")
    )
      return 1;
    return 0;
  }

  // 判断是否处于"转写语境"：只要文案里出现转写相关词，即认为在转写流程中。
  function isTranscribeContext(text: string): boolean {
    const t = text || "";
    return (
      t.includes("转写") ||
      t.includes("解码") ||
      t.includes("模型") ||
      t.includes("音频")
    );
  }

  function applyStage(stage: number) {
    stageItems.forEach((li) => {
      const n = Number(li.dataset.stage || 0);
      li.classList.remove("active", "done");
      if (n < stage) li.classList.add("done");
      else if (n === stage) {
        // 第4阶段(完成)直接标记为 done，其余当前阶段为 active
        li.classList.add(stage === 4 ? "done" : "active");
      }
    });
  }

  function update() {
    // 优先读原始阶段文案 data-stage-msg：转写时 Be 会把可见文本改成"当前第 X/N 个
    // 视频"，阶段关键字只保留在该属性里（见 script.legacy.js P/Be）。
    const text =
      subText.getAttribute("data-stage-msg") || subText.textContent || "";
    const stage = stageOf(text);
    if (stage > 0 && isTranscribeContext(text)) {
      stagesEl.classList.add("show");
      reminder?.classList.add("show");
      applyStage(stage);
    } else {
      stagesEl.classList.remove("show");
    }
  }

  // 监听 #progressSubText 的文本与 data-stage-msg 属性变化
  const obs = new MutationObserver(update);
  obs.observe(subText, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-stage-msg"],
  });

  // 弹窗关闭时清理阶段状态，避免下次复用弹窗时残留
  const containerObs = new MutationObserver(() => {
    if (!container.classList.contains("show")) {
      stagesEl.classList.remove("show");
      stageItems.forEach((li) => li.classList.remove("active", "done"));
    }
  });
  containerObs.observe(container, { attributes: true, attributeFilter: ["class"] });
})();

// ============================================================================
// 操作模式选项卡 (自定义模式 / 直接模式 / 发送模式)
//
// - 自定义模式 (默认): 保持现有手动操作流程不变
// - 直接模式: 用户点击"获取视频"后，自动执行 获取字幕 → 转写无字幕(如需) 流程
// - 发送模式: 在直接模式基础上，额外自动执行 发送字幕 到 SmartDraw 流程
//
// 不侵入旧版 script.legacy.js：通过监听按钮点击和表格变化，以"外部编排"的
// 方式串联现有按钮功能，实现一键自动化。
// ============================================================================
(function initModeTabs() {
  type Mode = "custom" | "direct" | "send" | "upload";
  const STORAGE_KEY = "smartextract_operation_mode";
  const DEFAULT_MODE: Mode = "custom";

  const $ = (id: string): HTMLElement | null => document.getElementById(id);

  const modeTabs = $("modeTabs");
  const tabCustom = $("modeTabCustom");
  const tabDirect = $("modeTabDirect");
  const tabSend = $("modeTabSend");
  // 上传模式 Tab 仅在本地版存在（HTML 中默认 display:none，下方按本地版门禁放开）。
  const tabUpload = $("modeTabUpload");
  if (!modeTabs || !tabCustom || !tabDirect || !tabSend) {
    console.warn("[ModeTabs] 找不到选项卡元素，模块未初始化");
    return;
  }

  // 上传模式所有可切换 Tab 的集合（tabUpload 可能不存在——商店版）。
  const allTabs = [tabCustom, tabDirect, tabSend, tabUpload].filter(
    (t): t is HTMLElement => !!t
  );

  // ---- 本地版门禁 ----
  // 只有本地版（含 whisper 转写、#transcribeAudioBtn 可见）才展示"上传模式"。
  // 与旧版 isLocalMode() 判断一致：编译常量 + 运行时按钮可见性双保险。
  function localTranscribeAvailable(): boolean {
    if (!__LOCAL_MODE__) return false;
    const btn = $("transcribeAudioBtn");
    if (!btn) return false;
    const style = window.getComputedStyle(btn);
    return style.display !== "none" && btn.getAttribute("aria-hidden") !== "true";
  }
  const uploadAvailable = !!tabUpload && localTranscribeAvailable();
  if (tabUpload) {
    tabUpload.style.display = uploadAvailable ? "" : "none";
  }

  // ---- 视图切换：上传模式 vs B站抓取模式 ----
  // 上传模式隐藏 Cookie/地址输入区与视频表格，显示上传面板；其它模式反向恢复。
  const inputContainer = document.querySelector<HTMLElement>(".input-container");
  const videoTableContainer = $("videoTableContainer");
  const uploadPanel = $("uploadModePanel");
  function applyModeView(mode: Mode) {
    const isUpload = mode === "upload";
    if (inputContainer) inputContainer.style.display = isUpload ? "none" : "";
    if (videoTableContainer) videoTableContainer.style.display = isUpload ? "none" : "";
    if (uploadPanel) uploadPanel.style.display = isUpload ? "block" : "none";
  }

  let currentMode: Mode = DEFAULT_MODE;
  let pipelineRunning = false; // 防止并发执行
  let pipelineArmed = false; // 标记"获取视频"已被点击，等待视频入表后启动流水线
  let armTimeout: ReturnType<typeof setTimeout> | null = null;

  // ---- 状态持久化 ----
  function loadMode(): Promise<Mode> {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get([STORAGE_KEY], (res) => {
          const m = res?.[STORAGE_KEY];
          if (m === "direct" || m === "send") return resolve(m);
          // 上传模式仅在本地版可用；商店版忽略该记忆值，回退默认模式。
          if (m === "upload") return resolve(uploadAvailable ? "upload" : DEFAULT_MODE);
          resolve(DEFAULT_MODE);
        });
      } catch {
        resolve(DEFAULT_MODE);
      }
    });
  }

  function saveMode(mode: Mode) {
    try {
      chrome.storage.local.set({ [STORAGE_KEY]: mode });
    } catch {
      /* ignore */
    }
  }

  // ---- UI 更新 ----
  function applyMode(mode: Mode, opts?: { autoStart?: boolean }) {
    const previousMode = currentMode;
    currentMode = mode;
    allTabs.forEach((tab) => {
      const isActive = tab.dataset.mode === mode;
      tab.classList.toggle("active", isActive);
      tab.setAttribute("aria-selected", isActive ? "true" : "false");
    });
    // 切换 B站抓取视图 / 上传面板视图
    applyModeView(mode);
    saveMode(mode);
    console.log(`[ModeTabs] 当前模式: ${mode} (之前: ${previousMode})`);

    // 注意：在插件页面切换模式本身不执行任何流水线，只记忆选择。
    // 对应模式的流水线只在"下次于视频页面点击插件打开侧边栏"时自动执行
    // （见文件末尾 loadMode().then(...) 的初始化逻辑）。
    // 这里仅在切到 direct/send 时给一句提示，说明后续如何触发。
    const isSwitch = opts?.autoStart !== false && previousMode !== mode;
    if (isSwitch && (mode === "direct" || mode === "send")) {
      const label = mode === "send" ? "发送模式" : "直接模式";
      notify(`已切换到${label}：下次在视频页面点击插件时将自动执行`, "info");
    }
  }

  function setRunning(running: boolean) {
    pipelineRunning = running;
    [tabDirect, tabSend].forEach((tab) => {
      if (!tab) return;
      tab.classList.toggle("is-running", running && tab.dataset.mode === currentMode);
      // 恢复默认 badge 文案
      const badge = tab.querySelector<HTMLElement>(".mode-tab-pipeline-badge");
      if (badge) badge.textContent = "运行中";
    });
  }

  // 转写进度显示：仅更新当前模式 Tab badge 上的 "转写 i/total" 文案。
  // is-running 类的开关由 setRunning 统一负责（流水线开始时已置位），
  // 这里不再自行 add，避免给非当前模式的 Tab 也加上而 setRunning(false) 只清当前模式 Tab。
  function setTranscribeProgress(current: number, total: number) {
    [tabDirect, tabSend].forEach((tab) => {
      if (!tab || tab.dataset.mode !== currentMode) return;
      const badge = tab.querySelector<HTMLElement>(".mode-tab-pipeline-badge");
      if (badge) {
        badge.textContent = total > 0 ? `转写 ${current}/${total}` : "转写中";
      }
    });
  }

  // ---- 通知 (复用旧版 toast 元素) ----
  function notify(message: string, type: "info" | "success" | "error" = "info") {
    const isErr = type === "error";
    const toast = isErr ? $("errorToast") : $("successToast");
    if (!toast) return;
    const msgSel = isErr ? ".error-toast-message" : ".success-toast-message";
    const closeSel = isErr ? ".error-toast-close" : ".success-toast-close";
    const msgEl = toast.querySelector(msgSel);
    if (msgEl) msgEl.textContent = message;
    toast.classList.add("show");
    const closeBtn = toast.querySelector(closeSel);
    const hide = () => {
      toast.classList.remove("show");
      closeBtn?.removeEventListener("click", hide);
    };
    closeBtn?.addEventListener("click", hide);
    setTimeout(hide, 3000);
  }

  // ---- 工具函数 ----
  function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  // 等待按钮从禁用状态恢复为可用(用于检测批量操作完成)
  function waitButtonEnabled(
    btn: HTMLElement | null,
    timeoutMs: number,
    intervalMs = 500
  ): Promise<boolean> {
    return new Promise((resolve) => {
      if (!btn) return resolve(false);
      const start = Date.now();
      let wasDisabled = false;
      const check = () => {
        const disabled = (btn as HTMLButtonElement).disabled;
        if (disabled) wasDisabled = true;
        if (wasDisabled && !disabled) return resolve(true);
        if (Date.now() - start >= timeoutMs) return resolve(false);
        setTimeout(check, intervalMs);
      };
      setTimeout(check, intervalMs);
    });
  }

  // 等待转写完成（比 waitButtonEnabled 更抗主线程阻塞）。
  // 转写期间 Whisper 推理会长时间占用主线程，导致定时器回调被大幅延迟、
  // 无法可靠捕捉"按钮 disabled→enabled"的跳变。
  //
  // 两阶段等待：
  //   阶段 1：先等按钮进入 disabled（We(!0) 执行）。此刻推理尚未开始、主线程空闲，
  //           轮询能可靠观测到 disabled。若在 disabledTimeoutMs 内始终未 disabled，
  //           说明转写根本没启动（如确认对话框未出现、点击被忽略），返回 false，
  //           避免"按钮本就可用"被误判为"转写已完成"。
  //   阶段 2：等按钮重新 enabled——legacy 仅在整批转写结束的 finally 中调用 We(!1)，
  //           故按钮一旦恢复即代表转写真正完成。
  function waitTranscribeDone(
    btn: HTMLButtonElement,
    timeoutMs: number,
    intervalMs = 500,
    disabledTimeoutMs = 10000
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const disabledDeadline = Date.now() + disabledTimeoutMs;
      let enableDeadline = 0;
      // 阶段 1：等待按钮进入 disabled
      const waitDisabled = () => {
        if (btn.disabled) {
          enableDeadline = Date.now() + timeoutMs;
          return waitEnabled();
        }
        if (Date.now() >= disabledDeadline) return resolve(false);
        setTimeout(waitDisabled, intervalMs);
      };
      // 阶段 2：等待按钮恢复 enabled
      const waitEnabled = () => {
        if (!btn.disabled) return resolve(true);
        if (Date.now() >= enableDeadline) return resolve(false);
        setTimeout(waitEnabled, intervalMs);
      };
      setTimeout(waitDisabled, intervalMs);
    });
  }

  // 等待发送字幕结果。
  // legacy 的发送处理器是「手动发送」逻辑，成功时调用 Q("已发送...SmartDraw")
  // （复用 successToast），失败时调用 K(...)（复用 errorToast）。流水线复用同一批
  // toast 元素，因此这里通过观测 toast 状态判断真实发送结果，避免固定 sleep 后
  // 无条件关闭侧边栏——发送失败时若仍关闭会把错误提示一并隐藏，让用户误以为成功。
  // 注意：流水线自身的「正在自动发送...」info 文案不含"已发送"，故可靠区分。
  function waitSendResult(timeoutMs: number, intervalMs = 300): Promise<boolean> {
    const successToast = $("successToast");
    const errorToast = $("errorToast");
    return new Promise((resolve) => {
      const start = Date.now();
      const check = () => {
        // 失败：errorToast 显示（发送失败 / 没有可发送内容等）
        if (errorToast?.classList.contains("show")) return resolve(false);
        // 成功：successToast 显示且文案为 legacy 的发送成功文案
        if (successToast?.classList.contains("show")) {
          const txt =
            successToast.querySelector(".success-toast-message")?.textContent || "";
          if (txt.includes("已发送")) return resolve(true);
        }
        if (Date.now() - start >= timeoutMs) return resolve(false);
        setTimeout(check, intervalMs);
      };
      setTimeout(check, intervalMs);
    });
  }

  // 等待 Cookie 输入框有值
  function waitCookieFilled(timeoutMs: number, intervalMs = 500): Promise<boolean> {
    const input = $("bilibiliCookie") as HTMLInputElement | null;
    return new Promise((resolve) => {
      if (!input) return resolve(false);
      if (input.value.trim()) return resolve(true);
      const start = Date.now();
      const check = () => {
        if (input.value.trim()) return resolve(true);
        if (Date.now() - start >= timeoutMs) return resolve(false);
        setTimeout(check, intervalMs);
      };
      setTimeout(check, intervalMs);
    });
  }

  // 判断是否本地版(支持转写)
  function isLocalMode(): boolean {
    const btn = $("transcribeAudioBtn");
    if (!btn) return false;
    const style = window.getComputedStyle(btn);
    return style.display !== "none" && btn.getAttribute("aria-hidden") !== "true";
  }

  // 统计表格中各状态的视频数量
  function getTableStats() {
    const stats = { total: 0, hasSub: 0, noSub: 0, pending: 0, transcribing: 0 };
    const tbody = $("videoTableBody");
    if (!tbody) return stats;
    const rows = tbody.querySelectorAll("tr");
    rows.forEach((row) => {
      const cells = row.querySelectorAll("td");
      if (cells.length < 5) return; // 跳过占位行
      stats.total++;
      const statusText = (cells[4]?.textContent || "").trim();
      if (
        statusText.includes("✅") ||
        statusText.includes("有字幕") ||
        statusText.includes("转写字幕") ||
        statusText.includes("外挂字幕")
      ) {
        stats.hasSub++;
      } else if (statusText.includes("无字幕")) {
        stats.noSub++;
      } else if (statusText.includes("转写中") || statusText.includes("AI转写中")) {
        stats.transcribing++;
      } else if (statusText.includes("获取中") || statusText.includes("未获取")) {
        stats.pending++;
      }
    });
    return stats;
  }

  // 自动点击转写确认对话框的"确认转写"按钮
  function autoConfirmTranscribeDialog(timeoutMs = 8000): Promise<boolean> {
    return new Promise((resolve) => {
      const start = Date.now();
      const check = () => {
        const buttons = document.querySelectorAll("button");
        for (const btn of buttons) {
          if (btn.textContent?.trim() === "确认转写") {
            (btn as HTMLButtonElement).click();
            return resolve(true);
          }
        }
        if (Date.now() - start >= timeoutMs) return resolve(false);
        setTimeout(check, 300);
      };
      check();
    });
  }

  // 武装流水线：标记"获取视频"已被点击，等待视频入表后启动
  function armPipeline() {
    pipelineArmed = true;
    if (armTimeout) clearTimeout(armTimeout);
    // 60秒内没有视频入表则取消武装
    armTimeout = setTimeout(() => {
      pipelineArmed = false;
      armTimeout = null;
    }, 60000);
  }

  // ---- 流水线主流程 ----
  async function runPipeline(mode: "direct" | "send") {
    if (pipelineRunning) {
      console.log("[ModeTabs] 流水线正在运行，跳过");
      return;
    }
    setRunning(true);
    const modeLabel = mode === "send" ? "发送模式" : "直接模式";
    console.log(`[ModeTabs] ${modeLabel} 流水线启动`);

    try {
      // 步骤 1: 检查 Cookie
      const cookieInput = $("bilibiliCookie") as HTMLInputElement | null;
      if (cookieInput && !cookieInput.value.trim()) {
        notify("未检测到 Cookie，正在自动获取...", "info");
        const getCookieBtn = $("getCookieBtn") as HTMLButtonElement | null;
        if (!getCookieBtn) {
          notify("找不到获取 Cookie 按钮", "error");
          return;
        }
        getCookieBtn.click();
        const ok = await waitCookieFilled(60000);
        if (!ok) {
          notify("Cookie 获取超时，流水线中止", "error");
          return;
        }
        notify("Cookie 获取成功，继续执行...", "success");
      }

      // 步骤 2: 若表格为空，自动获取地址 + 获取视频
      if (getTableStats().total === 0) {
        const urlInput = $("urlInput") as HTMLInputElement | null;
        // 2a: URL 输入框为空 → 点击"获取地址"从当前 tab 拉取
        if (urlInput && !urlInput.value.trim()) {
          const getPageUrlBtn = $("getPageUrlBtn") as HTMLButtonElement | null;
          if (getPageUrlBtn) {
            notify(`${modeLabel}：正在获取当前页面地址...`, "info");
            getPageUrlBtn.click();
            // 等待 URL 填入输入框（最多 10 秒）
            const urlStart = Date.now();
            while (!urlInput.value.trim() && Date.now() - urlStart < 10000) {
              await sleep(300);
            }
            if (!urlInput.value.trim()) {
              notify("未能获取当前页面地址，请确保当前 tab 是 B站页面", "error");
              return;
            }
          }
        }
        // 2b: 点击"获取视频"按钮（generateUrlBtn 或 getFavoriteBtn，取可见的那个）
        const generateUrlBtn = $("generateUrlBtn") as HTMLButtonElement | null;
        const getFavoriteBtn = $("getFavoriteBtn") as HTMLButtonElement | null;
        const activeBtn =
          generateUrlBtn && generateUrlBtn.style.display !== "none"
            ? generateUrlBtn
            : getFavoriteBtn;
        if (!activeBtn) {
          notify("找不到获取视频按钮", "error");
          return;
        }
        notify(`${modeLabel}：正在获取视频...`, "info");
        activeBtn.click();
        // 等待视频入表（最多 20 秒）
        let waitCount = 0;
        while (getTableStats().total === 0 && waitCount < 40) {
          await sleep(500);
          waitCount++;
        }
        if (getTableStats().total === 0) {
          notify("未获取到视频，流水线中止", "error");
          return;
        }
      }

      // 步骤 3: 自动获取字幕
      const batchBtn = $("batchGetSubtitleBtn") as HTMLButtonElement | null;
      if (!batchBtn) {
        notify("找不到获取字幕按钮", "error");
        return;
      }
      let stats = getTableStats();
      let didBatchFetch = false;
      if (stats.pending > 0 || (stats.hasSub === 0 && stats.noSub === 0 && stats.total > 0)) {
        notify(`${modeLabel}：正在自动获取字幕...`, "info");
        batchBtn.click();
        const ok = await waitButtonEnabled(batchBtn, 300000);
        if (!ok) {
          notify("获取字幕超时，流水线中止", "error");
          return;
        }
        didBatchFetch = true;
      }

      // 步骤 4: 自动转写无字幕(仅本地版)
      stats = getTableStats();
      if (stats.noSub > 0 && isLocalMode()) {
        const transcribeBtn = $("transcribeAudioBtn") as HTMLButtonElement | null;
        if (transcribeBtn) {
          const totalToTranscribe = stats.noSub;
          const beforeHasSub = stats.hasSub;
          const progressPopup = $("progressContainer");

          // ---- 4a: 先清理上一步"获取字幕"遗留的隐藏定时器 ----
          // 根因：legacy 在批量获取字幕完成时执行的是
          //   P(100,"处理完成!"), setTimeout(N(!1),1500), 按钮立即恢复可用
          // 按钮"立即恢复"而弹窗"1.5s 后才隐藏"。pipeline 靠按钮状态过快进入转写，
          // 那个遗留的 setTimeout(N(!1),1500) 会在转写中途触发，把弹窗关掉；而转写的
          // Be()/P() 只更新文字与进度环、不会重新加 show → 弹窗从此隐身。
          // 之前用 setInterval 守护：在 Whisper 推理长时间占用主线程时无法及时执行，
          // 表现为"弹窗过一会才出现"，且和 legacy 的收尾 hide 互相打架 → 停在 100%。
          //
          // 正确做法：此刻(步骤3、步骤4之间)主线程空闲，先等遗留定时器把弹窗关掉，
          // 再启动转写。转写自身的 N(!0) 会重新弹出弹窗，且此时已无任何待触发的隐藏
          // 定时器，弹窗即可在整个转写过程中稳定常驻。
          if (didBatchFetch && progressPopup) {
            const waitStart = Date.now();
            while (
              progressPopup.classList.contains("show") &&
              Date.now() - waitStart < 2500
            ) {
              await sleep(100);
            }
          }

          // ---- 4b: 启动转写 ----
          notify(
            `${modeLabel}：检测到 ${totalToTranscribe} 个无字幕视频，开始自动转写...`,
            "info"
          );
          setTranscribeProgress(0, totalToTranscribe);
          transcribeBtn.click(); // 内部 N(!0) 重新弹出进度弹窗（此时已无遗留隐藏定时器）
          // 自动确认转写对话框
          await autoConfirmTranscribeDialog();
          // 等待 200ms 确保 We(!0) 已执行（按钮已禁用）
          await sleep(200);

          // ---- 4c: 兜底守护 ----
          // 正常路径下 4a 已消除竞态，弹窗会自然常驻；此处仅作极端情况兜底。
          // 注意：转写结束由 4d 主动收尾，守护会在推理结束、主线程恢复后停止，
          // 不会与收尾 hide 抢夺（收尾在 clearInterval 之后执行）。
          const popupGuard = setInterval(() => {
            if (progressPopup && !progressPopup.classList.contains("show")) {
              progressPopup.classList.add("show");
            }
          }, 300);
          // 启动进度监控：每秒检查表格状态，更新 Tab badge 上的转写进度
          let lastProgress = -1;
          const progressMonitor = setInterval(() => {
            const cur = getTableStats();
            // 已处理 = 转写前无字幕数 - 当前无字幕数 - 当前转写中数
            // (noSub 减少 = 视频被处理了；transcribing 表示正在处理还没完成)
            const processed =
              totalToTranscribe - cur.noSub - cur.transcribing;
            const current = Math.max(0, processed);
            if (current !== lastProgress) {
              lastProgress = current;
              setTranscribeProgress(current, totalToTranscribe);
              console.log(
                `[ModeTabs] 转写进度: ${current}/${totalToTranscribe} (hasSub=${cur.hasSub}, noSub=${cur.noSub}, transcribing=${cur.transcribing})`
              );
            }
          }, 1000);
          // 用抗主线程阻塞的两阶段等待器：先确认按钮进入 disabled（转写确实启动），
          // 再等它恢复 enabled（整批转写结束）。若始终未 disabled，说明转写没启动
          // （确认对话框未出现等），返回 false，避免"按钮本就可用"被误判为"已完成"。
          const ok = await waitTranscribeDone(transcribeBtn, 1800000);
          clearInterval(progressMonitor);
          clearInterval(popupGuard);

          // ---- 4d: 主动收尾隐藏弹窗（不依赖 legacy 的 2s 定时器）----
          // 停止守护后延迟一小会隐藏，让用户看清"100% 完成"，随后关闭弹窗。
          setTimeout(() => {
            if (progressPopup) progressPopup.classList.remove("show");
          }, 1000);
          // 转写完成，恢复"运行中"badge
          setRunning(true);
          if (!ok) {
            notify("转写未正常完成（未启动或超时），继续后续步骤", "error");
          } else {
            const finalStats = getTableStats();
            const successCount = finalStats.hasSub - beforeHasSub;
            notify(
              `转写完成：成功 ${successCount}/${totalToTranscribe}，继续后续步骤`,
              "success"
            );
          }
        }
      } else if (stats.noSub > 0 && !isLocalMode()) {
        notify(`${stats.noSub} 个视频无字幕，当前版本不支持转写`, "info");
      }

      // 步骤 5: 发送模式 - 自动发送字幕到 SmartDraw
      stats = getTableStats();
      if (mode === "send") {
        if (stats.hasSub === 0) {
          notify("没有可发送的字幕，流水线结束", "error");
          return;
        }
        const sendBtn = $("sendSubtitlesBtn") as HTMLButtonElement | null;
        if (!sendBtn) {
          notify("找不到发送字幕按钮", "error");
          return;
        }
        notify(
          `发送模式：正在自动发送 ${stats.hasSub} 个视频的字幕到 SmartDraw...`,
          "info"
        );
        // 清掉上一步可能残留的 toast，确保 waitSendResult 只观测本次发送的结果
        $("successToast")?.classList.remove("show");
        $("errorToast")?.classList.remove("show");
        sendBtn.click();
        // 等待真实发送结果（成功/失败），不再固定 sleep 后无条件关闭
        const sent = await waitSendResult(30000);
        if (!sent) {
          notify("发送字幕失败，流水线中止（侧边栏保持打开）", "error");
          return;
        }
        notify(`${modeLabel} 流水线执行完成，即将关闭侧边栏...`, "success");
        await sleep(1200); // 让用户看清成功提示
        // 步骤 6: 关闭侧边栏（仅发送模式，且仅在发送成功后）
        // chrome.sidePanel.close() 只能在 SW 中调用，需通过消息传递
        try {
          const win = await chrome.windows.getCurrent();
          await chrome.runtime.sendMessage({
            action: "closeSidePanel",
            windowId: win.id,
          });
          console.log("[ModeTabs] 侧边栏关闭请求已发送");
        } catch (err) {
          console.warn("[ModeTabs] 关闭侧边栏失败:", err);
        }
      } else {
        notify(`直接模式完成：成功获取 ${stats.hasSub} 个视频的字幕`, "success");
      }
    } catch (err) {
      console.error("[ModeTabs] 流水线异常:", err);
      notify(`流水线异常: ${(err as Error)?.message || "未知错误"}`, "error");
    } finally {
      setRunning(false);
      // 流水线运行期间若有新视频入表(pipelineArmed 被重新设置)，再运行一次
      if (pipelineArmed && getTableStats().total > 0) {
        pipelineArmed = false;
        if (armTimeout) {
          clearTimeout(armTimeout);
          armTimeout = null;
        }
        setTimeout(() => runPipeline(currentMode as "direct" | "send"), 1000);
      }
    }
  }

  // ---- 事件绑定 ----
  // 选项卡点击切换（含上传模式 Tab，仅本地版存在）
  allTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const mode = tab.dataset.mode as Mode;
      if (mode && mode !== currentMode) {
        applyMode(mode);
      }
    });
  });

  // 监听"获取视频"按钮点击，在 direct/send 模式下武装流水线
  const generateUrlBtn = $("generateUrlBtn");
  const getFavoriteBtn = $("getFavoriteBtn");
  [generateUrlBtn, getFavoriteBtn].forEach((btn) => {
    if (!btn) return;
    btn.addEventListener("click", () => {
      if (currentMode === "direct" || currentMode === "send") {
        armPipeline();
        console.log(`[ModeTabs] 获取视频被点击，${currentMode}模式流水线已武装`);
      }
    });
  });

  // 监听表格变化，当有新视频入表且流水线已武装时启动
  const tbody = $("videoTableBody");
  if (tbody) {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let lastRowCount = 0;
    const observer = new MutationObserver(() => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        const currentRowCount = tbody.querySelectorAll("tr").length;
        if (
          currentRowCount > 0 &&
          currentRowCount > lastRowCount &&
          pipelineArmed &&
          !pipelineRunning
        ) {
          pipelineArmed = false;
          if (armTimeout) {
            clearTimeout(armTimeout);
            armTimeout = null;
          }
          // 延迟一下确保表格渲染完成
          setTimeout(() => {
            runPipeline(currentMode as "direct" | "send");
          }, 800);
        }
        lastRowCount = currentRowCount;
      }, 600);
    });
    observer.observe(tbody, { childList: true });
  }

  // ---- 初始化 ----
  // 插件打开时，若记忆的模式是 direct/send，自动启动完整流水线
  // （获取地址 → 获取视频 → 获取字幕 → 转写 → 发送）
  // 这正是用户原始需求："选择直接模式后，下次点击插件时自动执行"
  loadMode().then((mode) => {
    applyMode(mode, { autoStart: false });
    console.log(`[ModeTabs] 初始化完成，当前模式: ${mode}`);
    if (mode === "direct" || mode === "send") {
      const label = mode === "send" ? "发送模式" : "直接模式";
      console.log(`[ModeTabs] 检测到${label}，1 秒后自动启动流水线`);
      notify(`${label}：即将自动执行完整流程...`, "info");
      setTimeout(() => {
        if (!pipelineRunning) {
          runPipeline(mode);
        }
      }, 1000);
    }
  });
})();

// ============================================================================
// 本地上传转写模式 (initUploadMode)
//
// 仅本地版可用：从本地选择视频/音频文件，复用 script.legacy.js 暴露的
//   window.SmartExtractDecodeAudio   (= decodeAudioInFrontend)
//   window.SmartExtractTranscribeAudio (= transcribeAudioInFrontend)
// 走与"转写无字幕"完全一致的「解码 + 分块 + 多语言 Whisper」链路，把本地文件
// 转写为字幕。文件全程在本地处理，不上传任何服务器。
//
// 队列串行处理：逐个文件解码→转写；单个失败不影响其余项。转写进度复用
// #progressContainer 弹窗（阶段清单由 initTranscribeStages 的 observer 自动点亮）。
// 结果支持：展开查看、复制、导出 SRT/TXT、发送到 SmartDraw、全部导出/发送。
// ============================================================================
(function initUploadMode() {
  // 商店版不含转写链路，直接跳过（Tab 本身也已 display:none）。
  if (!__LOCAL_MODE__) return;

  const $ = (id: string): HTMLElement | null => document.getElementById(id);

  const panel = $("uploadModePanel");
  const dropZone = $("uploadDropZone");
  const fileInput = $("uploadFileInput") as HTMLInputElement | null;
  const startBtn = $("uploadStartBtn") as HTMLButtonElement | null;
  const clearBtn = $("uploadClearBtn") as HTMLButtonElement | null;
  const sendAllBtn = $("uploadSendAllBtn") as HTMLButtonElement | null;
  const queueList = $("uploadQueueList");
  const emptyHint = $("uploadEmptyHint");
  if (!panel || !dropZone || !fileInput || !startBtn || !clearBtn || !queueList) {
    console.warn("[UploadMode] 找不到上传面板元素，模块未初始化");
    return;
  }

  // 转写链路（由 script.legacy.js 挂到 window）。类型宽松处理。
  type TranscribeProgressCb = (progress: number, message?: string) => void;
  interface TranscribeResult {
    text: string;
    chunks: Array<{ text: string; timestamp: [number, number] }>;
    srtContent: string;
    language: string;
    languageName: string;
  }
  const w = window as unknown as {
    SmartExtractDecodeAudio?: (bytes: Uint8Array | number[] | ArrayBuffer) => Promise<AudioBuffer>;
    SmartExtractTranscribeAudio?: (
      buffer: AudioBuffer,
      cb?: TranscribeProgressCb
    ) => Promise<TranscribeResult>;
  };

  // ---- 队列数据结构 ----
  type ItemStatus = "pending" | "running" | "done" | "error";
  interface QueueItem {
    id: string;
    file: File;
    status: ItemStatus;
    progress: number; // 0..100
    error?: string;
    result?: TranscribeResult;
    // DOM 引用
    el: HTMLElement;
    statusEl: HTMLElement;
    progressBar: HTMLElement;
    resultTextEl: HTMLElement;
    actionsEl: HTMLElement;
  }
  const items: QueueItem[] = [];
  let running = false;
  let uid = 0;

  // ---- 通知 (复用旧版 toast 元素) ----
  function notify(message: string, type: "info" | "success" | "error" = "info") {
    const isErr = type === "error";
    const toast = $(isErr ? "errorToast" : "successToast");
    if (!toast) return;
    const msgEl = toast.querySelector(
      isErr ? ".error-toast-message" : ".success-toast-message"
    );
    if (msgEl) msgEl.textContent = message;
    toast.classList.add("show");
    const closeBtn = toast.querySelector(
      isErr ? ".error-toast-close" : ".success-toast-close"
    );
    const hide = () => {
      toast.classList.remove("show");
      closeBtn?.removeEventListener("click", hide);
    };
    closeBtn?.addEventListener("click", hide);
    setTimeout(hide, 3000);
  }

  // ---- 进度弹窗（直接操作 #progressContainer，不侵入 legacy 的闭包私有函数）----
  // 与 legacy 的 P() 等价：更新百分比文本、进度环、副文案（含 data-stage-msg，
  // 供 initTranscribeStages 的 observer 点亮阶段清单）。
  const progressContainer = $("progressContainer");
  const progressText = $("progressText");
  const progressSubText = $("progressSubText");
  const progressCircle = $("progressCircleValue");
  function showProgressPopup(show: boolean) {
    if (!progressContainer) return;
    progressContainer.classList.toggle("show", show);
  }
  function setPopupProgress(progress: number, message: string) {
    const p = Math.max(0, Math.min(100, Math.floor(progress)));
    if (progressText) progressText.textContent = `${p}%`;
    if (progressSubText) {
      progressSubText.textContent = message;
      progressSubText.setAttribute("data-stage-msg", message);
    }
    if (progressCircle) {
      const r = Number(progressCircle.getAttribute("r") || 50);
      const c = 2 * Math.PI * r;
      (progressCircle as unknown as SVGElement).style.strokeDashoffset = String(
        c - (p / 100) * c
      );
      const stroke =
        p >= 100
          ? "var(--green)"
          : message.includes("失败") || message.includes("错误")
            ? "var(--amber)"
            : "var(--accent)";
      (progressCircle as unknown as SVGElement).style.stroke = stroke;
      if (progressText) {
        progressText.style.color =
          p >= 100 ? "var(--green)" : message.includes("失败") ? "var(--amber)" : "var(--text)";
      }
    }
  }

  // ---- 工具 ----
  function fmtSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }

  // 去掉扩展名，作为字幕文件名 / SmartDraw 标题
  function baseName(name: string): string {
    return name.replace(/\.[^.\\/]+$/, "");
  }

  // SRT → 纯文本：剔除序号行与时间轴行，仅保留字幕文本，用于发送到 SmartDraw。
  function srtToPlainText(srt: string): string {
    if (!srt) return "";
    const out: string[] = [];
    for (const raw of srt.split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      if (/^\d+$/.test(line)) continue; // 序号
      if (line.includes(" --> ") || line.includes(" --\x3e ")) continue; // 时间轴
      out.push(line);
    }
    return out.join("\n");
  }

  // 触发浏览器下载（与 legacy ct() 同思路：Blob + a.download，SW 环境不可用故用 <a>）。
  function download(filename: string, content: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function anyDone(): boolean {
    return items.some((it) => it.status === "done" && it.result);
  }

  function refreshEmptyHint() {
    if (emptyHint) emptyHint.style.display = items.length === 0 ? "block" : "none";
    startBtn!.disabled = running || items.every((it) => it.status !== "pending");
    if (sendAllBtn) sendAllBtn.style.display = anyDone() ? "" : "none";
  }

  // ---- 单个队列行渲染 ----
  function createItem(file: File): QueueItem {
    const el = document.createElement("div");
    el.className = "upload-item";

    const head = document.createElement("div");
    head.className = "upload-item-head";

    const nameEl = document.createElement("span");
    nameEl.className = "upload-item-name";
    nameEl.textContent = file.name;
    nameEl.title = file.name;

    const metaEl = document.createElement("span");
    metaEl.className = "upload-item-meta";
    metaEl.textContent = fmtSize(file.size);

    const statusEl = document.createElement("span");
    statusEl.className = "upload-item-status pending";
    statusEl.textContent = "待转写";

    const removeBtn = document.createElement("button");
    removeBtn.className = "upload-item-remove";
    removeBtn.type = "button";
    removeBtn.title = "移除";
    removeBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>';

    head.appendChild(nameEl);
    head.appendChild(metaEl);
    head.appendChild(statusEl);
    head.appendChild(removeBtn);

    const progressWrap = document.createElement("div");
    progressWrap.className = "upload-item-progress";
    const progressBar = document.createElement("div");
    progressBar.className = "upload-item-progress-bar";
    progressWrap.appendChild(progressBar);

    const resultTextEl = document.createElement("div");
    resultTextEl.className = "upload-result-text";

    const actionsEl = document.createElement("div");
    actionsEl.className = "upload-result-actions";

    el.appendChild(head);
    el.appendChild(progressWrap);
    el.appendChild(resultTextEl);
    el.appendChild(actionsEl);

    const item: QueueItem = {
      id: `up-${++uid}`,
      file,
      status: "pending",
      progress: 0,
      el,
      statusEl,
      progressBar,
      resultTextEl,
      actionsEl,
    };

    removeBtn.addEventListener("click", () => {
      if (item.status === "running") return; // 转写中不可移除
      const idx = items.indexOf(item);
      if (idx >= 0) items.splice(idx, 1);
      el.remove();
      refreshEmptyHint();
    });

    return item;
  }

  function setItemStatus(item: QueueItem, status: ItemStatus, label?: string) {
    item.status = status;
    item.statusEl.className = `upload-item-status ${status}`;
    item.statusEl.textContent =
      label ||
      { pending: "待转写", running: "转写中", done: "已完成", error: "失败" }[status];
  }

  function setItemProgress(item: QueueItem, progress: number) {
    item.progress = Math.max(0, Math.min(100, progress));
    item.progressBar.style.width = `${item.progress}%`;
  }

  // 转写完成后渲染结果（语言徽标、展开/收起、复制、导出、发送）。
  function renderResult(item: QueueItem, result: TranscribeResult) {
    // 语言徽标加到状态旁
    const langBadge = document.createElement("span");
    langBadge.className = "upload-result-lang";
    langBadge.textContent = result.languageName || "未知";
    item.statusEl.after(langBadge);

    // 字幕预览
    item.resultTextEl.textContent = result.srtContent || result.text || "(空)";

    // 操作按钮
    const mkBtn = (label: string, svgPath: string, onClick: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "upload-mini-btn";
      b.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="${svgPath}"/></svg><span>${label}</span>`;
      b.addEventListener("click", onClick);
      return b;
    };

    const toggleBtn = mkBtn(
      "查看字幕",
      "M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
      () => {
        const shown = item.resultTextEl.classList.toggle("show");
        toggleBtn.querySelector("span")!.textContent = shown ? "收起字幕" : "查看字幕";
      }
    );

    const copyBtn = mkBtn(
      "复制",
      "M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z",
      async () => {
        try {
          await navigator.clipboard.writeText(result.srtContent || result.text || "");
          notify("字幕已复制到剪贴板", "success");
        } catch {
          notify("复制失败", "error");
        }
      }
    );

    const srtBtn = mkBtn(
      "导出 SRT",
      "M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z",
      () => {
        download(
          `${baseName(item.file.name)}.srt`,
          result.srtContent || "",
          "application/x-subrip;charset=utf-8"
        );
      }
    );

    const txtBtn = mkBtn(
      "导出 TXT",
      "M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z",
      () => {
        download(
          `${baseName(item.file.name)}.txt`,
          srtToPlainText(result.srtContent) || result.text || "",
          "text/plain;charset=utf-8"
        );
      }
    );

    item.actionsEl.appendChild(toggleBtn);
    item.actionsEl.appendChild(copyBtn);
    item.actionsEl.appendChild(srtBtn);
    item.actionsEl.appendChild(txtBtn);

    const sendBtn = mkBtn(
      "发送到 SmartDraw",
      "M2.01 21L23 12 2.01 3 2 10l15 2-15 2z",
      () => sendOne(item)
    );
    item.actionsEl.appendChild(sendBtn);
  }

  // 发送单个转写结果到 SmartDraw（复用 background 的 sendSubtitlesToSmartDraw）。
  async function sendOne(item: QueueItem) {
    if (!item.result) return;
    const text = srtToPlainText(item.result.srtContent) || item.result.text || "";
    if (!text.trim()) {
      notify("该文件没有可发送的字幕内容", "error");
      return;
    }
    try {
      const resp = await chrome.runtime.sendMessage({
        action: "sendSubtitlesToSmartDraw",
        transcriptText: text,
        sourceTitle: baseName(item.file.name),
        sourceUrl: "",
      });
      resp && resp.success
        ? notify("已发送字幕到 SmartDraw", "success")
        : notify(resp && resp.message ? resp.message : "发送失败", "error");
    } catch (e) {
      notify("发送失败: " + ((e as Error)?.message || "未知错误"), "error");
    }
  }

  // 全部发送：合并所有已完成结果，按文件名分隔（与 legacy 批量发送格式一致）。
  async function sendAll() {
    const done = items.filter((it) => it.status === "done" && it.result);
    if (done.length === 0) {
      notify("没有可发送的字幕", "error");
      return;
    }
    if (done.length === 1) {
      await sendOne(done[0]);
      return;
    }
    const parts: string[] = [];
    for (const it of done) {
      const text = srtToPlainText(it.result!.srtContent) || it.result!.text || "";
      if (text.trim()) parts.push(`【${baseName(it.file.name)}】\n${text}`);
    }
    if (parts.length === 0) {
      notify("没有可发送的字幕内容", "error");
      return;
    }
    try {
      const resp = await chrome.runtime.sendMessage({
        action: "sendSubtitlesToSmartDraw",
        transcriptText: parts.join("\n\n"),
        sourceTitle: `本地上传字幕（${parts.length} 个文件）`,
        sourceUrl: "",
      });
      resp && resp.success
        ? notify(`已发送 ${parts.length} 个文件的字幕到 SmartDraw`, "success")
        : notify(resp && resp.message ? resp.message : "发送失败", "error");
    } catch (e) {
      notify("发送失败: " + ((e as Error)?.message || "未知错误"), "error");
    }
  }

  // ---- 入队 ----
  function addFiles(files: FileList | File[]) {
    const arr = Array.from(files).filter((f) => {
      const okType = /^(video|audio)\//.test(f.type);
      // 部分容器（mkv/flv 等）浏览器可能给不出 MIME，按扩展名兜底放行。
      const okExt = /\.(mp4|mkv|webm|mov|avi|flv|ts|m4v|mp3|m4a|wav|flac|aac|ogg|opus|wma)$/i.test(
        f.name
      );
      return okType || okExt;
    });
    if (arr.length === 0) {
      notify("请选择视频或音频文件", "error");
      return;
    }
    for (const file of arr) {
      const item = createItem(file);
      items.push(item);
      queueList!.appendChild(item.el);
    }
    refreshEmptyHint();
  }

  // ---- 串行转写队列 ----
  async function processQueue() {
    if (running) return;
    const pending = items.filter((it) => it.status === "pending");
    if (pending.length === 0) {
      notify("没有待转写的文件", "info");
      return;
    }
    if (!w.SmartExtractDecodeAudio || !w.SmartExtractTranscribeAudio) {
      notify("转写模块未就绪，请重新打开插件后重试", "error");
      return;
    }

    running = true;
    refreshEmptyHint();
    showProgressPopup(true);
    setPopupProgress(0, "准备转写本地文件...");

    let ok = 0;
    let fail = 0;
    try {
      for (let i = 0; i < pending.length; i++) {
        const item = pending[i];
        const label = `第 ${i + 1}/${pending.length} 个：${item.file.name}`;
        setItemStatus(item, "running");
        setItemProgress(item, 0);
        try {
          // 1) 读取文件字节
          setPopupProgress(2, `读取文件... (${label})`);
          const buf = await item.file.arrayBuffer();

          // 2) 解码音频（视频文件由 AudioContext 解出音轨）
          setItemProgress(item, 8);
          setPopupProgress(8, `解码音频... (${label})`);
          const audioBuffer = await w.SmartExtractDecodeAudio!(new Uint8Array(buf));
          if (!audioBuffer) throw new Error("音频解码失败（文件可能不含音轨或格式不支持）");

          // 3) 转写：内层进度 0..100 映射到该文件 10..100 区间
          const result = await w.SmartExtractTranscribeAudio!(audioBuffer, (p, msg) => {
            const mapped = 10 + Math.max(0, Math.min(100, Number(p) || 0)) * 0.9;
            setItemProgress(item, mapped);
            setPopupProgress(mapped, msg ? `${msg} (${label})` : `转写中... (${label})`);
          });

          setItemProgress(item, 100);
          setItemStatus(item, "done");
          item.result = result;
          renderResult(item, result);
          ok++;
        } catch (e) {
          console.error("[UploadMode] 转写失败:", item.file.name, e);
          item.error = (e as Error)?.message || "未知错误";
          setItemStatus(item, "error", `失败`);
          item.statusEl.title = item.error;
          fail++;
        }
      }
      setPopupProgress(100, `本地转写完成：成功 ${ok} 个，失败 ${fail} 个`);
    } catch (e) {
      console.error("[UploadMode] 队列异常:", e);
      notify("转写队列异常: " + ((e as Error)?.message || "未知错误"), "error");
    } finally {
      running = false;
      refreshEmptyHint();
      // 让用户看清 100% 后关闭弹窗
      setTimeout(() => showProgressPopup(false), 1500);
      if (fail === 0 && ok > 0) notify(`转写完成：成功 ${ok} 个文件`, "success");
      else if (ok > 0 || fail > 0) notify(`转写完成：成功 ${ok} 个，失败 ${fail} 个`, ok > 0 ? "info" : "error");
    }
  }

  // ---- 事件绑定 ----
  dropZone.addEventListener("click", () => fileInput.click());
  dropZone.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener("change", () => {
    if (fileInput.files && fileInput.files.length) addFiles(fileInput.files);
    fileInput.value = ""; // 允许再次选择同名文件
  });

  // 拖拽
  ["dragenter", "dragover"].forEach((ev) =>
    dropZone.addEventListener(ev, (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      dropZone.classList.add("dragover");
    })
  );
  ["dragleave", "drop"].forEach((ev) =>
    dropZone.addEventListener(ev, (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      dropZone.classList.remove("dragover");
    })
  );
  dropZone.addEventListener("drop", (e: DragEvent) => {
    const files = e.dataTransfer?.files;
    if (files && files.length) addFiles(files);
  });

  startBtn.addEventListener("click", () => {
    if (!running) processQueue();
  });

  clearBtn.addEventListener("click", () => {
    if (running) {
      notify("转写进行中，无法清空", "error");
      return;
    }
    items.length = 0;
    queueList!.innerHTML = "";
    refreshEmptyHint();
  });

  sendAllBtn?.addEventListener("click", () => sendAll());

  // 初始状态
  refreshEmptyHint();
  console.log("[UploadMode] 本地上传转写模式已初始化");
})();

// ============================================================================
// 转写质量设置 (initTranscribeQualitySettings)
//
// 两个开关，持久化到 chrome.storage.local，并同步到
//   window.__SmartExtractTranscribeQuality
// 供 script.legacy.js 的 buildWhisperGenerateOptions() 在每次转写时同步读取。
// B站抓取流程（转写无字幕）与上传模式共用同一套设置。
//
//   antiRepeat    抗重复优化：no_repeat_ngram_size + repetition_penalty，
//                 抑制口音/含糊发音下的"复读"幻觉，几乎不影响速度。默认开。
//   accuracyFirst 准确率优先：beam search（num_beams=5），口音识别更准，
//                 但转写慢 2-4 倍。默认关。
//
// 设置项 UI 仅本地版显示（含 whisper 转写）；商店版无转写链路，隐藏该区块。
// ============================================================================
(function initTranscribeQualitySettings() {
  // 商店版不含转写链路：整块编译期剔除（DCE）。区块 HTML 默认 display:none，保持隐藏。
  if (!__LOCAL_MODE__) return;

  const STORAGE_KEY = "smartextract_transcribe_quality";
  const DEFAULTS = { antiRepeat: true, accuracyFirst: false };

  const $ = (id: string): HTMLElement | null => document.getElementById(id);

  // 立即用默认值初始化全局，确保 buildWhisperGenerateOptions 在 storage 异步
  // 回读完成前也能拿到合理默认（antiRepeat 开、accuracyFirst 关）。
  const w = window as unknown as {
    __SmartExtractTranscribeQuality?: { antiRepeat: boolean; accuracyFirst: boolean };
  };
  w.__SmartExtractTranscribeQuality = { ...DEFAULTS };

  // ---- 运行时门禁：即便是本地构建，也要确认转写入口可见（与 isLocalMode 一致）----
  function localTranscribeAvailable(): boolean {
    const btn = $("transcribeAudioBtn");
    if (!btn) return false;
    const style = window.getComputedStyle(btn);
    return style.display !== "none" && btn.getAttribute("aria-hidden") !== "true";
  }

  const section = $("transcribeQualitySettings");
  const antiRepeatToggle = $("antiRepeatToggle") as HTMLInputElement | null;
  const accuracyFirstToggle = $("accuracyFirstToggle") as HTMLInputElement | null;

  if (!localTranscribeAvailable()) {
    // 转写入口不可见：隐藏区块并 return（全局已是默认值，转写链路本身不会触达）。
    if (section) section.style.display = "none";
    return;
  }
  if (!section || !antiRepeatToggle || !accuracyFirstToggle) {
    console.warn("[TranscribeQuality] 找不到设置元素，模块未初始化");
    return;
  }
  section.style.display = "block";

  function persist() {
    const quality = {
      antiRepeat: !!antiRepeatToggle!.checked,
      accuracyFirst: !!accuracyFirstToggle!.checked,
    };
    w.__SmartExtractTranscribeQuality = quality;
    try {
      chrome.storage.local.set({ [STORAGE_KEY]: quality });
    } catch {
      /* ignore */
    }
  }

  // 读取持久化设置并回填 UI + 全局。
  try {
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      const saved = res?.[STORAGE_KEY];
      const quality = {
        antiRepeat: typeof saved?.antiRepeat === "boolean" ? saved.antiRepeat : DEFAULTS.antiRepeat,
        accuracyFirst:
          typeof saved?.accuracyFirst === "boolean" ? saved.accuracyFirst : DEFAULTS.accuracyFirst,
      };
      antiRepeatToggle.checked = quality.antiRepeat;
      accuracyFirstToggle.checked = quality.accuracyFirst;
      w.__SmartExtractTranscribeQuality = quality;
    });
  } catch {
    antiRepeatToggle.checked = DEFAULTS.antiRepeat;
    accuracyFirstToggle.checked = DEFAULTS.accuracyFirst;
  }

  antiRepeatToggle.addEventListener("change", persist);
  accuracyFirstToggle.addEventListener("change", persist);

  console.log("[TranscribeQuality] 转写质量设置已初始化");
})();