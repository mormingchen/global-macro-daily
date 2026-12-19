/**
 * 全球宏观 · 每日十大焦点看板 — 主交互引擎
 * 功能：聚焦深读/全景十条视图、历史日期归档切换、浅色/深色主题、
 *       自动宏术语虚线标注 + 防遮挡弹窗、术语速查词典、Markdown 笔记导出、一键联网更新
 */
(function () {
  const STORAGE_THEME = "gmd_theme";
  const STORAGE_LIVE = "gmd_live_editions_v1";
  const STORAGE_GEMINI = "gmd_gemini_key";

  const state = {
    editionsManifest: [],
    liveEditions: {},       // dateKey -> edition JSON
    editionCache: {},       // dateKey -> edition JSON
    currentDate: "2026-12-14",
    currentEdition: null,
    selectedRank: 1,
    viewMode: "focus",      // "focus" | "panorama"
    panoramaFilter: "all",
    glossaryCategory: "all",
    glossaryQuery: "",
    activePopoverTerm: null,
    activeTriggerEl: null,
    hideTimer: null
  };

  // DOM References
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const els = {
    dateSelect: $("#date-select"),
    viewFocusBtn: $("#view-focus-btn"),
    viewPanoramaBtn: $("#view-panorama-btn"),
    focusView: $("#focus-view"),
    panoramaView: $("#panorama-view"),
    railList: $("#rail-list"),
    railCount: $("#rail-count"),
    storyDetail: $("#story-detail"),
    panoramaGrid: $("#panorama-grid"),
    panoramaCounter: $("#panorama-counter"),
    categoryFilters: $("#category-filters"),
    editionDateBadge: $("#edition-date-badge"),
    editionModeBadge: $("#edition-mode-badge"),
    marketPulseList: $("#market-pulse-list"),
    editorLeadLabel: $("#editor-lead-label"),
    editorLeadText: $("#editor-lead-text"),
    themeToggle: $("#theme-toggle"),
    themeIcon: $("#theme-icon"),
    glossaryBtn: $("#glossary-btn"),
    glossaryDrawer: $("#glossary-drawer"),
    glossaryClose: $("#glossary-close"),
    glossarySearch: $("#glossary-search"),
    glossaryCatPills: $("#glossary-cat-pills"),
    glossaryList: $("#glossary-list"),
    exportMdBtn: $("#export-md-btn"),
    exportModal: $("#export-modal"),
    exportAllDownload: $("#export-all-download"),
    exportCurrentCopy: $("#export-current-copy"),
    exportAllCopy: $("#export-all-copy"),
    dailyUpdateBtn: $("#daily-update-btn"),
    updateIcon: $("#update-icon"),
    updateLabel: $("#update-label"),
    updateSettingsBtn: $("#update-settings-btn"),
    settingsModal: $("#settings-modal"),
    browserGeminiKey: $("#browser-gemini-key"),
    saveGeminiKey: $("#save-gemini-key"),
    clearGeminiKey: $("#clear-gemini-key"),
    backdrop: $("#backdrop"),
    popover: $("#term-popover"),
    popoverTitle: $("#popover-title"),
    popoverEn: $("#popover-en"),
    popoverDef: $("#popover-def"),
    popoverMacro: $("#popover-macro"),
    popoverCat: $("#popover-cat"),
    popoverClose: $("#popover-close"),
    popoverOpenGlossary: $("#popover-open-glossary"),
    toastContainer: $("#toast-container")
  };

  // =========================================================================
  // Utilities & Term Auto-Highlighter
  // =========================================================================

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // Build lookup map & single-pass regex for glossary terms
  const glossaryList = Array.isArray(window.MACRO_GLOSSARY) ? window.MACRO_GLOSSARY : [];
  const aliasToEntry = new Map();
  const aliasTokens = [];

  for (const entry of glossaryList) {
    for (const alias of entry.aliases || [entry.term]) {
      const key = alias.toLowerCase();
      if (!aliasToEntry.has(key)) {
        aliasToEntry.set(key, entry);
        aliasTokens.push(alias);
      }
    }
  }
  // Sort longest first so compound phrases win over short substrings
  aliasTokens.sort((a, b) => b.length - a.length);

  const termRegexPattern = aliasTokens
    .map((tok) => {
      const esc = escapeRegExp(tok);
      // Apply word boundaries to pure ASCII tokens so we don't match mid-word
      if (/^[A-Za-z0-9/.\- ]+$/.test(tok)) {
        return `(?<![A-Za-z0-9])${esc}(?![A-Za-z0-9])`;
      }
      return esc;
    })
    .join("|");

  const termMatcher = termRegexPattern ? new RegExp(`(${termRegexPattern})`, "gi") : null;

  function renderRichText(text) {
    const safe = escapeHtml(text);
    if (!termMatcher) return safe;
    return safe.replace(termMatcher, (match) => {
      const entry = aliasToEntry.get(match.toLowerCase());
      if (!entry) return match;
      return `<button type="button" class="macro-term" data-term="${escapeHtml(entry.term)}" aria-label="宏观术语：${escapeHtml(entry.term)}">${match}</button>`;
    });
  }

  function showToast(message, type = "neutral", duration = 3800) {
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    els.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateY(8px)";
      toast.style.transition = "all 0.2s ease";
      setTimeout(() => toast.remove(), 220);
    }, duration);
  }

  // =========================================================================
  // Theme Toggle (Light / Dark)
  // =========================================================================

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(STORAGE_THEME, theme);
    els.themeIcon.textContent = theme === "dark" ? "☀" : "☾";
    els.themeToggle.title = theme === "dark" ? "切换至浅色报刊主题" : "切换至深色终端主题";
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_THEME);
    if (saved === "light" || saved === "dark") {
      applyTheme(saved);
    } else {
      const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
      applyTheme(prefersDark ? "dark" : "light");
    }
  }

  // =========================================================================
  // Anti-Occlusion Term Popover (防遮挡悬停/轻点小窗)
  // =========================================================================

  function positionPopover(triggerEl) {
    const pop = els.popover;
    const margin = 12;
    const gap = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Temporarily measure popover box
    pop.style.left = "-9999px";
    pop.style.top = "-9999px";
    pop.classList.add("visible");

    const popRect = pop.getBoundingClientRect();
    const tRect = triggerEl.getBoundingClientRect();

    const spaceBelow = vh - tRect.bottom - margin;
    const spaceAbove = tRect.top - margin;

    let top;
    if (spaceBelow >= popRect.height + gap || spaceBelow >= spaceAbove) {
      top = tRect.bottom + gap;
    } else {
      top = tRect.top - popRect.height - gap;
    }
    // Hard clamp inside viewport vertically
    top = Math.max(margin, Math.min(top, vh - popRect.height - margin));

    // Center horizontally on trigger then hard clamp inside viewport
    let left = tRect.left + tRect.width / 2 - popRect.width / 2;
    left = Math.max(margin, Math.min(left, vw - popRect.width - margin));

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function openTermPopover(triggerEl) {
    clearTimeout(state.hideTimer);
    const termKey = triggerEl.getAttribute("data-term");
    const entry = glossaryList.find((g) => g.term === termKey);
    if (!entry) return;

    if (state.activeTriggerEl && state.activeTriggerEl !== triggerEl) {
      state.activeTriggerEl.classList.remove("is-open");
    }

    state.activePopoverTerm = entry;
    state.activeTriggerEl = triggerEl;
    triggerEl.classList.add("is-open");

    els.popoverTitle.textContent = entry.term;
    els.popoverEn.textContent = entry.en;
    els.popoverDef.innerHTML = `<strong>核心含义：</strong>${escapeHtml(entry.definition)}`;
    els.popoverMacro.innerHTML = `<strong>宏观实战意义：</strong>${escapeHtml(entry.macroMeaning)}`;
    els.popoverCat.textContent = entry.category;
    els.popover.setAttribute("aria-hidden", "false");

    positionPopover(triggerEl);
  }

  function closeTermPopover(immediate = false) {
    clearTimeout(state.hideTimer);
    const doClose = () => {
      els.popover.classList.remove("visible");
      els.popover.setAttribute("aria-hidden", "true");
      if (state.activeTriggerEl) {
        state.activeTriggerEl.classList.remove("is-open");
      }
      state.activeTriggerEl = null;
      state.activePopoverTerm = null;
    };
    if (immediate) {
      doClose();
    } else {
      state.hideTimer = setTimeout(doClose, 180);
    }
  }

  // Delegated hover & click/tap events for .macro-term
  document.addEventListener("mouseover", (e) => {
    const termBtn = e.target.closest(".macro-term");
    if (termBtn) {
      openTermPopover(termBtn);
    }
  });

  document.addEventListener("mouseout", (e) => {
    const termBtn = e.target.closest(".macro-term");
    if (termBtn) {
      closeTermPopover(false);
    }
  });

  els.popover.addEventListener("mouseenter", () => clearTimeout(state.hideTimer));
  els.popover.addEventListener("mouseleave", () => closeTermPopover(false));

  document.addEventListener("click", (e) => {
    const termBtn = e.target.closest(".macro-term");
    if (termBtn) {
      e.stopPropagation();
      if (state.activeTriggerEl === termBtn && els.popover.classList.contains("visible")) {
        closeTermPopover(true);
      } else {
        openTermPopover(termBtn);
      }
      return;
    }
    if (!e.target.closest("#term-popover")) {
      closeTermPopover(true);
    }
  });

  els.popoverClose.addEventListener("click", () => closeTermPopover(true));
  els.popoverOpenGlossary.addEventListener("click", () => {
    const targetTerm = state.activePopoverTerm ? state.activePopoverTerm.term : "";
    closeTermPopover(true);
    openGlossaryDrawer(targetTerm);
  });

  window.addEventListener("scroll", () => {
    if (state.activeTriggerEl && els.popover.classList.contains("visible")) {
      positionPopover(state.activeTriggerEl);
    }
  }, { passive: true });

  window.addEventListener("resize", () => {
    if (state.activeTriggerEl && els.popover.classList.contains("visible")) {
      positionPopover(state.activeTriggerEl);
    }
  });

  // =========================================================================
  // Archive Loading & Date Switcher
  // =========================================================================

  function loadStoredLiveEditions() {
    try {
      const raw = localStorage.getItem(STORAGE_LIVE);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const cleaned = {};
          let migrated = false;
          for (const [k, v] of Object.entries(parsed)) {
            // 清除旧版本遗留的 YYYY-MM-DD-live 重复标签键，统一归并到标准日期 YYYY-MM-DD
            if (k.endsWith("-live")) {
              migrated = true;
              continue;
            }
            if (
              (/^\d{4}-\d{2}-\d{2}(?:~(?:\d{2}-\d{2}|\d{2}))?$/.test(k)) &&
              v &&
              Array.isArray(v.events)
            ) {
              cleaned[k] = v;
            }
          }
          state.liveEditions = cleaned;
          if (migrated) {
            localStorage.setItem(STORAGE_LIVE, JSON.stringify(cleaned));
          }
        }
      }
    } catch (_) {}
  }

  function saveLiveEdition(edition) {
    const canonicalDate = String(edition.date || "").replace(/-live$/, "");
    edition.date = canonicalDate;
    const isWeekend = Boolean(edition.isWeekend || canonicalDate.includes("~"));
    state.liveEditions[canonicalDate] = edition;
    state.editionCache[canonicalDate] = edition;

    // 同步原地更新 manifest 中对应当日/本周末的条目（绝不产生重复 tab）
    const timeTag = edition.updatedTimeStr ? `刚刚更新 ${edition.updatedTimeStr}` : "实时已更新";
    const modeLabel =
      edition.mode === "curated"
        ? `深度精编 · 已同步 ${edition.updatedTimeStr || ""}`.trim()
        : edition.mode === "live-gemini" || edition.mode === "gemini" || edition.mode === "ai"
        ? `AI 深度版 · ${timeTag}`
        : `实时中文版 · ${timeTag}`;
    const slotTitle = isWeekend ? "周末汇总" : "今日十大焦点";
    const existingIdx = state.editionsManifest.findIndex((m) => m.date === canonicalDate);
    if (existingIdx !== -1) {
      state.editionsManifest[existingIdx] = {
        ...state.editionsManifest[existingIdx],
        label: `${canonicalDate} · ${slotTitle}（${modeLabel}）`,
        mode: edition.mode,
        isWeekend,
        count: edition.events.length
      };
    } else {
      state.editionsManifest.unshift({
        date: canonicalDate,
        label: `${canonicalDate} · ${slotTitle}（${modeLabel}）`,
        mode: edition.mode,
        isWeekend,
        count: edition.events.length,
        file: `data/${canonicalDate}.json`
      });
    }

    // Keep up to 5 latest local live editions (skip persisting curated cloud copies into live cache)
    if (edition.mode && edition.mode.startsWith("live")) {
      const keys = Object.keys(state.liveEditions).sort().reverse().slice(0, 5);
      const trimmed = {};
      keys.forEach((k) => { trimmed[k] = state.liveEditions[k]; });
      state.liveEditions = trimmed;
    } else {
      delete state.liveEditions[canonicalDate];
    }
    try {
      localStorage.setItem(STORAGE_LIVE, JSON.stringify(state.liveEditions));
    } catch (_) {}
  }

  function renderDateOptions() {
    // 按标准日期（工作日 YYYY-MM-DD / 周末合并 YYYY-MM-DD~DD）严格去重
    const byDate = new Map();
    const todayInfo = window.GlobalMacroUpdater?.getBeijingDateInfo?.() || {};
    const todayIso = todayInfo.iso || "";

    for (const item of state.editionsManifest) {
      const dateKey = String(item.date || "").replace(/-live$/, "");
      if (!dateKey) continue;
      byDate.set(dateKey, {
        value: dateKey,
        mode: item.mode,
        isWeekend: Boolean(item.isWeekend || dateKey.includes("~")),
        rawLabel: item.label
      });
    }

    for (const [dateKey, ed] of Object.entries(state.liveEditions)) {
      const cleanKey = dateKey.replace(/-live$/, "");
      const existing = byDate.get(cleanKey);
      const remoteIsDeep = existing && ["curated", "gemini", "ai", "github-models"].includes(existing.mode);
      if (remoteIsDeep && ed.mode === "live-rss") continue;
      const isWeekend = Boolean(ed.isWeekend || cleanKey.includes("~"));
      const timeTag = ed.updatedTimeStr ? `已更新 ${ed.updatedTimeStr}` : "实时更新";
      const modeTag = ed.mode === "live-gemini" ? `AI 深度 · ${timeTag}` : `中文实时 · ${timeTag}`;
      const slotTitle = isWeekend ? "周末汇总" : cleanKey === todayIso ? "今日十大焦点" : "历史归档";
      byDate.set(cleanKey, {
        value: cleanKey,
        mode: ed.mode,
        isWeekend,
        rawLabel: `${cleanKey} · ${slotTitle}（${modeTag}）`
      });
    }

    const sortedDates = Array.from(byDate.keys()).sort().reverse();
    const latestDate = sortedDates[0] || todayIso;

    const options = sortedDates.map((d) => {
      const info = byDate.get(d);
      let label = info.rawLabel || d;
      if (d !== latestDate && d !== todayIso) {
        label = label.replace("今日十大焦点", "历史归档");
      }
      return { value: d, label };
    });

    els.dateSelect.innerHTML = options
      .map((o) => `<option value="${escapeHtml(o.value)}" ${o.value === state.currentDate ? "selected" : ""}>${escapeHtml(o.label)}</option>`)
      .join("");
  }

  async function fetchManifest(bust = false) {
    const url = bust ? `data/index.json?t=${Date.now()}` : "data/index.json";
    const res = await fetch(url, { cache: bust ? "no-store" : "default" });
    if (!res.ok) throw new Error("Failed to load archive index");
    const data = await res.json();
    state.editionsManifest = Array.isArray(data.editions) ? data.editions : [];

    // 自动清理已被云端深度精编版/周末汇总覆盖的旧本地浅层 live-rss 缓存，防止用户继续看到旧低质缓存
    let purged = false;
    for (const item of state.editionsManifest) {
      if (!["curated", "gemini", "ai", "github-models"].includes(item.mode)) continue;
      if (state.liveEditions[item.date]?.mode === "live-rss") {
        delete state.liveEditions[item.date];
        purged = true;
      }
      // 若云端已有周末汇总（如 2026-12-19~20），同步清理拆分的周六/周日浅层缓存
      const wm = String(item.date || "").match(/^(\d{4}-\d{2})-(\d{2})~(?:(\d{2})-)?(\d{2})$/);
      if (wm) {
        const satKey = `${wm[1]}-${wm[2]}`;
        const sunKey = wm[3] ? `${wm[1].slice(0, 4)}-${wm[3]}-${wm[4]}` : `${wm[1]}-${wm[4]}`;
        for (const k of [satKey, sunKey]) {
          if (state.liveEditions[k]?.mode === "live-rss") {
            delete state.liveEditions[k];
            purged = true;
          }
        }
      }
    }
    if (purged) {
      try {
        localStorage.setItem(STORAGE_LIVE, JSON.stringify(state.liveEditions));
      } catch (_) {}
    }
    return data;
  }

  async function loadEdition(dateKey, bust = false) {
    const manifestItem = state.editionsManifest.find((m) => m.date === dateKey);
    const localLive = state.liveEditions[dateKey];
    const remoteIsDeep =
      manifestItem &&
      (manifestItem.mode === "curated" ||
        manifestItem.mode === "gemini" ||
        manifestItem.mode === "ai" ||
        manifestItem.mode === "github-models");
    const localIsShallowRss = localLive && localLive.mode === "live-rss";

    if (localLive && !(remoteIsDeep && localIsShallowRss)) {
      state.currentDate = dateKey;
      state.currentEdition = localLive;
      state.selectedRank = state.currentEdition.events?.[0]?.rank || 1;
      renderAll();
      return;
    }

    if (!bust && state.editionCache[dateKey]) {
      state.currentDate = dateKey;
      state.currentEdition = state.editionCache[dateKey];
      state.selectedRank = state.currentEdition.events?.[0]?.rank || 1;
      renderAll();
      return;
    }

    const filePath = manifestItem ? manifestItem.file : `data/${dateKey}.json`;
    const url = bust ? `${filePath}?t=${Date.now()}` : filePath;

    const res = await fetch(url, { cache: bust ? "no-store" : "default" });
    if (!res.ok) throw new Error(`Cannot load edition ${dateKey}`);
    const edition = await res.json();
    state.editionCache[dateKey] = edition;
    state.currentDate = dateKey;
    state.currentEdition = edition;
    state.selectedRank = edition.events?.[0]?.rank || 1;
    renderAll();
  }

  // =========================================================================
  // Rendering: Pulse Ribbon, Focus Deep-Read, Panorama All-10
  // =========================================================================

  function renderHeaderAndPulse() {
    const ed = state.currentEdition;
    if (!ed) return;

    els.editionDateBadge.textContent = ed.date.replace(/-live$/, "");
    const modeMap = {
      curated: "深度精编版",
      gemini: "AI 中文深度版",
      ai: "AI 中文深度版",
      "github-models": "AI 中文深度版",
      rss: "全球媒体中文实时版",
      "live-gemini": "AI 中文深度 · 实时更新",
      "live-rss": "中文实时更新"
    };
    const isLive = ed.mode && ed.mode.startsWith("live");
    els.editionModeBadge.textContent = modeMap[ed.mode] || "每日焦点版";
    els.editionModeBadge.classList.toggle("live", Boolean(isLive));

    els.editorLeadLabel.textContent = `${ed.editionTitle || "全球宏观 · 每日十大焦点"} · ${ed.displayDate || ed.date}`;
    els.editorLeadText.innerHTML = renderRichText(ed.editorNote || "");

    const pulse = Array.isArray(ed.marketPulse) ? ed.marketPulse : [];
    els.marketPulseList.innerHTML = pulse
      .map(
        (p) => `
        <div class="pulse-item">
          <span class="pulse-label">${escapeHtml(p.label)}</span>
          <span class="pulse-value">${escapeHtml(p.value)}</span>
          ${p.delta ? `<span class="pulse-delta ${escapeHtml(p.tone || "neutral")}">${escapeHtml(p.delta)}</span>` : ""}
        </div>`
      )
      .join("");

    renderDateOptions();
  }

  function renderFocusRail() {
    const events = state.currentEdition?.events || [];
    els.railCount.textContent = `TOP 01–${String(events.length).padStart(2, "0")}`;

    els.railList.innerHTML = events
      .map((ev) => {
        const rankStr = `TOP ${String(ev.rank).padStart(2, "0")}`;
        const active = ev.rank === state.selectedRank;
        return `
          <li class="rail-item">
            <button type="button" class="rail-btn ${active ? "active" : ""}" data-rank="${ev.rank}">
              <span class="rail-rank">${rankStr}</span>
              <div>
                <div class="rail-meta">
                  <span class="cat-tag" data-cat="${escapeHtml(ev.categoryKey)}">${escapeHtml(ev.category)}</span>
                  <span class="rail-score">热度 ${ev.impactScore || 85}</span>
                </div>
                <div class="rail-headline">${escapeHtml(ev.title)}</div>
                ${ev.keyMetric ? `<div class="rail-metric">${escapeHtml(ev.keyMetric)}</div>` : ""}
              </div>
            </button>
          </li>`;
      })
      .join("");
  }

  function renderStoryDetail() {
    const events = state.currentEdition?.events || [];
    const idx = Math.max(0, events.findIndex((e) => e.rank === state.selectedRank));
    const ev = events[idx];
    if (!ev) {
      els.storyDetail.innerHTML = `<div class="story-body"><p class="prose">暂无焦点数据。</p></div>`;
      return;
    }

    const rankStr = `TOP ${String(ev.rank).padStart(2, "0")}`;
    const prevEv = idx > 0 ? events[idx - 1] : null;
    const nextEv = idx < events.length - 1 ? events[idx + 1] : null;
    const fallbackUrl = ev.photo?.fallbackUrl || ev.photo?.url || "";

    els.storyDetail.innerHTML = `
      <div class="story-hero">
        <img
          src="${escapeHtml(ev.photo?.url || "")}"
          alt="${escapeHtml(ev.photo?.caption || ev.title)}"
          referrerpolicy="no-referrer"
          loading="eager"
          onerror="if(this.dataset.fb && this.src!==this.dataset.fb){this.src=this.dataset.fb;}"
          data-fb="${escapeHtml(fallbackUrl)}"
        />
        <div class="story-hero-scrim">
          <div class="hero-top-row">
            <span class="hero-rank-badge">${rankStr} · 全球影响力排行</span>
            ${ev.keyMetric ? `<span class="hero-metric-pill">${escapeHtml(ev.keyMetric)}</span>` : ""}
          </div>
          <div class="hero-caption-bar">
            <span>${escapeHtml(ev.photo?.caption || "")}</span>
            <span class="hero-credit">📷 实拍图源：${escapeHtml(ev.photo?.credit || "Press Photo")}</span>
          </div>
        </div>
      </div>

      <div class="story-body">
        <div class="story-meta-row">
          <span class="cat-tag" data-cat="${escapeHtml(ev.categoryKey)}">${escapeHtml(ev.category)}</span>
          <span class="impact-pill">影响力指数 ${ev.impactScore || 85} / 100</span>
          <span class="impact-pill">·</span>
          <span class="impact-pill">${escapeHtml(state.currentEdition.displayDate || state.currentEdition.date)}</span>
        </div>

        <h2 class="story-title">${renderRichText(ev.title)}</h2>
        <p class="story-subtitle">${renderRichText(ev.subtitle || "")}</p>

        <!-- 01 起因 -->
        <section class="section-block">
          <h3 class="section-heading"><span class="section-num">01</span> 起因与背景</h3>
          <p class="prose">${renderRichText(ev.cause || "")}</p>
        </section>

        <!-- 02 重点内容（含具体事实数据） -->
        <section class="section-block">
          <h3 class="section-heading"><span class="section-num">02</span> 重点内容与核心数据</h3>
          <ul class="facts-list">
            ${(ev.keyFacts || []).map((f) => `<li>${renderRichText(f)}</li>`).join("")}
          </ul>
        </section>

        <!-- 03 当前结果 -->
        <section class="section-block">
          <h3 class="section-heading"><span class="section-num">03</span> 当前结果与进展</h3>
          <p class="prose">${renderRichText(ev.currentOutcome || "")}</p>
        </section>

        <!-- 04 可能产生的影响（双视角） -->
        <section class="section-block">
          <h3 class="section-heading"><span class="section-num">04</span> 可能产生的影响（双视角拆解）</h3>
          <div class="impact-grid">
            <div class="impact-card macro">
              <h4 class="impact-card-title">🌐 全球宏观与地缘视角</h4>
              <p>${renderRichText(ev.impact?.globalMacro || "")}</p>
            </div>
            <div class="impact-card finance">
              <h4 class="impact-card-title">📈 经济金融与市场视角</h4>
              <p>${renderRichText(ev.impact?.economicFinance || "")}</p>
            </div>
          </div>
        </section>

        <!-- 05 说人话版 -->
        <section class="plain-callout" aria-label="说人话版大白话解读">
          <div class="plain-callout-head">
            <span>💬 说人话版（给普通人的大白话解读）</span>
          </div>
          <p>${renderRichText(ev.plainLanguage || "")}</p>
        </section>

        <!-- 权威信源 Sources -->
        <section class="sources-box">
          <h4 class="sources-label">权威媒体信源 · Direct Sources (${(ev.sources || []).length})</h4>
          <div class="sources-list">
            ${(ev.sources || [])
              .map(
                (src) => `
              <a class="source-link" href="${escapeHtml(src.url)}" target="_blank" rel="noopener noreferrer">
                <span class="source-outlet">${escapeHtml(src.name)}</span>
                <span class="source-title">${escapeHtml(src.title)}</span>
                <span class="source-ext" aria-hidden="true">↗</span>
              </a>`
              )
              .join("")}
          </div>
        </section>
      </div>

      <nav class="story-pager" aria-label="焦点翻页">
        <button type="button" class="pager-btn" id="pager-prev" ${prevEv ? `data-rank="${prevEv.rank}"` : "disabled"}>
          ← ${prevEv ? `上一条 · TOP ${String(prevEv.rank).padStart(2, "0")}` : "已是第一条"}
        </button>
        <span class="rail-count">${rankStr} / ${String(events.length).padStart(2, "0")}</span>
        <button type="button" class="pager-btn" id="pager-next" ${nextEv ? `data-rank="${nextEv.rank}"` : "disabled"}>
          ${nextEv ? `下一条 · TOP ${String(nextEv.rank).padStart(2, "0")}` : "已是最后一条"} →
        </button>
      </nav>
    `;
  }

  function renderPanorama() {
    const events = state.currentEdition?.events || [];
    const filtered =
      state.panoramaFilter === "all"
        ? events
        : events.filter((e) => e.categoryKey === state.panoramaFilter);

    els.panoramaCounter.textContent = `当前显示 ${filtered.length} / ${events.length} 条焦点`;

    els.panoramaGrid.innerHTML = filtered
      .map((ev) => {
        const rankStr = `TOP ${String(ev.rank).padStart(2, "0")}`;
        const fallbackUrl = ev.photo?.fallbackUrl || ev.photo?.url || "";
        return `
          <article class="pano-card">
            <div class="pano-thumb" data-open-rank="${ev.rank}">
              <img
                src="${escapeHtml(ev.photo?.url || "")}"
                alt="${escapeHtml(ev.photo?.caption || ev.title)}"
                referrerpolicy="no-referrer"
                loading="lazy"
                onerror="if(this.dataset.fb && this.src!==this.dataset.fb){this.src=this.dataset.fb;}"
                data-fb="${escapeHtml(fallbackUrl)}"
              />
              <div class="pano-thumb-overlay">
                <div class="pano-thumb-top">
                  <span class="hero-rank-badge">${rankStr}</span>
                  ${ev.keyMetric ? `<span class="hero-metric-pill">${escapeHtml(ev.keyMetric)}</span>` : ""}
                </div>
                <span class="pano-credit">📷 ${escapeHtml(ev.photo?.credit || "Press Photo")}</span>
              </div>
            </div>
            <div class="pano-body">
              <div class="story-meta-row" style="margin-bottom:4px;">
                <span class="cat-tag" data-cat="${escapeHtml(ev.categoryKey)}">${escapeHtml(ev.category)}</span>
                <span class="impact-pill">影响力 ${ev.impactScore || 85}</span>
              </div>
              <h3 class="pano-title" data-open-rank="${ev.rank}">${renderRichText(ev.title)}</h3>
              <p class="pano-plain"><strong>说人话：</strong>${renderRichText(ev.plainLanguage || "")}</p>
              <div class="pano-footer">
                <div class="pano-sources">
                  ${(ev.sources || [])
                    .map(
                      (s) =>
                        `<a class="pano-src-chip" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.name)} ↗</a>`
                    )
                    .join("")}
                </div>
                <button type="button" class="read-deep-btn" data-open-rank="${ev.rank}">聚焦深读 →</button>
              </div>
            </div>
          </article>`;
      })
      .join("");
  }

  function renderAll() {
    renderHeaderAndPulse();
    renderFocusRail();
    renderStoryDetail();
    renderPanorama();
    applyViewMode(state.viewMode);
  }

  function applyViewMode(mode) {
    state.viewMode = mode;
    const isFocus = mode === "focus";
    els.focusView.classList.toggle("hidden", !isFocus);
    els.panoramaView.classList.toggle("hidden", isFocus);
    els.viewFocusBtn.classList.toggle("active", isFocus);
    els.viewFocusBtn.setAttribute("aria-selected", String(isFocus));
    els.viewPanoramaBtn.classList.toggle("active", !isFocus);
    els.viewPanoramaBtn.setAttribute("aria-selected", String(!isFocus));
    closeTermPopover(true);
  }

  // =========================================================================
  // Glossary Drawer
  // =========================================================================

  function renderGlossary(highlightTerm = "") {
    const q = state.glossaryQuery.trim().toLowerCase();
    const cat = state.glossaryCategory;

    const list = glossaryList.filter((g) => {
      if (cat !== "all" && g.category !== cat) return false;
      if (!q) return true;
      return (
        g.term.toLowerCase().includes(q) ||
        g.en.toLowerCase().includes(q) ||
        g.definition.toLowerCase().includes(q) ||
        g.macroMeaning.toLowerCase().includes(q) ||
        (g.aliases || []).some((a) => a.toLowerCase().includes(q))
      );
    });

    if (list.length === 0) {
      els.glossaryList.innerHTML = `<p class="modal-desc" style="text-align:center;padding:24px 0;">未找到匹配的宏观术语，请尝试更换关键词。</p>`;
      return;
    }

    els.glossaryList.innerHTML = list
      .map((g) => {
        const isHi = highlightTerm && g.term === highlightTerm;
        return `
          <div class="glossary-card ${isHi ? "highlighted" : ""}" data-glossary-term="${escapeHtml(g.term)}">
            <div class="glossary-card-head">
              <span class="glossary-card-term">${escapeHtml(g.term)}</span>
              <span class="cat-tag">${escapeHtml(g.category)}</span>
            </div>
            <div class="glossary-card-en">${escapeHtml(g.en)}</div>
            <p>${escapeHtml(g.definition)}</p>
            <div class="g-macro"><strong>宏观实战意义：</strong>${escapeHtml(g.macroMeaning)}</div>
          </div>`;
      })
      .join("");

    if (highlightTerm) {
      const targetEl = els.glossaryList.querySelector(`[data-glossary-term="${CSS.escape(highlightTerm)}"]`);
      if (targetEl) targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function closeAllOverlays() {
    els.backdrop.classList.remove("open");
    els.backdrop.setAttribute("aria-hidden", "true");
    els.glossaryDrawer.classList.remove("open");
    els.glossaryDrawer.setAttribute("aria-hidden", "true");
    els.exportModal.classList.remove("open");
    els.exportModal.setAttribute("aria-hidden", "true");
    els.settingsModal.classList.remove("open");
    els.settingsModal.setAttribute("aria-hidden", "true");
  }

  function openGlossaryDrawer(highlightTerm = "") {
    closeAllOverlays();
    if (highlightTerm) {
      state.glossaryCategory = "all";
      state.glossaryQuery = "";
      els.glossarySearch.value = "";
      $$("#glossary-cat-pills .filter-pill").forEach((b) =>
        b.classList.toggle("active", b.dataset.gcat === "all")
      );
    }
    renderGlossary(highlightTerm);
    els.backdrop.classList.add("open");
    els.backdrop.setAttribute("aria-hidden", "false");
    els.glossaryDrawer.classList.add("open");
    els.glossaryDrawer.setAttribute("aria-hidden", "false");
  }

  function openModal(modalEl) {
    closeAllOverlays();
    els.backdrop.classList.add("open");
    els.backdrop.setAttribute("aria-hidden", "false");
    modalEl.classList.add("open");
    modalEl.setAttribute("aria-hidden", "false");
  }

  // =========================================================================
  // Markdown Exporter
  // =========================================================================

  function formatStoryMarkdown(ev) {
    const rankStr = `TOP ${String(ev.rank).padStart(2, "0")}`;
    const factsMd = (ev.keyFacts || []).map((f) => `- ${f}`).join("\n");
    const sourcesMd = (ev.sources || []).map((s) => `- [${s.name}: ${s.title}](${s.url})`).join("\n");

    return `## ${rankStr} | [${ev.category}] ${ev.title}

> **核心指标**：${ev.keyMetric || "-"} ｜ **影响力指数**：${ev.impactScore || 85}/100  
> **实拍图源**：${ev.photo?.caption || ""}（Credit: ${ev.photo?.credit || "Press Photo"}）

### 1. 起因与背景
${ev.cause || ""}

### 2. 重点内容与核心数据
${factsMd}

### 3. 当前结果与进展
${ev.currentOutcome || ""}

### 4. 可能产生的影响
- **全球宏观与地缘视角**：${ev.impact?.globalMacro || ""}
- **经济金融与市场视角**：${ev.impact?.economicFinance || ""}

### 5. 说人话版（大白话解读）
${ev.plainLanguage || ""}

### 权威信源 Sources
${sourcesMd}
`;
  }

  function formatFullEditionMarkdown(ed) {
    const header = `# ${ed.editionTitle || "全球宏观 · 每日十大焦点看板"} (${ed.displayDate || ed.date})

> **今日总览**：${ed.editorNote || ""}  
> **在线看板**：https://mormingchen.github.io/global-macro-daily/

---

`;
    return header + (ed.events || []).map(formatStoryMarkdown).join("\n---\n\n");
  }

  function downloadMarkdownFile(filename, content) {
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }

  // =========================================================================
  // Event Bindings
  // =========================================================================

  els.themeToggle.addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    applyTheme(cur === "dark" ? "light" : "dark");
  });

  els.viewFocusBtn.addEventListener("click", () => applyViewMode("focus"));
  els.viewPanoramaBtn.addEventListener("click", () => applyViewMode("panorama"));

  els.dateSelect.addEventListener("change", async (e) => {
    try {
      await loadEdition(e.target.value);
      showToast(`已切换至归档：${state.currentEdition.displayDate || e.target.value}`, "neutral", 2400);
    } catch (err) {
      showToast(`加载该日期归档失败：${err.message}`, "error");
    }
  });

  els.railList.addEventListener("click", (e) => {
    const btn = e.target.closest(".rail-btn");
    if (!btn) return;
    state.selectedRank = Number(btn.dataset.rank);
    renderFocusRail();
    renderStoryDetail();
    if (window.innerWidth <= 1040) {
      els.storyDetail.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  els.storyDetail.addEventListener("click", (e) => {
    const pager = e.target.closest(".pager-btn");
    if (!pager || pager.disabled) return;
    state.selectedRank = Number(pager.dataset.rank);
    renderFocusRail();
    renderStoryDetail();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  els.categoryFilters.addEventListener("click", (e) => {
    const pill = e.target.closest(".filter-pill");
    if (!pill) return;
    state.panoramaFilter = pill.dataset.filter;
    $$("#category-filters .filter-pill").forEach((b) =>
      b.classList.toggle("active", b === pill)
    );
    renderPanorama();
  });

  els.panoramaGrid.addEventListener("click", (e) => {
    if (e.target.closest("a") || e.target.closest(".macro-term")) return;
    const trigger = e.target.closest("[data-open-rank]");
    if (!trigger) return;
    state.selectedRank = Number(trigger.dataset.openRank);
    applyViewMode("focus");
    renderFocusRail();
    renderStoryDetail();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  // Keyboard navigation in Focus Mode
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeTermPopover(true);
      closeAllOverlays();
      return;
    }
    if (
      state.viewMode !== "focus" ||
      els.backdrop.classList.contains("open") ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)
    ) {
      return;
    }
    const events = state.currentEdition?.events || [];
    const idx = events.findIndex((x) => x.rank === state.selectedRank);
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      if (idx < events.length - 1) {
        e.preventDefault();
        state.selectedRank = events[idx + 1].rank;
        renderFocusRail();
        renderStoryDetail();
      }
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      if (idx > 0) {
        e.preventDefault();
        state.selectedRank = events[idx - 1].rank;
        renderFocusRail();
        renderStoryDetail();
      }
    }
  });

  // Glossary Drawer & Modals
  els.glossaryBtn.addEventListener("click", () => openGlossaryDrawer());
  els.glossaryClose.addEventListener("click", closeAllOverlays);
  els.backdrop.addEventListener("click", closeAllOverlays);
  $$(".modal-close-btn").forEach((b) => b.addEventListener("click", closeAllOverlays));

  els.glossarySearch.addEventListener("input", (e) => {
    state.glossaryQuery = e.target.value;
    renderGlossary();
  });

  els.glossaryCatPills.addEventListener("click", (e) => {
    const pill = e.target.closest(".filter-pill");
    if (!pill) return;
    state.glossaryCategory = pill.dataset.gcat;
    $$("#glossary-cat-pills .filter-pill").forEach((b) =>
      b.classList.toggle("active", b === pill)
    );
    renderGlossary();
  });

  // Export Markdown Modal
  els.exportMdBtn.addEventListener("click", () => openModal(els.exportModal));

  els.exportAllDownload.addEventListener("click", () => {
    if (!state.currentEdition) return;
    const md = formatFullEditionMarkdown(state.currentEdition);
    downloadMarkdownFile(`global-macro-${state.currentEdition.date}.md`, md);
    closeAllOverlays();
    showToast(`已下载 Markdown 笔记：global-macro-${state.currentEdition.date}.md`, "success");
  });

  els.exportCurrentCopy.addEventListener("click", async () => {
    const ev = (state.currentEdition?.events || []).find((x) => x.rank === state.selectedRank);
    if (!ev) return;
    try {
      await copyToClipboard(formatStoryMarkdown(ev));
      closeAllOverlays();
      showToast(`已复制 TOP ${String(ev.rank).padStart(2, "0")} 单条 Markdown 到剪贴板`, "success");
    } catch (_) {
      showToast("复制失败，请检查浏览器剪贴板权限", "error");
    }
  });

  els.exportAllCopy.addEventListener("click", async () => {
    if (!state.currentEdition) return;
    try {
      await copyToClipboard(formatFullEditionMarkdown(state.currentEdition));
      closeAllOverlays();
      showToast("已复制当日全部焦点 Markdown 笔记到剪贴板", "success");
    } catch (_) {
      showToast("复制失败，请检查浏览器剪贴板权限", "error");
    }
  });

  // Settings Modal (Optional Browser Gemini Key)
  els.updateSettingsBtn.addEventListener("click", () => {
    els.browserGeminiKey.value = localStorage.getItem(STORAGE_GEMINI) || "";
    openModal(els.settingsModal);
  });

  els.saveGeminiKey.addEventListener("click", () => {
    const val = els.browserGeminiKey.value.trim();
    if (val) {
      localStorage.setItem(STORAGE_GEMINI, val);
      showToast("已保存本地 Gemini API Key，下次点击「每日更新」将实时生成中文深度分析", "success");
    } else {
      localStorage.removeItem(STORAGE_GEMINI);
      showToast("已切换为免配置「全球五大主流媒体实时 RSS 实拍头条」模式", "neutral");
    }
    closeAllOverlays();
  });

  els.clearGeminiKey.addEventListener("click", () => {
    localStorage.removeItem(STORAGE_GEMINI);
    els.browserGeminiKey.value = "";
    showToast("已清除本地 Gemini Key", "neutral");
  });

  // =========================================================================
  // One-Click Daily Live Update Button (一键自动联网更新，无需复制粘贴)
  // =========================================================================

  els.dailyUpdateBtn.addEventListener("click", async () => {
    if (els.dailyUpdateBtn.disabled) return;
    els.dailyUpdateBtn.disabled = true;
    els.updateIcon.classList.add("spin");
    els.updateLabel.textContent = "联网更新中...";

    try {
      const result = await window.GlobalMacroUpdater.runOneClickUpdate((stepMsg) => {
        showToast(stepMsg, "neutral", 2400);
      });

      if (result.remoteIndex && Array.isArray(result.remoteIndex.editions)) {
        state.editionsManifest = result.remoteIndex.editions;
      }

      if (result.liveEdition && result.liveEdition.events.length > 0) {
        if (result.syncedDeep) {
          // 清除该日旧的本地浅层 RSS 缓存，直接原地呈现云端最新深度精编/AI深度版
          delete state.liveEditions[result.liveEdition.date];
          try { localStorage.setItem(STORAGE_LIVE, JSON.stringify(state.liveEditions)); } catch (_) {}
          state.editionCache[result.liveEdition.date] = result.liveEdition;
          const idx = state.editionsManifest.findIndex((m) => m.date === result.liveEdition.date);
          const isWeekendEd = Boolean(result.liveEdition.isWeekend || String(result.liveEdition.date).includes("~"));
          if (idx !== -1 && result.liveEdition.updatedTimeStr) {
            state.editionsManifest[idx] = {
              ...state.editionsManifest[idx],
              label: isWeekendEd
                ? `${result.liveEdition.date} · 周末汇总（深度精编 · 已同步 ${result.liveEdition.updatedTimeStr}）`
                : `${result.liveEdition.date} · 今日十大焦点（深度精编 · 已同步 ${result.liveEdition.updatedTimeStr}）`
            };
          }
        } else {
          saveLiveEdition(result.liveEdition);
        }
        state.currentDate = result.liveEdition.date;
        state.currentEdition = result.liveEdition;
        state.selectedRank = 1;
        renderAll();
        const evCount = result.liveEdition.events.length;
        const isWeekendLabel = Boolean(result.liveEdition.isWeekend || String(result.liveEdition.date).includes("~"));
        const dayTitle = isWeekendLabel ? `本周末（${result.liveEdition.date}）周末汇总` : `今日（${result.liveEdition.date}）`;
        const modeDesc = result.syncedDeep
          ? `已原地同步${dayTitle}最新深度精编版（${evCount} 条含完整事实数据与高清实拍）！`
          : result.liveEdition.mode === "live-gemini"
          ? `已原地更新${dayTitle} AI 中文深度焦点！`
          : `已原地更新${dayTitle} ${evCount} 条中文深读实拍焦点！`;
        showToast(modeDesc, "success", 4600);
      } else {
        // Reload latest remote manifest edition
        const latestDate = state.editionsManifest[0]?.date || state.currentDate;
        await loadEdition(latestDate, true);
        showToast(result.error || "已同步云端最新归档版本", "warn", 4200);
      }
    } catch (err) {
      console.error("[DailyUpdate]", err);
      showToast(`联网更新遇到网络波动：${err.message}`, "error", 4500);
    } finally {
      els.dailyUpdateBtn.disabled = false;
      els.updateIcon.classList.remove("spin");
      els.updateLabel.textContent = "每日更新";
    }
  });

  // =========================================================================
  // Boot
  // =========================================================================

  async function init() {
    initTheme();
    loadStoredLiveEditions();
    try {
      const manifest = await fetchManifest();
      const targetDate = manifest.latest || manifest.editions?.[0]?.date || "2026-12-14";
      await loadEdition(targetDate);
    } catch (err) {
      console.error("[Init]", err);
      els.editorLeadText.textContent = "加载数据失败，请点击右上角「每日更新」或刷新重试。";
    }
  }

  init();
})();
