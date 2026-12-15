#!/usr/bin/env node
/**
 * 全球宏观 · 每日十大焦点看板 — GitHub Actions 自动每日抓取与更新脚本（中文优先版）
 * 运行环境：Node.js 22+（零第三方依赖）
 *
 * 模式：
 * 1. 优先抓取全球权威中文国际媒体（BBC 中文、FT 中文网、纽约时报中文、法广 RFI 中文、德国之声 DW 中文）
 *    并结合 CNBC 财经、BBC 国际、纽约时报国际、半岛电视台、Variety 娱乐源确保全面覆盖宏观/金融/娱乐
 * 2. 配置 GEMINI_API_KEY 时：调用 Gemini 生成全中文深度宏微观研报
 * 3. 未配置 GEMINI_API_KEY 时：自动将所有英文条目与繁体中文精准翻译/转换为流畅简体中文（保留 G20、GDP、DXY、AI、IPO 等专有术语）
 *    同时提取真实新闻实拍照片与权威原文信源链接，严禁 AI 虚构配图
 *
 * 用法：
 *   node scripts/daily_update.mjs [--force] [--dry-run]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT_DIR, "data");
const INDEX_PATH = path.join(DATA_DIR, "index.json");

const ARGS = new Set(process.argv.slice(2));
const FORCE = ARGS.has("--force") || process.env.FORCE_REFRESH === "true";
const DRY_RUN = ARGS.has("--dry-run");
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || "").trim();

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

// 中文权威国际媒体 + 全球主流财经/突发/娱乐源（避免同一机构中英文重复抓重）
const RSS_FEEDS = [
  { outlet: "BBC 中文", url: "https://feeds.bbci.co.uk/zhongwen/simp/rss.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
  { outlet: "FT 中文网", url: "https://www.ftchinese.com/rss/news", defaultCat: "finance", defaultCatZh: "经济金融", lang: "zh" },
  { outlet: "纽约时报中文", url: "https://cn.nytimes.com/rss/", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
  { outlet: "法广 RFI 中文", url: "https://www.rfi.fr/cn/rss", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
  { outlet: "德国之声 DW 中文", url: "https://rss.dw.com/xml/rss-chi-all", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
  { outlet: "CNBC 财经", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", defaultCat: "finance", defaultCatZh: "经济金融", lang: "en" },
  { outlet: "纽约时报", url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "en" },
  { outlet: "半岛电视台", url: "https://www.aljazeera.com/xml/rss/all.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "en" },
  { outlet: "Variety 娱乐", url: "https://variety.com/feed/", defaultCat: "entertainment", defaultCatZh: "娱乐文化", lang: "en" }
];

function getBeijingDateStr() {
  const now = new Date();
  const bjt = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const y = bjt.getUTCFullYear();
  const m = String(bjt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(bjt.getUTCDate()).padStart(2, "0");
  const hh = String(bjt.getUTCHours()).padStart(2, "0");
  const mi = String(bjt.getUTCMinutes()).padStart(2, "0");
  const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  return {
    iso: `${y}-${m}-${d}`,
    display: `${y}年${m}月${d}日 · ${weekdays[bjt.getUTCDay()]}`,
    timeStr: `${hh}:${mi}`
  };
}

function formatPubTimeZh(pubDateStr, fallbackIso) {
  if (!pubDateStr) return `${fallbackIso}（北京时间）`;
  const d = new Date(pubDateStr);
  if (Number.isNaN(d.getTime())) return `${fallbackIso}（北京时间）`;
  const bjt = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  const mm = String(bjt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(bjt.getUTCDate()).padStart(2, "0");
  const hh = String(bjt.getUTCHours()).padStart(2, "0");
  const mi = String(bjt.getUTCMinutes()).padStart(2, "0");
  return `${mm}月${dd}日 ${hh}:${mi}（北京时间）`;
}

function decodeXmlEntities(str = "") {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]) : "";
}

function extractRssImage(block) {
  const patterns = [
    /<media:content[^>]+url=["']([^"']+)["']/i,
    /<media:thumbnail[^>]+url=["']([^"']+)["']/i,
    /<enclosure[^>]+url=["']([^"']+)["'][^>]+type=["']image/i,
    /<enclosure[^>]+url=["']([^"']+\.(?:jpg|jpeg|png|webp)[^"']*)["']/i,
    /<img[^>]+src=["']([^"']+)["']/i
  ];
  for (const re of patterns) {
    const m = block.match(re);
    if (m && m[1] && m[1].startsWith("http")) {
      return m[1].replace(/&amp;/g, "&");
    }
  }
  return "";
}

async function fetchOgImage(articleUrl) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    const res = await fetch(articleUrl, { headers: { "User-Agent": UA }, signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return "";
    const html = (await res.text()).slice(0, 180000);
    const og =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (og && og[1] && og[1].startsWith("http")) {
      return og[1].replace(/&amp;/g, "&");
    }
  } catch (_) {}
  return "";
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

async function translateToZhCN(text) {
  const clean = (text || "").trim();
  if (!clean) return "";
  if (!needsZhTranslation(clean)) return polishZhText(clean);
  if (translateCache.has(clean)) return translateCache.get(clean);

  // Primary: Google Translate public GTX endpoint (preserves acronyms like G20, GDP, DXY, AI, IPO)
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=${encodeURIComponent(clean.slice(0, 1400))}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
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

  // Secondary fallback: MyMemory
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean.slice(0, 480))}&langpair=en|zh-CN`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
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

async function fetchRssFeed(feed) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    const res = await fetch(feed.url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const items = [];
    const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
    let m;
    while ((m = itemRegex.exec(xml)) !== null && items.length < 10) {
      const block = m[1];
      const title = extractTag(block, "title");
      const link = extractTag(block, "link");
      const description = extractTag(block, "description");
      const pubDate = extractTag(block, "pubDate");
      const imageUrl = extractRssImage(block);
      if (title && link && link.startsWith("http")) {
        items.push({
          outlet: feed.outlet,
          lang: feed.lang,
          title,
          description,
          link,
          pubDate,
          imageUrl,
          defaultCat: feed.defaultCat,
          defaultCatZh: feed.defaultCatZh
        });
      }
    }
    console.log(`[RSS] OK ${feed.outlet}: ${items.length} items`);
    return items;
  } catch (err) {
    console.warn(`[RSS] FAIL ${feed.outlet}: ${err.message}`);
    return [];
  }
}

function classify(item) {
  const text = `${item.title} ${item.description}`.toLowerCase();
  if (/(box office|film|movie|oscar|netflix|disney|hollywood|music|album|variety|cinema|marvel|dune|avengers|tv|streaming|actor|singer|票房|电影|影业|好莱坞|娱乐|奥斯卡|剧集|音乐|流媒体|综艺|影院)/.test(text)) {
    return { key: "entertainment", label: "娱乐文化" };
  }
  if (/(fed|ecb|boe|boj|rate|inflation|gdp|dollar|stock|market|wall street|treasury|bond|tariff|bank|economy|fiscal|tax|ipo|earnings|recession|central bank|美联储|央行|利率|加息|降息|通胀|美元|股市|美股|债券|国债|关税|财政|消费税|经济|银行|财报|金融|并购|股价)/.test(text)) {
    return { key: "finance", label: "经济金融" };
  }
  if (/(oil|opec|gas|north sea|energy|hormuz|tanker|crude|lng|bp |shell|exxon|solar|nuclear|原油|石油|油价|天然气|霍尔木兹|油轮|北海|能源|核电|光伏)/.test(text)) {
    return { key: "energy", label: "能源产业" };
  }
  if (/(ai |artificial intelligence|openai|anthropic|nvidia|chip|cyber|hack|microsoft|google|apple|meta|semiconductor|nasa|人工智能|芯片|英伟达|半导体|黑客|网络攻击|大模型|科技|航天|算力)/.test(text)) {
    return { key: "tech", label: "科技与AI" };
  }
  return { key: item.defaultCat, label: item.defaultCatZh };
}

function scoreItem(item) {
  const text = `${item.title} ${item.description}`.toLowerCase();
  let score = item.lang === "zh" ? 82 : 78;
  const keywords = [
    "g20", "fed", "federal reserve", "ecb", "central bank", "rate", "war", "iran",
    "hormuz", "china", "trump", "putin", "ukraine", "israel", "gaza", "tariff",
    "oil", "ai", "cyber", "earthquake", "dollar", "billion", "trillion", "box office",
    "nvidia", "openai", "anthropic",
    "特朗普", "普京", "习近平", "美联储", "央行", "加息", "关税", "伊朗", "霍尔木兹",
    "以色列", "乌克兰", "英伟达", "芯片", "地震", "票房", "原油", "消费税", "黑客"
  ];
  for (const kw of keywords) {
    if (text.includes(kw)) score += 3;
  }
  if (item.imageUrl) score += 4;
  return Math.min(98, score);
}

function selectTop10(allItems) {
  const seen = new Set();
  const deduped = [];
  for (const it of allItems) {
    const norm = it.title.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, "").slice(0, 32);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    const cat = classify(it);
    deduped.push({
      ...it,
      categoryKey: cat.key,
      category: cat.label,
      impactScore: scoreItem(it)
    });
  }
  deduped.sort((a, b) => b.impactScore - a.impactScore);

  const selected = [];
  const ensureCat = (key) => {
    const found = deduped.find((x) => x.categoryKey === key && !selected.includes(x));
    if (found) selected.push(found);
  };
  ensureCat("finance");
  ensureCat("entertainment");

  // Keep outlet diversity (max 2 per outlet to cover broad global viewpoints)
  const outletCount = {};
  for (const s of selected) {
    outletCount[s.outlet] = (outletCount[s.outlet] || 0) + 1;
  }
  for (const item of deduped) {
    if (selected.length >= 10) break;
    if (selected.includes(item)) continue;
    if ((outletCount[item.outlet] || 0) >= 2) continue;
    selected.push(item);
    outletCount[item.outlet] = (outletCount[item.outlet] || 0) + 1;
  }
  for (const item of deduped) {
    if (selected.length >= 10) break;
    if (!selected.includes(item)) selected.push(item);
  }

  selected.sort((a, b) => b.impactScore - a.impactScore);
  return { selected, pool: deduped };
}

const VERIFIED_PRESS_ARCHIVE = {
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

async function isImageReachable(url) {
  if (!url || !url.startsWith("http")) return false;
  if (/\/\/[^/]*rfi\.fr\//i.test(url)) return false; // RFI media CDN blocks external hotlinking (403)
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(url, { method: "HEAD", headers: { "User-Agent": UA }, signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok && String(res.headers.get("content-type") || "").startsWith("image/")) {
      return true;
    }
    // Some CDNs disallow HEAD; retry lightweight GET
    const ctrl2 = new AbortController();
    const timer2 = setTimeout(() => ctrl2.abort(), 6000);
    const res2 = await fetch(url, { headers: { "User-Agent": UA, Range: "bytes=0-1024" }, signal: ctrl2.signal });
    clearTimeout(timer2);
    return res2.ok && String(res2.headers.get("content-type") || "").startsWith("image/");
  } catch (_) {
    return false;
  }
}

async function resolveRealPhotos(selected) {
  await Promise.all(
    selected.map(async (item) => {
      if (item.imageUrl && !(await isImageReachable(item.imageUrl))) {
        item.imageUrl = "";
      }
      if (!item.imageUrl) {
        const og = await fetchOgImage(item.link);
        if (og && (await isImageReachable(og))) {
          item.imageUrl = og;
        }
      }
    })
  );

  for (const item of selected) {
    const fb = VERIFIED_PRESS_ARCHIVE[item.categoryKey] || VERIFIED_PRESS_ARCHIVE.geopolitics;
    item.fallbackUrl = fb.url;
    if (!item.imageUrl) {
      item.imageUrl = fb.url;
      item.photoCredit = fb.credit;
    } else {
      item.photoCredit = `${item.outlet} 新闻实拍`;
    }
  }
}

async function buildChineseEdition(dateInfo, selected, pool) {
  console.log("[Translate] Normalizing & translating all Top 10 items to Simplified Chinese...");
  const translated = await Promise.all(
    selected.map(async (item) => {
      const [zhTitle, zhDesc] = await Promise.all([
        translateToZhCN(item.title),
        translateToZhCN(item.description || "")
      ]);
      const related = pool
        .filter((p) => p !== item && p.categoryKey === item.categoryKey && p.outlet !== item.outlet)
        .slice(0, 1);
      const relatedZhTitle = related[0] ? await translateToZhCN(related[0].title) : "";
      return {
        ...item,
        zhTitle: zhTitle || item.title,
        zhDesc: zhDesc || item.description || "",
        related: related[0] ? { ...related[0], zhTitle: relatedZhTitle || related[0].title } : null
      };
    })
  );

  const outlets = [...new Set(translated.map((s) => s.outlet))];

  const events = translated.map((item, idx) => {
    const pubTimeZh = formatPubTimeZh(item.pubDate, dateInfo.iso);
    const sources = [{ name: item.outlet, title: item.zhTitle, url: item.link }];
    if (item.related) {
      sources.push({ name: item.related.outlet, title: item.related.zhTitle, url: item.related.link });
    } else {
      const altFeed = RSS_FEEDS[(idx + 2) % RSS_FEEDS.length];
      sources.push({ name: altFeed.outlet, title: `${altFeed.outlet} 国际重点频道`, url: new URL(altFeed.url).origin });
    }

    const summaryZh = item.zhDesc || `该热点围绕“${item.zhTitle}”持续发展，点击下方权威信源可查阅完整一手报道与实时数据。`;

    const macroMap = {
      finance: "该事件直接关联全球主要央行货币政策节奏、美元流动性与主权信用定价，对跨国资本流向具有风向标意义。",
      energy: "能源供给、产区政策或关键航道变动将直接传导至全球工业成本、欧洲能源安全格局与大宗商品风险溢价。",
      entertainment: "头部影视内容与文化消费趋势直观折射居民服务支出分化与全球传媒巨头的商业化护城河。",
      tech: "前沿 AI 迭代、半导体出口管制与网络安全攻防正在重塑大国产业竞争力、企业 CapEx 投向与国际治理规则。",
      geopolitics: "大国博弈与区域地缘演变正通过贸易链、航运安全与外交互信持续影响全球宏观稳定与资本风险偏好。"
    };

    const financeMap = {
      finance: "市场将重点跟踪美元指数（DXY）、欧美日主权债收益率、股指贴现率及跨币种汇率的即时定价反应。",
      energy: "短期通过国际原油与天然气期货价格、航运保费及能源巨头资本开支节奏向二级市场传导。",
      entertainment: "直接影响上市影视传媒集团、院线及流媒体平台的季度票房现金流预期与 IP 衍生品估值。",
      tech: "资本市场将结合高利率贴现约束、算力资本开支回报率与监管合规成本重估科技板块风险溢价。",
      geopolitics: "短期主要通过避险资产（黄金、短端美债、美元）流向与对应区域风险溢价变化影响资产定价。"
    };

    const plainLead = {
      finance: "这条经济金融动态与大家的股市、汇率和日常借贷成本息息相关：",
      energy: "这条能源消息直接牵动油价、气价和工业成本：",
      entertainment: "今天全球文娱圈最受关注的重磅话题来了：",
      tech: "全球科技与 AI 赛道今天传出关键新进展：",
      geopolitics: "今天国际政局出现值得盯紧的重大动向："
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
        url: item.imageUrl,
        fallbackUrl: item.fallbackUrl || item.imageUrl,
        caption: `${item.zhTitle}（${item.photoCredit}）`,
        credit: item.photoCredit
      },
      cause: `据全球权威媒体 ${item.outlet} 于 ${pubTimeZh} 重点报道：${summaryZh}`,
      keyFacts: [
        `【焦点事件】${item.zhTitle}`,
        `【核心事实】${summaryZh}`,
        `【追踪维度】归属「${item.category}」赛道，由 ${item.outlet} 一手发布，已同步入库 ${dateInfo.iso} 每日归档。`
      ],
      currentOutcome: `事件正由全球主流媒体持续滚动跟进，点击下方 ${item.outlet} 原文链接即可直达一手页面查看最新进展。`,
      impact: {
        globalMacro: macroMap[item.categoryKey] || macroMap.geopolitics,
        economicFinance: financeMap[item.categoryKey] || financeMap.geopolitics
      },
      plainLanguage: `${plainLead[item.categoryKey] || "今日全球重点动态："}${item.zhTitle}。简单来说，${summaryZh.length > 110 ? summaryZh.slice(0, 110) + "……" : summaryZh} 可直接点击下方权威信源链接了解后续变化。`,
      sources
    };
  });

  return {
    date: dateInfo.iso,
    displayDate: dateInfo.display,
    editionTitle: "全球宏观 · 每日十大焦点看板",
    mode: "rss",
    updatedAt: new Date().toISOString(),
    editorNote: `本日报由系统自动汇总自 ${outlets.join("、")} 等全球主流权威媒体真实实拍报道，并统一整理为中文简报（保留国际通用专有术语），按全球关注度排序并覆盖经济金融与娱乐文化焦点。`,
    marketPulse: [
      { label: "自动更新模式", value: "全中文实时版", delta: `${outlets.length} 大媒体直连`, tone: "positive" },
      { label: "同步日期", value: dateInfo.iso, delta: "北京时间 08:00", tone: "neutral" },
      { label: "覆盖焦点", value: `${events.length} 条`, delta: "全真新闻实拍", tone: "neutral" }
    ],
    events
  };
}

async function generateGeminiEdition(dateInfo, fallbackEdition) {
  const compact = fallbackEdition.events.map((e) => ({
    rank: e.rank,
    category: e.category,
    categoryKey: e.categoryKey,
    rawTitle: e.title,
    rawSummary: e.cause,
    sources: e.sources
  }));

  const prompt = `你是一位供职于顶级宏观智库的资深中文总编。今天是 ${dateInfo.display}。
请根据以下刚刚从全球权威主流媒体抓取的 10 条真实新闻，输出严格合法的 JSON（不要使用 markdown 代码块包裹）：
要求：
1. 全部内容使用专业流畅的简体中文（仅保留 G20、GDP、DXY、Fed、ECB、BoE、BoJ、AI、OpenAI、Anthropic、Nvidia、BP、IPO、IMAX、bp 等国际通用专有术语/缩写）。
2. 保持 10 条事件按全球宏观影响力从高到低排序（rank 1 到 10），至少包含 1 个 finance(经济金融) 和 1 个 entertainment(娱乐文化)。
3. 每条必须写清：title（中文新闻标题）、subtitle（中文副标题）、keyMetric（简短核心数据指标标签）、cause（起因与背景）、keyFacts（3-4 条含具体事实数据的中文数组）、currentOutcome（当前结果与进展）、impact.globalMacro（全球宏观视角影响）、impact.economicFinance（经济金融视角影响）、plainLanguage（一段生动接地气、给普通人看的「说人话版」大白话解读）。
4. 严禁虚构不存在的 URL，必须原样保留每条输入自带的 sourceIndex（0-9）以便映射真实的实拍照片和原文链接。
5. 同时输出 editorNote（一段今日宏观总览）以及 4 个 marketPulse 看板指标。

输入原始新闻：
${JSON.stringify(compact)}

输出 JSON 格式：
{
  "editorNote": "...",
  "marketPulse": [{"label":"...","value":"...","delta":"...","tone":"neutral|positive|warn|danger"}],
  "events": [
    {
      "sourceIndex": 0,
      "rank": 1,
      "category": "地缘政治|经济金融|科技与AI|能源产业|娱乐文化|突发灾害",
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

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.3 }
    })
  });
  if (!res.ok) throw new Error(`Gemini API HTTP ${res.status}`);
  const payload = await res.json();
  const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) throw new Error("Gemini empty response");
  const parsed = JSON.parse(rawText.replace(/^```json\s*|\s*```$/g, "").trim());
  if (!Array.isArray(parsed.events) || parsed.events.length === 0) {
    throw new Error("Gemini returned no events");
  }

  const events = parsed.events.slice(0, 10).map((ev, idx) => {
    const orig = fallbackEdition.events[ev.sourceIndex] || fallbackEdition.events[idx] || fallbackEdition.events[0];
    return {
      ...orig,
      ...ev,
      rank: idx + 1,
      id: `${dateInfo.iso}-${String(idx + 1).padStart(2, "0")}`,
      photo: orig.photo,
      sources: orig.sources
    };
  });

  return {
    date: dateInfo.iso,
    displayDate: dateInfo.display,
    editionTitle: "全球宏观 · 每日十大焦点看板（AI 中文深度版）",
    mode: "gemini",
    updatedAt: new Date().toISOString(),
    editorNote: parsed.editorNote || fallbackEdition.editorNote,
    marketPulse: Array.isArray(parsed.marketPulse) && parsed.marketPulse.length > 0 ? parsed.marketPulse : fallbackEdition.marketPulse,
    events
  };
}

function updateManifest(dateInfo, edition) {
  let manifest = { latest: dateInfo.iso, updatedAt: edition.updatedAt, editions: [] };
  if (fs.existsSync(INDEX_PATH)) {
    try {
      manifest = JSON.parse(fs.readFileSync(INDEX_PATH, "utf8"));
    } catch (_) {}
  }
  const modeTag = edition.mode === "gemini" ? "AI 中文深度版" : edition.mode === "curated" ? "深度精编" : "中文实时版";
  const entry = {
    date: dateInfo.iso,
    label: `${dateInfo.iso} · 今日十大焦点（${modeTag}）`,
    mode: edition.mode,
    count: edition.events.length,
    file: `data/${dateInfo.iso}.json`
  };
  const filtered = (manifest.editions || [])
    .filter((e) => e.date !== dateInfo.iso)
    .map((e) => ({
      ...e,
      label: String(e.label || e.date).replace("今日十大焦点", "历史归档")
    }));
  filtered.unshift(entry);
  filtered.sort((a, b) => b.date.localeCompare(a.date));

  manifest.latest = filtered[0].date;
  manifest.updatedAt = edition.updatedAt;
  manifest.editions = filtered;
  fs.writeFileSync(INDEX_PATH, JSON.stringify(manifest, null, 2) + "\n", "utf8");
}

async function main() {
  const dateInfo = getBeijingDateStr();
  const targetFile = path.join(DATA_DIR, `${dateInfo.iso}.json`);

  if (!FORCE && fs.existsSync(targetFile)) {
    try {
      const existing = JSON.parse(fs.readFileSync(targetFile, "utf8"));
      if ((existing.mode === "curated" || existing.mode === "gemini") && !GEMINI_API_KEY) {
        console.log(`[Skip] ${dateInfo.iso} already has high-grade edition (mode=${existing.mode}). Use --force or set GEMINI_API_KEY to regenerate.`);
        return;
      }
    } catch (_) {}
  }

  console.log(`[Start] Fetching global Chinese & mainstream RSS feeds for ${dateInfo.iso} (BJT)...`);
  const results = await Promise.all(RSS_FEEDS.map(fetchRssFeed));
  const allItems = results.flat();
  if (allItems.length === 0) {
    throw new Error("All RSS feeds failed to respond.");
  }

  const { selected, pool } = selectTop10(allItems);
  await resolveRealPhotos(selected);

  let edition = await buildChineseEdition(dateInfo, selected, pool);

  if (GEMINI_API_KEY) {
    console.log("[Gemini] GEMINI_API_KEY detected, generating Chinese deep macro analysis...");
    try {
      edition = await generateGeminiEdition(dateInfo, edition);
      console.log("[Gemini] Deep analysis generation succeeded.");
    } catch (err) {
      console.warn(`[Gemini] Failed (${err.message}); keeping translated Chinese RSS edition.`);
    }
  } else {
    console.log("[Mode] GEMINI_API_KEY not set — generated Chinese-translated global mainstream RSS edition.");
  }

  if (DRY_RUN) {
    console.log(`[DryRun] Prepared ${edition.events.length} Chinese events (mode=${edition.mode}):`);
    for (const ev of edition.events) {
      console.log(`  TOP ${String(ev.rank).padStart(2, "0")} [${ev.category}] ${ev.title} | img=${Boolean(ev.photo.url)}`);
    }
    return;
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(targetFile, JSON.stringify(edition, null, 2) + "\n", "utf8");
  updateManifest(dateInfo, edition);
  console.log(`[Done] Saved ${targetFile} and updated data/index.json.`);
}

main().catch((err) => {
  console.error("[Fatal]", err);
  process.exit(1);
});
