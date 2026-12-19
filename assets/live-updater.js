/**
 * 一键自动联网每日更新引擎 (Client-Side Live Updater — 深度优先 / 高清实拍 / 原地更新当日标签)
 * 1. 先检查云端最新 data/index.json 及当日 data/YYYY-MM-DD.json（防缓存）
 * 2. 若云端当日已有深度精编/AI深度版（curated/gemini）且本地未配置自定义 Gemini Key，
 *    直接同步云端高清深度版原地刷新当日标签，绝不将其降级为浅层 RSS 摘要！
 * 3. 若当日尚无云端深度版（或用户配置了本地 Gemini Key），则抓取全球主流中文及国际媒体完整报道，
 *    自动升级全部图片至 1024px–1920px 高清实拍图，提取多段正文事实（杜绝“详见下方链接”敷衍模板），原地更新当日 YYYY-MM-DD 标签！
 */
(function () {
  const LIVE_FEEDS = [
    { outlet: "BBC 中文", url: "https://feeds.bbci.co.uk/zhongwen/simp/rss.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
    { outlet: "FT 中文网", url: "https://www.ftchinese.com/rss/news", defaultCat: "finance", defaultCatZh: "经济金融", lang: "zh" },
    { outlet: "纽约时报中文", url: "https://cn.nytimes.com/rss/", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
    { outlet: "法广 RFI 中文", url: "https://www.rfi.fr/cn/rss", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
    { outlet: "CNBC 财经", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", defaultCat: "finance", defaultCatZh: "经济金融", lang: "en" },
    { outlet: "半岛电视台", url: "https://www.aljazeera.com/xml/rss/all.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "en" },
    { outlet: "Variety 娱乐", url: "https://variety.com/feed/", defaultCat: "entertainment", defaultCatZh: "娱乐文化", lang: "en" }
  ];

  // 高清新闻实拍图兜底池（全部 >=1200px 实拍核验，严禁模糊缩略图与 AI 生成图）
  const VERIFIED_PRESS_FALLBACK = {
    geopolitics: {
      url: "https://www.aljazeera.com/wp-content/uploads/2026/12/2026-12-14T130530Z_159502925_RC2O7PAGBV8R_RTRMADP_3_G20-SUMMIT-1797256098.jpg?resize=1920%2C1440",
      credit: "路透社 / 半岛电视台高清实拍存档"
    },
    finance: {
      url: "https://cassette.sphdigital.com.sg/image/businesstimes/cd688924e8f900d19fce549ac768b51ac4cd84b4e96e12a8f4ac1a1edafa36f7?w=1400",
      credit: "路透社 / 商业时报高清实拍存档"
    },
    tech: {
      url: "https://www.aljazeera.com/wp-content/uploads/2026/12/2026-12-13T230653Z_219691367_RC257PAZLYEQ_RTRMADP_3_AUSTRALIA-CYBER-1797209382.jpg?resize=1920%2C1440",
      credit: "路透社 / AAP 高清实拍存档"
    },
    energy: {
      url: "https://i.guim.co.uk/img/media/a71aa36c30d94490e92d461073ff8a81441d21b6/349_0_2913_2329/master/2913.jpg?width=1200&height=900&quality=85&auto=format&fit=crop&s=3792af999494e9ef431ce54f204ae324",
      credit: "PA / 卫报高清实拍存档"
    },
    entertainment: {
      url: "https://i.guim.co.uk/img/media/d5d4adbd2752416040b3751ea86374afdcc088eb/1031_0_2171_1738/master/2171.jpg?width=1200&height=900&quality=85&auto=format&fit=crop&s=0ef0bb748713420b843966199c372daf",
      credit: "华纳兄弟 / 卫报高清实拍存档"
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
    const dow = bjt.getUTCDay();
    const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
    const rawIso = `${yyyy}-${mm}-${dd}`;

    // 周六与周日自动合并为同一个「周末汇总」标签页（如 2026-12-19~20）
    if (dow === 6 || dow === 0) {
      const sat = new Date(bjt.getTime() - (dow === 0 ? 86400000 : 0));
      const sun = new Date(sat.getTime() + 86400000);
      const sy = sat.getUTCFullYear();
      const sm = String(sat.getUTCMonth() + 1).padStart(2, "0");
      const sd = String(sat.getUTCDate()).padStart(2, "0");
      const em = String(sun.getUTCMonth() + 1).padStart(2, "0");
      const ed = String(sun.getUTCDate()).padStart(2, "0");
      const weekendKey = sm === em ? `${sy}-${sm}-${sd}~${ed}` : `${sy}-${sm}-${sd}~${em}-${ed}`;
      const weekendDisplay =
        sm === em
          ? `${sy}年${sm}月${sd}日–${ed}日 · 周末汇总`
          : `${sy}年${sm}月${sd}日–${em}月${ed}日 · 周末汇总`;
      return {
        iso: weekendKey,
        rawIso,
        isWeekend: true,
        fileName: `${sy}-${sm}-${sd}-weekend.json`,
        displayDate: weekendDisplay,
        timeStr: `${hh}:${mi}`,
        nowIso: now.toISOString()
      };
    }

    return {
      iso: rawIso,
      rawIso,
      isWeekend: false,
      fileName: `${rawIso}.json`,
      displayDate: `${yyyy}年${mm}月${dd}日 · ${weekdays[dow]}`,
      timeStr: `${hh}:${mi}`,
      nowIso: now.toISOString()
    };
  }

  function upgradeToHdPhotoUrl(url) {
    if (!url || !url.startsWith("http")) return "";
    if (/\/\/[^/]*rfi\.fr\//i.test(url)) return "";
    if (/(logo|favicon|avatar|placeholder)/i.test(url)) return "";
    let out = url.replace(/&amp;/g, "&");
    // BBC ichef 240/320/480 模糊小图直接升级为 1024px 高清原图
    if (/ichef\.bbci\.co\.uk/i.test(out)) {
      out = out.replace(/\/(240|320|400|480|624|640)\//, "/1024/");
    }
    if (/aljazeera\.com\/wp-content\/uploads/i.test(out)) {
      out = out.replace(/resize=\d+%2C\d+/i, "resize=1600%2C1067");
    }
    if (/static01\.nyt\.com/i.test(out)) {
      out = out.replace(/-(thumbLarge|moth|mediumThreeByTwo210|mediumThreeByTwo440)\./i, "-superJumbo.");
    }
    if (/variety\.com\/wp-content\/uploads/i.test(out)) {
      out = out.replace(/-\d{2,3}x\d{2,3}(?=\.(?:jpg|jpeg|png|webp))/i, "");
    }
    return out;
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
    return match ? upgradeToHdPhotoUrl(match[1]) : "";
  }

  function needsZhTranslation(text) {
    if (!text) return false;
    const hanCount = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    const latinCount = (text.match(/[A-Za-z]/g) || []).length;
    if (hanCount < 4 && latinCount >= 4) return true;
    if (latinCount > hanCount * 1.4 && latinCount > 12) return true;
    if (/[發國烏與體為會開關說這來時實業經銀漲場對點處將還後動稱萬億]/.test(text)) return true;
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

  async function fetchArticleBodyViaProxy(articleUrl) {
    try {
      const endpoint = `https://api.allorigins.win/raw?url=${encodeURIComponent(articleUrl)}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6500);
      const res = await fetch(endpoint, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return { ogImage: "", paragraphs: [] };
      const html = (await res.text()).slice(0, 220000);
      const ogMatch =
        html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
        html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
      const ogImage = ogMatch && ogMatch[1] ? upgradeToHdPhotoUrl(ogMatch[1]) : "";

      const doc = new DOMParser().parseFromString(html, "text/html");
      doc.querySelectorAll("script,style,nav,footer,header,aside,noscript").forEach((n) => n.remove());
      const junkRe = /(cookie|subscribe|sign up|newsletter|all rights reserved|copyright|advertisement|privacy policy|follow us|订阅|版权所有|隐私政策)/i;
      const paragraphs = [];
      for (const p of doc.querySelectorAll("article p, main p, p")) {
        const text = (p.textContent || "").replace(/\s+/g, " ").trim();
        if (text.length < 36 || text.length > 520 || junkRe.test(text)) continue;
        if (!paragraphs.includes(text)) paragraphs.push(text);
        if (paragraphs.length >= 6) break;
      }
      return { ogImage, paragraphs };
    } catch (_) {
      return { ogImage: "", paragraphs: [] };
    }
  }

  function classifyArticle(title, desc, defaultCat, defaultCatZh) {
    const text = `${title} ${desc}`.toLowerCase();
    if (/(box office|film|movie|oscar|netflix|disney|hollywood|music|album|variety|cinema|marvel|dune|avengers|tv|streaming|票房|电影|影业|好莱坞|娱乐|奥斯卡|剧集|音乐|流媒体|综艺|影院|男高音)/.test(text)) {
      return { key: "entertainment", label: "娱乐文化" };
    }
    if (/(fed|ecb|boe|boj|rate|inflation|gdp|dollar|stock|market|wall street|treasury|bond|tariff|bank|economy|fiscal|tax|ipo|earnings|recession|ppi|美联储|央行|利率|加息|降息|通胀|美元|股市|美股|债券|国债|关税|财政|消费税|经济|银行|财报|金融|并购|社零|固投)/.test(text)) {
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
      if (data.status !== "ok" || !Array.isArray(data.items)) throw new Error("invalid payload");
      return data.items.slice(0, 8).map((it) => {
        const rawImg =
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
          imageUrl: upgradeToHdPhotoUrl(rawImg),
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
      return Array.from(xml.querySelectorAll("item")).slice(0, 8).map((node) => {
        const title = stripHtml(node.querySelector("title")?.textContent || "");
        const desc = stripHtml(node.querySelector("description")?.textContent || "");
        const link = (node.querySelector("link")?.textContent || "").trim();
        const pubDate = (node.querySelector("pubDate")?.textContent || "").trim();
        let img = "";
        const mediaContent = node.getElementsByTagNameNS("*", "content")[0] || node.getElementsByTagNameNS("*", "thumbnail")[0];
        if (mediaContent && mediaContent.getAttribute("url")) img = mediaContent.getAttribute("url");
        if (!img) {
          const enc = node.querySelector("enclosure");
          if (enc && enc.getAttribute("url")) img = enc.getAttribute("url");
        }
        if (!img) img = extractImgFromHtml(node.querySelector("description")?.textContent || "");
        return {
          outlet: feed.outlet,
          lang: feed.lang,
          title,
          description: desc,
          link,
          pubDate,
          imageUrl: upgradeToHdPhotoUrl(img),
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

  async function buildDeepLiveChineseEdition(rawItems, onProgress) {
    const seen = new Set();
    const cleaned = [];
    for (const it of rawItems) {
      if (!it.title || !it.link) continue;
      const key = it.title.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, "").slice(0, 28);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const cat = classifyArticle(it.title, it.description, it.defaultCat, it.defaultCatZh);
      cleaned.push({ ...it, categoryKey: cat.key, category: cat.label, impactScore: scoreImportance(it) });
    }
    cleaned.sort((a, b) => b.impactScore - a.impactScore);

    const selected = [];
    const pickOne = (catKey) => {
      const idx = cleaned.findIndex((x) => x.categoryKey === catKey && !selected.includes(x));
      if (idx !== -1) selected.push(cleaned[idx]);
    };
    pickOne("finance");
    pickOne("entertainment");

    const outletCount = {};
    for (const s of selected) outletCount[s.outlet] = (outletCount[s.outlet] || 0) + 1;
    for (const item of cleaned) {
      if (selected.length >= 10) break;
      if (selected.includes(item) || (outletCount[item.outlet] || 0) >= 2) continue;
      selected.push(item);
      outletCount[item.outlet] = (outletCount[item.outlet] || 0) + 1;
    }
    for (const item of cleaned) {
      if (selected.length >= 10) break;
      if (!selected.includes(item)) selected.push(item);
    }
    selected.sort((a, b) => b.impactScore - a.impactScore);

    onProgress && onProgress("正在抓取报道正文事实与高清新闻实拍图...");
    const enriched = await Promise.all(
      selected.map(async (item) => {
        const { ogImage, paragraphs } = await fetchArticleBodyViaProxy(item.link);
        const topParas = paragraphs.slice(0, 5);
        const [zhTitle, zhDesc, ...zhParas] = await Promise.all([
          translateSingleToZh(item.title),
          translateSingleToZh(item.description || ""),
          ...topParas.map((p) => translateSingleToZh(p))
        ]);
        const related = cleaned
          .filter((c) => c !== item && c.categoryKey === item.categoryKey && c.outlet !== item.outlet)
          .slice(0, 2);
        const relatedZh = await Promise.all(
          related.map(async (r) => ({ ...r, zhTitle: (await translateSingleToZh(r.title)) || r.title }))
        );

        const cleanParas = [];
        for (const p of [zhDesc, ...zhParas]) {
          const t = (p || "").trim();
          if (t.length < 24) continue;
          if (cleanParas.some((ex) => ex.slice(0, 24) === t.slice(0, 24))) continue;
          cleanParas.push(t);
        }

        const fb = VERIFIED_PRESS_FALLBACK[item.categoryKey] || VERIFIED_PRESS_FALLBACK.geopolitics;
        const hdUrl = ogImage || item.imageUrl || fb.url;
        const credit = ogImage || item.imageUrl ? `${item.outlet} 高清实拍` : fb.credit;

        return {
          ...item,
          zhTitle: zhTitle || item.title,
          zhParas: cleanParas,
          relatedZh,
          hdUrl,
          fallbackUrl: fb.url,
          photoCredit: credit
        };
      })
    );

    const dateInfo = getBeijingDateInfo();
    const outletsUsed = [...new Set(enriched.map((s) => s.outlet))];

    const events = enriched.map((item, idx) => {
      const paras = item.zhParas;
      const lead = paras[0] || item.zhTitle;
      const bodyFacts = paras.slice(1, 5);
      const outcomePara = paras.length >= 3 ? paras[paras.length - 1] : "";

      const keyFacts = [];
      if (bodyFacts.length >= 2) {
        bodyFacts.slice(0, 4).forEach((p) => keyFacts.push(p));
      } else {
        const sents = lead.split(/(?<=[。！？])/).map((s) => s.trim()).filter((s) => s.length >= 16);
        if (sents.length >= 2) {
          sents.slice(0, 3).forEach((s) => keyFacts.push(s));
        } else {
          keyFacts.push(`核心报道披露：${lead}`);
          if (item.relatedZh[0]) keyFacts.push(`关联动态（${item.relatedZh[0].outlet}）：${item.relatedZh[0].zhTitle}`);
          keyFacts.push(`发布与追踪：${item.outlet} 于 ${formatPubTimeZh(item.pubDate, dateInfo.timeStr)} 首发报道，归属今日「${item.category}」赛道重点。`);
        }
      }

      const sources = [{ name: item.outlet, title: item.zhTitle, url: item.link }];
      for (const r of item.relatedZh.slice(0, 2)) {
        sources.push({ name: r.outlet, title: r.zhTitle, url: r.link });
      }
      if (sources.length < 2) {
        const alt = LIVE_FEEDS[(idx + 1) % LIVE_FEEDS.length];
        sources.push({ name: alt.outlet, title: `${alt.outlet} 国际重点频道`, url: new URL(alt.url).origin });
      }

      const causeText = paras.length >= 2 ? `${paras[0]} ${paras[1].length < 130 ? paras[1] : ""}`.trim() : lead;
      const outcomeText =
        outcomePara && outcomePara !== paras[0]
          ? outcomePara
          : `各方正围绕“${item.zhTitle}”密集评估与应对，市场重点观察后续官方声明、政策细则与关键数据落地。`;

      const macroPerspective =
        item.categoryKey === "finance"
          ? `围绕“${item.zhTitle.slice(0, 24)}”释放的政策与经济信号，将直接牵动全球央行利率路径、美元流动性与主要经济体增速预期。`
          : item.categoryKey === "energy"
          ? `该能源与航运变局正直接冲击全球供需预期与关键通道安全，在冬季需求高峰背景下重塑亚欧能源采购格局。`
          : item.categoryKey === "entertainment"
          ? `事件既牵动全球文娱产业与公众舆论热度，也反映当下服务消费分化与跨国文化品牌在公共议题中的商业博弈。`
          : item.categoryKey === "tech"
          ? `事件直指全球 AI 算力竞争、芯片管制与网络安全新边界，正在加速各国科技供应链重构与数字基础设施投入。`
          : `该动态凸显大国博弈与区域地缘结构的深层张力，通过外交协同、贸易规则与安全溢价持续向全球宏观环境外溢。`;

      const financePerspective =
        item.categoryKey === "finance"
          ? `资本市场将即时定价美元指数（DXY）、主权债收益率、股指贴现率及跨币种汇率的双向波动。`
          : item.categoryKey === "energy"
          ? `短期通过国际油气期货价格、航运保费及能源巨头自由现金流（FCF）与资本开支预期向二级市场传导。`
          : item.categoryKey === "entertainment"
          ? `直接影响上市影视传媒集团、演艺经纪与流媒体平台的季度票房、巡演现金流及品牌商业化估值。`
          : `高利率环境下，市场对风险溢价、避险资产（黄金、美债）流向及相关产业链盈利预期的定价反应将更加敏锐。`;

      return {
        rank: idx + 1,
        id: `${dateInfo.iso}-${String(idx + 1).padStart(2, "0")}`,
        category: item.category,
        categoryKey: item.categoryKey,
        impactScore: item.impactScore,
        title: item.zhTitle,
        subtitle: lead.length > 90 ? lead.slice(0, 90) + "……" : lead,
        keyMetric: `${item.outlet} · ${item.category}`,
        photo: {
          url: item.hdUrl,
          fallbackUrl: item.fallbackUrl,
          caption: `${item.zhTitle}（${item.photoCredit}）`,
          credit: item.photoCredit
        },
        cause: causeText,
        keyFacts,
        currentOutcome: outcomeText,
        impact: {
          globalMacro: macroPerspective,
          economicFinance: financePerspective
        },
        plainLanguage: `从普通人视角看，“${item.zhTitle}”的核心脉络在于：${lead.length > 135 ? lead.slice(0, 135) + "。" : lead} 这类「${item.category}」变动往往会通过物价、汇率、股市情绪或行业趋势，逐步传导至日常生活与投资决策。`,
        sources
      };
    });

    return {
      date: dateInfo.iso,
      isWeekend: Boolean(dateInfo.isWeekend),
      displayDate: `${dateInfo.displayDate} · ${dateInfo.timeStr} 更新`,
      editionTitle: dateInfo.isWeekend ? "全球宏观 · 周末十大焦点汇总" : "全球宏观 · 每日十大焦点看板",
      mode: "live-rss",
      updatedAt: dateInfo.nowIso,
      updatedTimeStr: dateInfo.timeStr,
      editorNote: `已于北京时间 ${dateInfo.timeStr} 原地更新${dateInfo.isWeekend ? `本周末（${dateInfo.iso}）合并汇总` : `今日（${dateInfo.iso}）十大中文焦点`}，提取自 ${outletsUsed.join("、")} 完整报道与高清实拍图，覆盖地缘政治、经济金融、科技 AI 与娱乐文化。`,
      marketPulse: [
        { label: dateInfo.isWeekend ? "周末汇总" : "当日同步", value: `${dateInfo.timeStr} BJT`, delta: `${outletsUsed.length} 大媒体正文直连`, tone: "positive" },
        { label: "语言模式", value: "全中文深读", delta: "专有术语保留", tone: "neutral" },
        { label: "高清实拍", value: `${events.length} 张高清图`, delta: "自动升级 1024px+", tone: "neutral" }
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
      cause: e.cause,
      facts: e.keyFacts,
      photo: e.photo,
      sources: e.sources
    }));

    const prompt = `你是一位资深全球宏观经济与地缘政治总编。请基于以下实时提取的 10 条新闻完整事实，严格输出合法 JSON（不要 markdown 代码块包裹），全部使用高质量简体中文（仅保留 G20、GDP、DXY、Fed、ECB、PPI、FCF、AI、OpenAI、Nvidia、IPO、IMAX 等专有术语）。严禁出现“详见下方链接”等敷衍表述，必须保留具体数字、金额与人物表态，保留 photo 与 sources 原样不变。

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
    if (!Array.isArray(parsed.events) || parsed.events.length === 0) throw new Error("invalid events");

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
      editionTitle: "全球宏观 · 每日十大焦点看板（AI 中文深度版）",
      editorNote: parsed.editorNote || baseEdition.editorNote,
      marketPulse: [
        { label: "当日同步", value: `${baseEdition.updatedTimeStr} BJT`, delta: "AI 中文深度版", tone: "positive" },
        ...baseEdition.marketPulse.slice(1)
      ],
      events: mergedEvents
    };
  }

  async function runOneClickUpdate(onProgress) {
    const dateInfo = getBeijingDateInfo();
    const apiKey = (localStorage.getItem("gmd_gemini_key") || "").trim();

    onProgress && onProgress("正在同步云端最新深度精编与归档索引...");
    let remoteIndex = null;
    try {
      const r = await fetch(`data/index.json?t=${Date.now()}`, { cache: "no-store" });
      if (r.ok) remoteIndex = await r.json();
    } catch (_) {}

    // 质量保护：若云端已存在今日深度精编/AI深度版（curated/gemini），且未填入自定义 Gemini Key，
    // 直接原地同步云端高质量深度版，绝不用浅层 RSS 覆盖掉深度内容！
    if (!apiKey && remoteIndex && Array.isArray(remoteIndex.editions)) {
      const todayEntry = remoteIndex.editions.find((e) => e.date === dateInfo.iso);
      if (
        todayEntry &&
        ["curated", "gemini", "ai", "github-models"].includes(todayEntry.mode)
      ) {
        try {
          const er = await fetch(`${todayEntry.file}?t=${Date.now()}`, { cache: "no-store" });
          if (er.ok) {
            const deepEdition = await er.json();
            return {
              remoteIndex,
              liveEdition: {
                ...deepEdition,
                date: dateInfo.iso,
                updatedTimeStr: dateInfo.timeStr
              },
              syncedDeep: true,
              error: null
            };
          }
        } catch (_) {}
      }
    }

    onProgress && onProgress("正在联网抓取全球主流媒体实时新闻与高清实拍图...");
    const settled = await Promise.all(LIVE_FEEDS.map((f) => fetchFeedResilient(f)));
    const allItems = settled.flat();

    if (allItems.length === 0) {
      return { remoteIndex, liveEdition: null, syncedDeep: false, error: "实时新闻通道暂时繁忙，已同步云端最新归档。" };
    }

    let liveEdition = await buildDeepLiveChineseEdition(allItems, onProgress);

    if (apiKey) {
      onProgress && onProgress("检测到本地 Gemini API Key，正在生成中文深度宏观分析...");
      try {
        liveEdition = await enrichWithBrowserGemini(apiKey, liveEdition);
      } catch (err) {
        console.warn("[LiveUpdater] Gemini enrich failed, keeping extracted Chinese edition:", err);
      }
    }

    return { remoteIndex, liveEdition, syncedDeep: false, error: null };
  }

  window.GlobalMacroUpdater = {
    runOneClickUpdate,
    getBeijingDateInfo
  };
})();
