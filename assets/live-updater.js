/**
 * 一键自动联网每日更新引擎 (Client-Side Live Updater — 中文优先 & 原地更新当日版)
 * 1. 先检查云端最新 data/index.json（带时间戳防缓存），同步 GitHub Actions 最新归档
 * 2. 优先拉取全球权威中文国际媒体（BBC 中文、FT 中文网、纽约时报中文、法广 RFI 中文）
 *    并结合 CNBC 财经、BBC 国际、Variety 娱乐源确保覆盖地缘政治、经济金融与娱乐文化
 * 3. 自动将所有英文条目及繁体中文统一转换/翻译为流畅简体中文（保留 G20、GDP、DXY、AI、IPO 等专有术语）
 * 4. 严格使用标准北京时间日期 YYYY-MM-DD 原地更新当日条目，绝不额外生成重复的 -live 标签页
 */
(function () {
  const LIVE_FEEDS = [
    {
      outlet: "BBC 中文",
      url: "https://feeds.bbci.co.uk/zhongwen/simp/rss.xml",
      defaultCat: "geopolitics",
      defaultCatZh: "地缘政治",
      lang: "zh"
    },
    {
      outlet: "FT 中文网",
      url: "https://www.ftchinese.com/rss/news",
      defaultCat: "finance",
      defaultCatZh: "经济金融",
      lang: "zh"
    },
    {
      outlet: "纽约时报中文",
      url: "https://cn.nytimes.com/rss/",
      defaultCat: "geopolitics",
      defaultCatZh: "地缘政治",
      lang: "zh"
    },
    {
      outlet: "法广 RFI 中文",
      url: "https://www.rfi.fr/cn/rss",
      defaultCat: "geopolitics",
      defaultCatZh: "地缘政治",
      lang: "zh"
    },
    {
      outlet: "CNBC 财经",
      url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114",
      defaultCat: "finance",
      defaultCatZh: "经济金融",
      lang: "en"
    },
    {
      outlet: "半岛电视台",
      url: "https://www.aljazeera.com/xml/rss/all.xml",
      defaultCat: "geopolitics",
      defaultCatZh: "地缘政治",
      lang: "en"
    },
    {
      outlet: "Variety 娱乐",
      url: "https://variety.com/feed/",
      defaultCat: "entertainment",
      defaultCatZh: "娱乐文化",
      lang: "en"
    }
  ];

  // 真实新闻实拍图兜底池（仅在某条 RSS 缺少配图时使用权威媒体实拍存档，严禁 AI 生成图）
  const VERIFIED_PRESS_FALLBACK = {
    geopolitics: {
      url: "https://www.aljazeera.com/wp-content/uploads/2026/12/2026-12-14T130530Z_159502925_RC2O7PAGBV8R_RTRMADP_3_G20-SUMMIT-1797256098.jpg?resize=1920%2C1440",
      credit: "路透社 / 半岛电视台实拍存档"
    },
    finance: {
      url: "https://d3i6fh83elv35t.cloudfront.net/static/2026/12/2025-11-03T194920Z_927506442_RC27PHA1Q298_RTRMADP_3_USA-FED-COOK-1024x703.jpg",
      credit: "路透社 / PBS 实拍存档"
    },
    tech: {
      url: "https://www.aljazeera.com/wp-content/uploads/2026/12/2026-12-13T230653Z_219691367_RC257PAZLYEQ_RTRMADP_3_AUSTRALIA-CYBER-1797209382.jpg?resize=1920%2C1440",
      credit: "路透社 / AAP 实拍存档"
    },
    energy: {
      url: "https://i.guim.co.uk/img/media/a71aa36c30d94490e92d461073ff8a81441d21b6/349_0_2913_2329/master/2913.jpg?width=1200&height=900&quality=85&auto=format&fit=crop&s=3792af999494e9ef431ce54f204ae324",
      credit: "PA / 卫报实拍存档"
    },
    entertainment: {
      url: "https://i.guim.co.uk/img/media/d5d4adbd2752416040b3751ea86374afdcc088eb/1031_0_2171_1738/master/2171.jpg?width=1200&height=900&quality=85&auto=format&fit=crop&s=0ef0bb748713420b843966199c372daf",
      credit: "华纳兄弟 / 卫报实拍存档"
    }
  };

  function getBeijingDateInfo() {
    const now = new Date();
    const bjt = new Date(now.getTime() + 8 * 60 * 60 * 1000);
    const yyyy = bjt.getUTCFullYear();
    const mm = String(bjt.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(bjt.getUTCDate()).padStart(2, "0");
    const hh = String(bjt.getUTCHours()).padStart(2, "0");
    const mi = String(bjt.getUTCMinutes()).padStart(2, "0");
    const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
    return {
      iso: `${yyyy}-${mm}-${dd}`,
      displayDate: `${yyyy}年${mm}月${dd}日 · ${weekdays[bjt.getUTCDay()]}`,
      timeStr: `${hh}:${mi}`,
      nowIso: now.toISOString()
    };
  }

  function formatPubTimeZh(pubDateStr, fallbackTime) {
    if (!pubDateStr) return `北京时间 ${fallbackTime}`;
    const d = new Date(pubDateStr);
    if (Number.isNaN(d.getTime())) return `北京时间 ${fallbackTime}`;
    const bjt = new Date(d.getTime() + 8 * 60 * 60 * 1000);
    const mm = String(bjt.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(bjt.getUTCDate()).padStart(2, "0");
    const hh = String(bjt.getUTCHours()).padStart(2, "0");
    const mi = String(bjt.getUTCMinutes()).padStart(2, "0");
    return `${mm}月${dd}日 ${hh}:${mi}（北京时间）`;
  }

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

  function needsZhTranslation(text) {
    if (!text) return false;
    const hanCount = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    const latinCount = (text.match(/[A-Za-z]/g) || []).length;
    // Translate if primarily non-Chinese OR contains common Traditional Chinese characters (from BBC中文)
    if (hanCount < 4 && latinCount >= 4) return true;
    if (latinCount > hanCount * 1.4 && latinCount > 12) return true;
    if (/[發國烏與體為會開關說這來時實業經銀漲場對點處點將還後動稱萬億]/.test(text)) return true;
    return false;
  }

  function polishZhText(text) {
    if (!text) return "";
    return text
      .replace(/人工智慧/g, "AI")
      .replace(/二十国集团/g, "G20")
      .replace(/國內生產總值|国内生产总值/g, "GDP")
      .replace(/「/g, "“")
      .replace(/」/g, "”")
      .replace(/『/g, "‘")
      .replace(/』/g, "’")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  const translateCache = new Map();

  async function translateSingleToZh(text) {
    const clean = (text || "").trim();
    if (!clean) return "";
    if (!needsZhTranslation(clean)) return polishZhText(clean);
    if (translateCache.has(clean)) return translateCache.get(clean);

    // Primary: Google Translate public GTX endpoint (CORS: *)
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=${encodeURIComponent(clean.slice(0, 1200))}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        const zh = Array.isArray(data?.[0]) ? data[0].map((seg) => seg?.[0] || "").join("") : "";
        if (zh) {
          const polished = polishZhText(zh);
          translateCache.set(clean, polished);
          return polished;
        }
      }
    } catch (_) {}

    // Secondary fallback: MyMemory free translation API
    try {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean.slice(0, 480))}&langpair=en|zh-CN`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        const zh = data?.responseData?.translatedText;
        if (zh && !/MYMEMORY WARNING/i.test(zh)) {
          const polished = polishZhText(zh);
          translateCache.set(clean, polished);
          return polished;
        }
      }
    } catch (_) {}

    return polishZhText(clean);
  }

  function classifyArticle(title, desc, defaultCat, defaultCatZh) {
    const text = `${title} ${desc}`.toLowerCase();
    if (/(box office|film|movie|oscar|netflix|disney|hollywood|music|album|variety|cinema|marvel|dune|avengers|tv|streaming|票房|电影|影业|好莱坞|娱乐|奥斯卡|剧集|音乐|流媒体|综艺|影院)/.test(text)) {
      return { key: "entertainment", label: "娱乐文化" };
    }
    if (/(fed|ecb|boe|boj|rate|inflation|gdp|dollar|stock|market|wall street|treasury|bond|tariff|bank|economy|fiscal|tax|ipo|earnings|recession|美联储|央行|利率|加息|降息|通胀|美元|股市|美股|债券|国债|关税|财政|消费税|经济|银行|财报|金融|并购)/.test(text)) {
      return { key: "finance", label: "经济金融" };
    }
    if (/(oil|opec|gas|north sea|energy|hormuz|tanker|crude|lng|bp |shell|exxon|solar|nuclear|原油|石油|油价|天然气|霍尔木兹|油轮|北海|能源|核电|光伏)/.test(text)) {
      return { key: "energy", label: "能源产业" };
    }
    if (/(ai |artificial intelligence|openai|anthropic|nvidia|chip|cyber|hack|microsoft|google|apple|meta|semiconductor|space|nasa|人工智能|芯片|英伟达|半导体|黑客|网络攻击|大模型|科技|航天|算力)/.test(text)) {
      return { key: "tech", label: "科技与AI" };
    }
    return { key: defaultCat, label: defaultCatZh };
  }

  function scoreImportance(item) {
    const text = `${item.title} ${item.description}`.toLowerCase();
    let score = item.lang === "zh" ? 82 : 78;
    const highSignals = [
      "g20", "fed", "federal reserve", "ecb", "bank of", "rate", "war", "iran", "hormuz",
      "china", "trump", "putin", "ukraine", "israel", "gaza", "tariff", "oil", "ai",
      "cyber", "earthquake", "recession", "dollar", "bp", "nvidia", "openai", "anthropic",
      "box office", "billion", "trillion",
      "特朗普", "普京", "习近平", "美联储", "央行", "加息", "关税", "伊朗", "霍尔木兹",
      "以色列", "乌克兰", "英伟达", "芯片", "地震", "票房", "原油", "消费税", "黑客"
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
          lang: feed.lang,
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
          lang: feed.lang,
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

  async function buildStructuredChineseEdition(rawItems, onProgress) {
    const seen = new Set();
    const cleaned = [];
    for (const it of rawItems) {
      if (!it.title || !it.link) continue;
      const key = it.title.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, "").slice(0, 28);
      if (!key || seen.has(key)) continue;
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

    // 保证至少 1 条经济金融 + 1 条娱乐文化，同时控制单媒体占比以保证全球多样性
    const selected = [];
    const pickOne = (catKey) => {
      const idx = cleaned.findIndex((x) => x.categoryKey === catKey && !selected.includes(x));
      if (idx !== -1) selected.push(cleaned[idx]);
    };
    pickOne("finance");
    pickOne("entertainment");

    const outletCount = {};
    for (const s of selected) {
      outletCount[s.outlet] = (outletCount[s.outlet] || 0) + 1;
    }
    for (const item of cleaned) {
      if (selected.length >= 10) break;
      if (selected.includes(item)) continue;
      if ((outletCount[item.outlet] || 0) >= 3) continue;
      selected.push(item);
      outletCount[item.outlet] = (outletCount[item.outlet] || 0) + 1;
    }
    for (const item of cleaned) {
      if (selected.length >= 10) break;
      if (!selected.includes(item)) selected.push(item);
    }

    selected.sort((a, b) => b.impactScore - a.impactScore);

    // 并发翻译所有选中新闻及关联信源为流畅简体中文（保留专有术语）
    onProgress && onProgress("正在整理并翻译为中文宏观简报（保留专有术语）...");
    const translatedSelected = await Promise.all(
      selected.map(async (item) => {
        const [zhTitle, zhDesc] = await Promise.all([
          translateSingleToZh(item.title),
          translateSingleToZh(item.description || "")
        ]);
        const related = cleaned
          .filter((c) => c !== item && c.categoryKey === item.categoryKey && c.outlet !== item.outlet)
          .slice(0, 1);
        const relatedZhTitle = related[0] ? await translateSingleToZh(related[0].title) : "";
        return {
          ...item,
          zhTitle: zhTitle || item.title,
          zhDesc: zhDesc || item.description || "",
          related: related[0] ? { ...related[0], zhTitle: relatedZhTitle || related[0].title } : null
        };
      })
    );

    const dateInfo = getBeijingDateInfo();
    const outletsUsed = [...new Set(translatedSelected.map((s) => s.outlet))];

    const events = translatedSelected.map((item, idx) => {
      const fb = VERIFIED_PRESS_FALLBACK[item.categoryKey] || VERIFIED_PRESS_FALLBACK.geopolitics;
      const safeImg = item.imageUrl && !/\/\/[^/]*rfi\.fr\//i.test(item.imageUrl) ? item.imageUrl : "";
      const photoUrl = safeImg || fb.url;
      const photoCredit = safeImg ? `${item.outlet} 新闻实拍` : fb.credit;
      const pubTimeZh = formatPubTimeZh(item.pubDate, dateInfo.timeStr);
      const summaryZh = item.zhDesc || `该动态围绕“${item.zhTitle}”持续发酵，建议点击下方权威信源查阅完整报道与最新事实数据。`;

      const sources = [
        {
          name: item.outlet,
          title: item.zhTitle,
          url: item.link
        }
      ];
      if (item.related) {
        sources.push({
          name: item.related.outlet,
          title: item.related.zhTitle,
          url: item.related.link
        });
      } else {
        const secondaryOutlet =
          LIVE_FEEDS.find((f) => f.outlet !== item.outlet && f.defaultCat === item.categoryKey) ||
          LIVE_FEEDS[(idx + 1) % LIVE_FEEDS.length];
        sources.push({
          name: secondaryOutlet.outlet,
          title: `${secondaryOutlet.outlet} 实时国际焦点频道`,
          url: new URL(secondaryOutlet.url).origin
        });
      }

      const macroPerspective =
        item.categoryKey === "finance"
          ? "该事件直接关联全球央行货币政策节奏、美元流动性与主要经济体财政信用评估，可能牵动跨国资本重新配置。"
          : item.categoryKey === "energy"
          ? "能源供给、产区政策或航运咽喉的边际变动会迅速传导至全球工业成本、欧洲能源安全格局与大宗商品风险溢价。"
          : item.categoryKey === "entertainment"
          ? "头部影视内容与文化消费趋势反映居民服务性支出分化与全球文娱巨头商业模式演进，是观察消费韧性的直观样本。"
          : item.categoryKey === "tech"
          ? "前沿 AI 技术迭代、半导体出口管制与网络安全攻防正在重塑大国产业竞争力、企业 CapEx 投向与国际治理边界。"
          : "大国博弈与区域地缘变动正通过贸易链、航运安全与外交联盟预期，持续影响全球宏观稳定与避险情绪。";

      const financePerspective =
        item.categoryKey === "finance"
          ? "市场将紧盯美元指数（DXY）、主要主权债收益率、股指贴现率及跨币种汇率波动的即时定价反馈。"
          : item.categoryKey === "entertainment"
          ? "直接牵动上市传媒集团、全球院线与流媒体平台的季度票房、订阅现金流预期及衍生品商业化估值。"
          : item.categoryKey === "energy"
          ? "短期通过国际油气期货价格、航运保费及能源巨头资本开支纪律向相关大宗与能源股传导。"
          : "短期主要通过市场风险溢价、避险资产（黄金、美债）流向及相关产业链盈利预期影响金融资产定价。";

      const plainIntroMap = {
        finance: "这条财经消息和大家的钱包、股市和汇率息息相关：",
        energy: "这条能源动态关系到全球油气供应与生活成本：",
        entertainment: "这是今天全球文娱圈最受瞩目的重磅话题：",
        tech: "科技与 AI 赛道今天又传出关键新动向：",
        geopolitics: "今天国际政局又出现值得关注的重大进展："
      };

      return {
        rank: idx + 1,
        id: `${dateInfo.iso}-${String(idx + 1).padStart(2, "0")}`,
        category: item.category,
        categoryKey: item.categoryKey,
        impactScore: item.impactScore,
        title: item.zhTitle,
        subtitle: `${item.outlet} · ${pubTimeZh}`,
        keyMetric: `${item.outlet} · ${item.category}`,
        photo: {
          url: photoUrl,
          fallbackUrl: fb.url,
          caption: `${item.zhTitle}（${photoCredit}）`,
          credit: photoCredit
        },
        cause: `据全球权威媒体 ${item.outlet} 于 ${pubTimeZh} 重点报道：${summaryZh}`,
        keyFacts: [
          `【焦点事件】${item.zhTitle}`,
          `【事实要点】${summaryZh}`,
          `【追踪维度】归属「${item.category}」赛道，由 ${item.outlet} 一手首发，已于北京时间 ${dateInfo.timeStr} 同步更新至今日看板。`
        ],
        currentOutcome: `事件正由全球主流媒体持续滚动跟进，点击下方 ${item.outlet} 原文链接可直接阅读完整细节与最新进展。`,
        impact: {
          globalMacro: macroPerspective,
          economicFinance: financePerspective
        },
        plainLanguage: `${plainIntroMap[item.categoryKey] || "今日全球重点动态："}${item.zhTitle}。简单理解，${summaryZh.length > 105 ? summaryZh.slice(0, 105) + "……" : summaryZh} 建议顺手点开下方权威媒体链接，第一时间把握事件后续走向。`,
        sources
      };
    });

    return {
      date: dateInfo.iso,
      displayDate: `${dateInfo.displayDate} · ${dateInfo.timeStr} 更新`,
      editionTitle: "全球宏观 · 每日十大焦点看板",
      mode: "live-rss",
      updatedAt: dateInfo.nowIso,
      updatedTimeStr: dateInfo.timeStr,
      editorNote: `已于北京时间 ${dateInfo.timeStr} 原地更新今日（${dateInfo.iso}）十大中文焦点，汇总自 ${outletsUsed.join("、")} 等全球主流媒体真实实拍报道，覆盖地缘政治、经济金融、科技 AI 与娱乐文化。`,
      marketPulse: [
        { label: "当日同步", value: `${dateInfo.timeStr} BJT`, delta: `${outletsUsed.length} 大媒体直连`, tone: "positive" },
        { label: "语言模式", value: "全中文焦点", delta: "专有术语保留", tone: "neutral" },
        { label: "覆盖条目", value: `${events.length} 条`, delta: "全真新闻实拍", tone: "neutral" }
      ],
      events
    };
  }

  async function enrichWithBrowserGemini(apiKey, baseEdition) {
    const compactInput = baseEdition.events.map((e) => ({
      rank: e.rank,
      category: e.category,
      categoryKey: e.categoryKey,
      rawTitle: e.title,
      rawSummary: e.cause,
      photo: e.photo,
      sources: e.sources
    }));

    const prompt = `你是一位资深全球宏观经济与地缘政治总编。请基于以下刚刚实时抓取的 10 条全球主流媒体真实新闻，严格输出合法 JSON（不要 markdown 代码块包裹），全部使用专业流畅的简体中文（仅保留 G20、GDP、DXY、Fed、ECB、AI、OpenAI、Nvidia、IPO、IMAX 等国际通用专有术语/缩写）。保留每条的 photo 和 sources 原样不变，将标题、副标题、起因(cause)、重点内容含数据(keyFacts数组3-4条)、当前结果(currentOutcome)、双视角影响(impact.globalMacro 与 impact.economicFinance) 以及给普通人看的「说人话版」(plainLanguage) 升级为深度宏观解读，并给出一句中文 editorNote。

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
      const orig = baseEdition.events[i] || baseEdition.events[0];
      return {
        ...orig,
        ...ev,
        rank: i + 1,
        id: `${baseEdition.date}-${String(i + 1).padStart(2, "0")}`,
        photo: orig.photo,
        sources: orig.sources
      };
    });

    return {
      ...baseEdition,
      mode: "live-gemini",
      editionTitle: "全球宏观 · 每日十大焦点看板（AI 深度版）",
      editorNote: parsed.editorNote || baseEdition.editorNote,
      marketPulse: [
        { label: "当日同步", value: `${baseEdition.updatedTimeStr} BJT`, delta: "AI 中文深度版", tone: "positive" },
        ...baseEdition.marketPulse.slice(1)
      ],
      events: mergedEvents
    };
  }

  async function runOneClickUpdate(onProgress) {
    onProgress && onProgress("正在同步云端每日归档索引...");
    let remoteIndex = null;
    try {
      const r = await fetch(`data/index.json?t=${Date.now()}`, { cache: "no-store" });
      if (r.ok) remoteIndex = await r.json();
    } catch (_) {}

    onProgress && onProgress("正在联网抓取全球主流媒体最新实拍头条...");
    const settled = await Promise.all(LIVE_FEEDS.map((f) => fetchFeedResilient(f)));
    const allItems = settled.flat();

    if (allItems.length === 0) {
      return { remoteIndex, liveEdition: null, error: "实时新闻通道暂时繁忙，已为您同步云端最新归档数据。" };
    }

    let liveEdition = await buildStructuredChineseEdition(allItems, onProgress);

    const apiKey = (localStorage.getItem("gmd_gemini_key") || "").trim();
    if (apiKey) {
      onProgress && onProgress("检测到本地 Gemini API Key，正在生成中文深度宏观分析...");
      try {
        liveEdition = await enrichWithBrowserGemini(apiKey, liveEdition);
      } catch (err) {
        console.warn("[LiveUpdater] Gemini enrich failed, keeping Chinese RSS edition:", err);
      }
    }

    return { remoteIndex, liveEdition, error: null };
  }

  window.GlobalMacroUpdater = {
    runOneClickUpdate,
    getBeijingDateInfo
  };
})();
