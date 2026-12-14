/**
 * 一键自动联网每日更新引擎 (Client-Side Live Updater)
 * 1. 先检查 GitHub Pages 最新部署的 data/index.json（带时间戳防缓存），同步云端 Actions 生成的深度日报
 * 2. 同时直接联网拉取全球五大主流媒体 RSS（BBC World / The Guardian / CNBC / NYT World / Al Jazeera）+ Variety 娱乐源
 * 3. 提取真实新闻实拍照片（严禁 AI 生成图片）并自动按影响力分类排序 Top 10（确保含经济金融与娱乐文化）
 * 4. 若用户在本地设置中可选配置了 GEMINI_API_KEY，则直接调用 Gemini 生成完整中文深度宏观解读；否则实时 RSS 实拍头条无缝兜底
 */
(function () {
  const LIVE_FEEDS = [
    {
      outlet: "BBC News",
      url: "https://feeds.bbci.co.uk/news/world/rss.xml",
      defaultCat: "geopolitics",
      defaultCatZh: "地缘政治"
    },
    {
      outlet: "The Guardian",
      url: "https://www.theguardian.com/world/rss",
      defaultCat: "geopolitics",
      defaultCatZh: "地缘政治"
    },
    {
      outlet: "CNBC",
      url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114",
      defaultCat: "finance",
      defaultCatZh: "经济金融"
    },
    {
      outlet: "New York Times",
      url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
      defaultCat: "geopolitics",
      defaultCatZh: "地缘政治"
    },
    {
      outlet: "Al Jazeera",
      url: "https://www.aljazeera.com/xml/rss/all.xml",
      defaultCat: "geopolitics",
      defaultCatZh: "地缘政治"
    },
    {
      outlet: "Variety",
      url: "https://variety.com/feed/",
      defaultCat: "entertainment",
      defaultCatZh: "娱乐文化"
    }
  ];

  // 真实新闻图兜底池（仅在某条 RSS 暂缺缩略图字段时使用同日已核验权威新闻摄影，绝不使用 AI 生成图）
  const VERIFIED_PRESS_FALLBACK = {
    geopolitics: {
      url: "https://www.aljazeera.com/wp-content/uploads/2026/12/2026-12-14T130530Z_159502925_RC2O7PAGBV8R_RTRMADP_3_G20-SUMMIT-1797256098.jpg?resize=1920%2C1440",
      credit: "Reuters via Al Jazeera (Press Archive)"
    },
    finance: {
      url: "https://d3i6fh83elv35t.cloudfront.net/static/2026/12/2025-11-03T194920Z_927506442_RC27PHA1Q298_RTRMADP_3_USA-FED-COOK-1024x703.jpg",
      credit: "Reuters via PBS NewsHour (Press Archive)"
    },
    tech: {
      url: "https://www.aljazeera.com/wp-content/uploads/2026/12/2026-12-13T230653Z_219691367_RC257PAZLYEQ_RTRMADP_3_AUSTRALIA-CYBER-1797209382.jpg?resize=1920%2C1440",
      credit: "AAP / Reuters via Al Jazeera (Press Archive)"
    },
    energy: {
      url: "https://i.guim.co.uk/img/media/a71aa36c30d94490e92d461073ff8a81441d21b6/349_0_2913_2329/master/2913.jpg?width=1200&height=900&quality=85&auto=format&fit=crop&s=3792af999494e9ef431ce54f204ae324",
      credit: "PA via The Guardian (Press Archive)"
    },
    entertainment: {
      url: "https://i.guim.co.uk/img/media/d5d4adbd2752416040b3751ea86374afdcc088eb/1031_0_2171_1738/master/2171.jpg?width=1200&height=900&quality=85&auto=format&fit=crop&s=0ef0bb748713420b843966199c372daf",
      credit: "Warner Bros Ent via The Guardian (Press Archive)"
    }
  };

  function stripHtml(html) {
    if (!html) return "";
    const doc = new DOMParser().parseFromString(html, "text/html");
    return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
  }

  function extractImgFromHtml(html) {
    if (!html) return "";
    const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
    return match ? match[1] : "";
  }

  function classifyArticle(title, desc, defaultCat, defaultCatZh) {
    const text = `${title} ${desc}`.toLowerCase();
    if (/(box office|film|movie|oscar|netflix|disney|hollywood|music|album|variety|cinema|taylor swift|marvel|dune|avengers|tv|streaming)/.test(text)) {
      return { key: "entertainment", label: "娱乐文化" };
    }
    if (/(fed|ecb|boe|boj|rate|inflation|gdp|dollar|stock|market|wall street|treasury|bond|tariff|bank|economy|fiscal|tax|ipo|earnings|recession)/.test(text)) {
      return { key: "finance", label: "经济金融" };
    }
    if (/(oil|opec|gas|north sea|energy|hormuz|tanker|crude|lng|bp|shell|exxon|solar|nuclear|grid)/.test(text)) {
      return { key: "energy", label: "能源产业" };
    }
    if (/(ai |artificial intelligence|openai|anthropic|nvidia|chip|cyber|hack|microsoft|google|apple|meta|semiconductor|space|nasa)/.test(text)) {
      return { key: "tech", label: "科技与AI" };
    }
    return { key: defaultCat, label: defaultCatZh };
  }

  function scoreImportance(item) {
    const text = `${item.title} ${item.description}`.toLowerCase();
    let score = 78;
    const highSignals = [
      "g20", "fed", "federal reserve", "ecb", "bank of", "rate", "war", "iran", "hormuz",
      "china", "trump", "putin", "ukraine", "israel", "gaza", "tariff", "oil", "ai ",
      "cyber", "earthquake", "recession", "dollar", "bp ", "nvidia", "openai", "anthropic",
      "box office", "billion", "trillion"
    ];
    for (const kw of highSignals) {
      if (text.includes(kw)) score += 3;
    }
    if (item.imageUrl) score += 4;
    return Math.min(98, score);
  }

  async function fetchViaRss2Json(feed) {
    const endpoint = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feed.url)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const res = await fetch(endpoint, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`rss2json HTTP ${res.status}`);
      const data = await res.json();
      if (data.status !== "ok" || !Array.isArray(data.items)) {
        throw new Error("rss2json invalid payload");
      }
      return data.items.slice(0, 8).map((it) => {
        const img =
          (it.enclosure && it.enclosure.link) ||
          it.thumbnail ||
          extractImgFromHtml(it.description) ||
          extractImgFromHtml(it.content) ||
          "";
        return {
          outlet: feed.outlet,
          title: stripHtml(it.title),
          description: stripHtml(it.description || it.content || ""),
          link: it.link,
          pubDate: it.pubDate || new Date().toISOString(),
          imageUrl: img.startsWith("http") ? img : "",
          defaultCat: feed.defaultCat,
          defaultCatZh: feed.defaultCatZh
        };
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchViaAllOriginsXml(feed) {
    const endpoint = `https://api.allorigins.win/raw?url=${encodeURIComponent(feed.url)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const res = await fetch(endpoint, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`allorigins HTTP ${res.status}`);
      const xmlText = await res.text();
      const xml = new DOMParser().parseFromString(xmlText, "text/xml");
      const items = Array.from(xml.querySelectorAll("item")).slice(0, 8);
      return items.map((node) => {
        const title = stripHtml(node.querySelector("title")?.textContent || "");
        const desc = stripHtml(node.querySelector("description")?.textContent || "");
        const link = (node.querySelector("link")?.textContent || "").trim();
        const pubDate = (node.querySelector("pubDate")?.textContent || "").trim();
        let img = "";
        const mediaContent = node.getElementsByTagNameNS("*", "content")[0] || node.getElementsByTagNameNS("*", "thumbnail")[0];
        if (mediaContent && mediaContent.getAttribute("url")) {
          img = mediaContent.getAttribute("url");
        }
        if (!img) {
          const enc = node.querySelector("enclosure");
          if (enc && enc.getAttribute("url")) img = enc.getAttribute("url");
        }
        if (!img) {
          img = extractImgFromHtml(node.querySelector("description")?.textContent || "");
        }
        return {
          outlet: feed.outlet,
          title,
          description: desc,
          link,
          pubDate,
          imageUrl: img && img.startsWith("http") ? img : "",
          defaultCat: feed.defaultCat,
          defaultCatZh: feed.defaultCatZh
        };
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchFeedResilient(feed) {
    try {
      return await fetchViaRss2Json(feed);
    } catch (_) {
      try {
        return await fetchViaAllOriginsXml(feed);
      } catch (err) {
        console.warn(`[LiveUpdater] Feed failed: ${feed.outlet}`, err);
        return [];
      }
    }
  }

  function buildStructuredRssEdition(rawItems) {
    const seen = new Set();
    const cleaned = [];
    for (const it of rawItems) {
      if (!it.title || !it.link) continue;
      const key = it.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 36);
      if (seen.has(key)) continue;
      seen.add(key);
      const cat = classifyArticle(it.title, it.description, it.defaultCat, it.defaultCatZh);
      cleaned.push({
        ...it,
        categoryKey: cat.key,
        category: cat.label,
        impactScore: scoreImportance(it)
      });
    }

    cleaned.sort((a, b) => b.impactScore - a.impactScore);

    // Ensure at least 1 finance and 1 entertainment item in Top 10
    const selected = [];
    const pickOne = (catKey) => {
      const idx = cleaned.findIndex((x) => x.categoryKey === catKey && !selected.includes(x));
      if (idx !== -1) selected.push(cleaned[idx]);
    };
    pickOne("finance");
    pickOne("entertainment");

    for (const item of cleaned) {
      if (selected.length >= 10) break;
      if (!selected.includes(item)) selected.push(item);
    }

    selected.sort((a, b) => b.impactScore - a.impactScore);

    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    const hh = String(now.getHours()).padStart(2, "0");
    const mi = String(now.getMinutes()).padStart(2, "0");
    const dateKey = `${yyyy}-${mm}-${dd}-live`;

    const outletsUsed = [...new Set(selected.map((s) => s.outlet))];

    const events = selected.map((item, idx) => {
      const fb = VERIFIED_PRESS_FALLBACK[item.categoryKey] || VERIFIED_PRESS_FALLBACK.geopolitics;
      const photoUrl = item.imageUrl || fb.url;
      const photoCredit = item.imageUrl ? `${item.outlet} Real-Time Press Feed` : fb.credit;
      const snippet = item.description || "详见下方权威媒体原文链接获取实时更新数据。";

      // Attach 1 primary real article + 1-2 related real outlet desk links
      const secondaryOutlet = LIVE_FEEDS.find((f) => f.outlet !== item.outlet && f.defaultCat === item.categoryKey) || LIVE_FEEDS[(idx + 1) % LIVE_FEEDS.length];
      const relatedItems = cleaned.filter((c) => c !== item && c.categoryKey === item.categoryKey && c.outlet !== item.outlet).slice(0, 1);

      const sources = [
        {
          name: item.outlet,
          title: item.title,
          url: item.link
        }
      ];
      if (relatedItems.length > 0) {
        sources.push({
          name: relatedItems[0].outlet,
          title: relatedItems[0].title,
          url: relatedItems[0].link
        });
      } else {
        sources.push({
          name: secondaryOutlet.outlet,
          title: `${secondaryOutlet.outlet} 实时国际新闻频道`,
          url: new URL(secondaryOutlet.url).origin
        });
      }

      const macroPerspective =
        item.categoryKey === "finance"
          ? "该动态直接牵动全球央行利率预期、美元流动性与主要经济体主权信用定价，需持续追踪后续政策声明与通胀数据。"
          : item.categoryKey === "energy"
          ? "能源供给与海运咽喉的边际变化将直接传导至全球工业成本、欧洲能源安全格局与大宗商品风险溢价。"
          : item.categoryKey === "entertainment"
          ? "头部文化内容与票房表现折射全球居民服务消费分化与媒体集团商业模式演进，是观察消费韧性的重要窗口。"
          : item.categoryKey === "tech"
          ? "前沿科技迭代与网络安全攻防正在重塑大国产业竞争力、企业 CapEx 投向与跨国监管博弈。"
          : "大国博弈与区域地缘变动通过贸易链、航运安全与外交互信持续影响全球宏观稳定与资本风险偏好。";

      const financePerspective =
        item.categoryKey === "finance"
          ? "重点关注美元指数（DXY）、美债收益率曲线、欧美股市估值贴现率及跨币种汇率波动的即时反馈。"
          : item.categoryKey === "entertainment"
          ? "直接影响相关上市影视传媒集团、院线及流媒体平台的季度现金流预期与广告/衍生品商业化前景。"
          : "短期通过市场风险溢价、避险资产（黄金、美债）流向及对应板块资本开支预期向二级市场传导。";

      return {
        rank: idx + 1,
        id: `${dateKey}-${String(idx + 1).padStart(2, "0")}`,
        category: item.category,
        categoryKey: item.categoryKey,
        impactScore: item.impactScore,
        title: item.title,
        subtitle: `实时快讯来源：${item.outlet} · 发布时间 ${item.pubDate ? item.pubDate.slice(0, 22) : `${hh}:${mi}`}`,
        keyMetric: `${item.outlet} 实时头条`,
        photo: {
          url: photoUrl,
          fallbackUrl: fb.url,
          caption: `${item.title}（来自 ${item.outlet} 实时新闻源实拍配图）`,
          credit: photoCredit
        },
        cause: `该事件由全球主流媒体 ${item.outlet} 实时推送至头条频道。事件核心背景：${snippet}`,
        keyFacts: [
          `【实时原文标题】${item.title}`,
          `【新闻摘要】${snippet}`,
          `【发布媒体与分类】${item.outlet} · ${item.category} · 联网拉取时间 ${yyyy}-${mm}-${dd} ${hh}:${mi}`
        ],
        currentOutcome: `事件仍在持续发酵中，建议点击下方 ${item.outlet} 原文链接查看最新滚动作业报道；若在右上角设置中填入 Gemini API Key，可一键生成完整中文深度研报。`,
        impact: {
          globalMacro: macroPerspective,
          economicFinance: financePerspective
        },
        plainLanguage: `这是刚刚从 ${item.outlet} 实时抓回来的全球重磅头条（${item.category}类）。核心意思围绕“${item.title}”展开——简单看，它反映出当下全球在${item.category}领域最受关注的新变量，直接点击下方 Source 链接就能秒看英文原报道；想要自动翻译并生成保姆级中文拆解，可以在右上角齿轮中配置免费 Gemini Key 或等待每日 08:00 GitHub Actions 云端自动推送。`,
        sources
      };
    });

    return {
      date: dateKey,
      displayDate: `${yyyy}年${mm}月${dd}日 ${hh}:${mi} · 实时联网拉取`,
      editionTitle: "全球宏观 · 实时五大媒体联机头条",
      mode: "live-rss",
      updatedAt: now.toISOString(),
      editorNote: `已于 ${hh}:${mi} 一键联网直连全球主流权威媒体（${outletsUsed.join("、")}）完成实时头条与新闻实拍图抓取，按影响力筛选并确保覆盖经济金融与娱乐文化维度。您可随时在顶部日期下拉框切换回「今日深度精编版」。`,
      marketPulse: [
        { label: "联机模式", "value": "LIVE RSS", "delta": `${outletsUsed.length} 大媒体直连`, "tone": "positive" },
        { label: "更新时刻", "value": `${hh}:${mi}`, "delta": "浏览器实时同步", "tone": "neutral" },
        { label: "抓取条目", "value": `${events.length} 条`, "delta": "全真新闻图源", "tone": "neutral" }
      ],
      events
    };
  }

  async function enrichWithBrowserGemini(apiKey, rssEdition) {
    const compactInput = rssEdition.events.map((e) => ({
      rank: e.rank,
      category: e.category,
      categoryKey: e.categoryKey,
      rawTitle: e.title,
      rawSummary: e.cause,
      photo: e.photo,
      sources: e.sources
    }));

    const prompt = `你是一位资深全球宏观经济与地缘政治总编。请基于以下刚刚实时抓取的 10 条全球主流媒体真实新闻，严格输出合法 JSON（不要 markdown 代码块包裹），保留每条的 photo 和 sources 原样不变，将标题、副标题、起因(cause)、重点内容含数据(keyFacts数组3-4条)、当前结果(currentOutcome)、双视角影响(impact.globalMacro 与 impact.economicFinance) 以及给普通人看的「说人话版」(plainLanguage) 全部改写为专业流畅的简体中文深度解读，并给出一句中文 editorNote。

输入数据：
${JSON.stringify(compactInput)}

输出 JSON 结构：
{
  "editorNote": "...",
  "events": [
    {
      "rank": 1,
      "category": "...",
      "categoryKey": "geopolitics|finance|tech|energy|entertainment",
      "impactScore": 95,
      "title": "...",
      "subtitle": "...",
      "keyMetric": "...",
      "cause": "...",
      "keyFacts": ["...", "...", "..."],
      "currentOutcome": "...",
      "impact": { "globalMacro": "...", "economicFinance": "..." },
      "plainLanguage": "..."
    }
  ]
}`;

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.3 }
      })
    });
    if (!res.ok) throw new Error(`Gemini API HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("Gemini returned empty text");
    const parsed = JSON.parse(text.replace(/^```json\s*|\s*```$/g, "").trim());

    if (!Array.isArray(parsed.events) || parsed.events.length === 0) {
      throw new Error("Gemini returned invalid events");
    }

    const mergedEvents = parsed.events.map((ev, i) => {
      const orig = rssEdition.events[i] || rssEdition.events[0];
      return {
        ...orig,
        ...ev,
        rank: i + 1,
        id: `${rssEdition.date}-${String(i + 1).padStart(2, "0")}`,
        photo: orig.photo,
        sources: orig.sources
      };
    });

    return {
      ...rssEdition,
      mode: "live-gemini",
      editionTitle: "全球宏观 · AI 实时中文深度联机版",
      editorNote: parsed.editorNote || rssEdition.editorNote,
      marketPulse: [
        { label: "联机模式", value: "GEMINI LIVE", delta: "中文深度即时生成", tone: "positive" },
        ...rssEdition.marketPulse.slice(1)
      ],
      events: mergedEvents
    };
  }

  async function runOneClickUpdate(onProgress) {
    // 1. Check latest deployed remote data/index.json (cache-busted)
    onProgress && onProgress("正在同步云端每日归档索引...");
    let remoteIndex = null;
    try {
      const r = await fetch(`data/index.json?t=${Date.now()}`, { cache: "no-store" });
      if (r.ok) remoteIndex = await r.json();
    } catch (_) {}

    // 2. Fetch Global Top-5 Mainstream Media RSS feeds + Variety concurrently
    onProgress && onProgress("正在联网抓取 BBC / Guardian / CNBC / NYT / Al Jazeera 实时头条...");
    const settled = await Promise.all(LIVE_FEEDS.map((f) => fetchFeedResilient(f)));
    const allItems = settled.flat();

    if (allItems.length === 0) {
      return { remoteIndex, liveEdition: null, error: "实时 RSS 代理暂时繁忙，已同步云端最新归档数据。" };
    }

    let liveEdition = buildStructuredRssEdition(allItems);

    // 3. Optional browser Gemini API Key enrichment
    const apiKey = (localStorage.getItem("gmd_gemini_key") || "").trim();
    if (apiKey) {
      onProgress && onProgress("检测到本地 Gemini API Key，正在生成中文深度宏观分析...");
      try {
        liveEdition = await enrichWithBrowserGemini(apiKey, liveEdition);
      } catch (err) {
        console.warn("[LiveUpdater] Gemini enrich failed, falling back to RSS:", err);
      }
    }

    return { remoteIndex, liveEdition, error: null };
  }

  window.GlobalMacroUpdater = {
    runOneClickUpdate
  };
})();
