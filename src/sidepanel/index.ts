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