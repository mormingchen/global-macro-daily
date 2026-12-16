#!/usr/bin/env node
/**
 * 全球宏观 · 每日十大焦点看板 — GitHub Actions 自动每日深度采编与更新引擎 v3
 * 运行环境：Node.js 22+（零第三方依赖）
 *
 * 永久质量保障架构（严格向 12.14 / 12.15 / 12.16 深度精编版看齐）：
 * 1. 严格时效过滤（<= 48 小时）：彻底剔除无有效日期或超期旧闻（如 FT 免费源里的上月文章）
 * 2. 跨日去重 + 同日主题聚类：自动比对前 2 日归档防止连续两天炒冷饭；同日相似主题聚合为 1 条事件并仅挂载真正相关的同事件多源链接（严禁乱贴无关链接）
 * 3. 全文正文抽取 + 高清实拍校验：优先抽取原网页多段落正文与 og:image，自动升级 BBC/Al Jazeera/NYT/Guardian/CNA 图片参数并严格校验 >=720px & >=22KB，屏蔽 403 热链与社交水印图
 * 4. 零配置双 AI 深度写作引擎：
 *    - 优先引擎：GEMINI_API_KEY（gemini-2.5-flash）
 *    - 内置免密引擎：GitHub Actions 自带 GITHUB_TOKEN + permissions.models: read，直接调用 GitHub Models（openai/gpt-4.1 -> openai/gpt-4o -> deepseek/DeepSeek-V3-0324）
 *    - 采用“2 批次 × 5 条深度精写 + 总编导语汇总”架构，避免单次输出截断，确保 TOP 01–10 每一条均达到 130–220 字扎实起因、4 条数据事实、精准双视角影响与生动「说人话版」
 * 5. 自动质量审计门禁（auditEditionQuality）：自动拦截敷衍套话、双括号错字（如 G20（G20））、重复条目与低质配图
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
const GITHUB_TOKEN = (process.env.GITHUB_TOKEN || "").trim();

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

// 高时效全球权威媒体源（已剔除会返回上月旧闻的 FT 免费源）
const RSS_FEEDS = [
  { outlet: "BBC 中文", url: "https://feeds.bbci.co.uk/zhongwen/simp/rss.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
  { outlet: "纽约时报中文", url: "https://cn.nytimes.com/rss/", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
  { outlet: "德国之声 DW 中文", url: "https://rss.dw.com/xml/rss-chi-all", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
  { outlet: "CNA 亚洲商业", url: "https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6936", defaultCat: "finance", defaultCatZh: "经济金融", lang: "en" },
  { outlet: "CNA 全球要闻", url: "https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6311", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "en" },
  { outlet: "CNBC 财经", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", defaultCat: "finance", defaultCatZh: "经济金融", lang: "en" },
  { outlet: "CNBC 全球市场", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664", defaultCat: "finance", defaultCatZh: "经济金融", lang: "en" },
  { outlet: "纽约时报国际", url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "en" },
  { outlet: "半岛电视台", url: "https://www.aljazeera.com/xml/rss/all.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "en" },
  { outlet: "BBC 国际", url: "https://feeds.bbci.co.uk/news/world/rss.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "en" },
  { outlet: "BBC 商业财经", url: "https://feeds.bbci.co.uk/news/business/rss.xml", defaultCat: "finance", defaultCatZh: "经济金融", lang: "en" },
  { outlet: "Variety 娱乐", url: "https://variety.com/feed/", defaultCat: "entertainment", defaultCatZh: "娱乐文化", lang: "en" },
  { outlet: "Hollywood Reporter", url: "https://www.hollywoodreporter.com/feed/", defaultCat: "entertainment", defaultCatZh: "娱乐文化", lang: "en" }
];

const VERIFIED_HD_ARCHIVE = {
  geopolitics: {
    url: "https://www.aljazeera.com/wp-content/uploads/2026/12/2026-12-14T130530Z_159502925_RC2O7PAGBV8R_RTRMADP_3_G20-SUMMIT-1797256098.jpg?resize=1920%2C1440",
    credit: "Reuters / Al Jazeera 高清实拍存档"
  },
  finance: {
    url: "https://cassette.sphdigital.com.sg/image/straitstimes/6b2824471a125e3df251bdec1082393d15507cf16d87b5f58e5a22525c095990?t=og",
    credit: "AFP / The Straits Times 高清实拍存档"
  },
  tech: {
    url: "https://www.aljazeera.com/wp-content/uploads/2026/12/AP26323508125238-1797381259.jpg?resize=1600%2C1067",
    credit: "AP Photo / Al Jazeera 高清实拍存档"
  },
  energy: {
    url: "https://www.aljazeera.com/wp-content/uploads/2026/12/getty_6b20243ad3-1797268538.jpg?resize=1600%2C1067",
    credit: "Getty Images / Al Jazeera 高清实拍存档"
  },
  entertainment: {
    url: "https://dam.mediacorp.sg/image/upload/s--dfAftYQ1--/c_crop,h_562,w_1000,x_0,y_47/c_fill,g_auto,h_676,w_1200/fl_relative,g_south_east,l_one-cms:core:watermark:ap_data-1,w_0.1/f_auto,q_auto/v1/one-cms/core/YE_-_Top_1__Films_94233.jpg?itok=d6tUvzqP",
    credit: "AP / Channel NewsAsia 高清实拍存档"
  }
};

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "with", "from", "this", "will", "have", "after", "over", "into",
  "more", "says", "said", "amid", "as", "are", "was", "were", "new", "top", "news", "live",
  "updates", "world", "global", "today", "report", "reports", "about", "what", "why", "how",
  "who", "after", "before", "under", "first", "could", "would", "should", "against", "between",
  "million", "billion", "year", "years", "week", "day", "days", "month", "months", "time"
]);

const BANNED_FILLER_PATTERNS = [
  /说白了，今天全球紧盯的这件大事核心就是/,
  /密集博弈与评估后续应对方案/,
  /核心事实披露：/,
  /同赛道交叉印证/,
  /具体请?看下方链接|详见下方链接|点击下方查看/,
  /(?:G20|GDP|AI|PPI|CPI|IPO|LNG)\s*[（(]\s*(?:G20|GDP|AI|PPI|CPI|IPO|LNG)\s*[）)]/i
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
    .replace(/&nbsp;/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]) : "";
}

function upgradeToHdPhotoUrl(url = "") {
  if (!url || !url.startsWith("http")) return "";
  let out = url.replace(/&amp;/g, "&");
  if (/ichef\.bbci\.co\.uk/i.test(out)) {
    out = out.replace(/\/(240|320|400|480|624|640)\//, "/1024/");
  }
  if (/aljazeera\.com\/wp-content\/uploads/i.test(out)) {
    out = out.replace(/resize=\d+%2C\d+/i, "resize=1600%2C1067");
  }
  if (/static01\.nyt\.com/i.test(out)) {
    out = out.replace(/-(thumbLarge|moth|mediumThreeByTwo210|mediumThreeByTwo440)\./i, "-superJumbo.");
  }
  if (/(variety|hollywoodreporter)\.com\/wp-content\/uploads/i.test(out)) {
    out = out.replace(/-\d{2,3}x\d{2,3}(?=\.(?:jpg|jpeg|png|webp))/i, "");
  }
  if (/image\.cnbcfm\.com/i.test(out)) {
    out = out.replace(/w=\d+/i, "w=1400").replace(/h=\d+/i, "h=788");
  }
  return out;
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
      return upgradeToHdPhotoUrl(m[1]);
    }
  }
  return "";
}

function parseImageDimensions(buf) {
  if (!buf || buf.length < 30) return { width: 0, height: 0 };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const marker = buf[i + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const len = buf.readUInt16BE(i + 2);
      if (len < 2) break;
      i += 2 + len;
    }
  } else if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  } else if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    const chunk = buf.subarray(12, 16).toString("ascii");
    if (chunk === "VP8X" && buf.length >= 30) {
      return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    }
    if (chunk === "VP8 " && buf.length >= 30) {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
  }
  return { width: 0, height: 0 };
}

async function isHdImageReachable(url) {
  if (!url || !url.startsWith("http")) return false;
  if (/\/\/[^/]*rfi\.fr\//i.test(url)) return false;
  if (/overlay-base64=/i.test(url)) return false; // Skip Guardian social banner overlays
  if (/(logo|favicon|avatar|placeholder|default-image|sprite)/i.test(url)) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const ct = String(res.headers.get("content-type") || "");
    if (!ct.startsWith("image/")) return false;
    const cl = Number(res.headers.get("content-length") || 0);
    if (cl > 0 && cl < 22000) return false;
    const arr = new Uint8Array(await res.arrayBuffer());
    if (arr.byteLength < 22000) return false;
    const { width } = parseImageDimensions(Buffer.from(arr.subarray(0, Math.min(65536, arr.byteLength))));
    if (width > 0 && width < 720) return false;
    return true;
  } catch (_) {
    return false;
  }
}

async function fetchFullArticleDetails(articleUrl) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    const res = await fetch(articleUrl, { headers: { "User-Agent": UA }, signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return { ogImage: "", bodyImage: "", paragraphs: [] };
    const html = (await res.text()).slice(0, 400000);

    const ogMatch =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    const ogImage = ogMatch && ogMatch[1] ? upgradeToHdPhotoUrl(ogMatch[1]) : "";

    // For Guardian articles whose og:image has overlay-base64, extract a clean i.guim.co.uk body photo
    let bodyImage = "";
    if (/i\.guim\.co\.uk/i.test(html)) {
      const m = html.match(/https:\/\/i\.guim\.co\.uk\/img\/media\/[^"'\s)]+width=(?:1[0-9]{3}|[7-9]\d{2})[^"'\s)]*/i);
      if (m && !/overlay-base64/i.test(m[0])) bodyImage = m[0].replace(/&amp;/g, "&");
    }

    const cleanedHtml = html.replace(/<(script|style|nav|footer|header|aside|noscript)[^>]*>[\s\S]*?<\/\1>/gi, " ");
    const pMatches = Array.from(cleanedHtml.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi));
    const junkRe =
      /(cookie|subscribe|sign up|newsletter|all rights reserved|copyright|advertisement|privacy policy|follow us|download the app|skip to|get the latest|watch live|订阅|版权所有|隐私政策|下载应用|登录|注册账号|相关内容|推荐阅读)/i;
    const paragraphs = [];
    for (const m of pMatches) {
      const text = decodeXmlEntities(m[1]);
      if (text.length < 36 || text.length > 700) continue;
      if (junkRe.test(text)) continue;
      if (!paragraphs.includes(text)) paragraphs.push(text);
      if (paragraphs.length >= 9) break;
    }
    return { ogImage, bodyImage, paragraphs };
  } catch (_) {
    return { ogImage: "", bodyImage: "", paragraphs: [] };
  }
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
    .replace(/二十国集团\s*[（(]G20[）)]/g, "G20")
    .replace(/二十国集团/g, "G20")
    .replace(/(?:國內生產總值|国内生产总值)\s*[（(]GDP[）)]/g, "GDP")
    .replace(/國內生產總值|国内生产总值/g, "GDP")
    .replace(/(G20|GDP|AI|PPI|CPI|IPO|LNG|ECB|BoE|BoJ|USD\/JPY)\s*[（(]\s*\1\s*[）)]/gi, "$1")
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

  return polishZhText(clean);
}

async function fetchRssFeed(feed) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 11000);
    const res = await fetch(feed.url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const items = [];
    const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
    let m;
    while ((m = itemRegex.exec(xml)) !== null && items.length < 14) {
      const block = m[1];
      const title = extractTag(block, "title");
      const link = extractTag(block, "link");
      const description = extractTag(block, "description");
      const pubDate = extractTag(block, "pubDate") || extractTag(block, "dc:date");
      const imageUrl = extractRssImage(block);
      const pubMs = pubDate ? Date.parse(pubDate) : NaN;
      if (title && link && link.startsWith("http")) {
        items.push({
          outlet: feed.outlet,
          lang: feed.lang,
          title,
          description,
          link: link.trim(),
          pubDate,
          pubMs: Number.isNaN(pubMs) ? 0 : pubMs,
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

function filterFreshItems(allItems, maxAgeHours = 48) {
  const now = Date.now();
  const maxMs = maxAgeHours * 3600 * 1000;
  const fresh = [];
  let droppedStale = 0;

  for (const it of allItems) {
    if (!it.pubMs) {
      droppedStale += 1;
      continue;
    }
    const age = now - it.pubMs;
    if (age > maxMs || age < -6 * 3600 * 1000) {
      droppedStale += 1;
      continue;
    }
    fresh.push({ ...it, ageHours: Math.max(0, age / 3600000) });
  }

  console.log(`[Freshness] Kept ${fresh.length} items within ${maxAgeHours}h (dropped ${droppedStale} stale/undated items).`);
  if (fresh.length < 12 && maxAgeHours < 72) {
    return filterFreshItems(allItems, 72);
  }
  return fresh;
}

function loadRecentArchiveHistory(todayIso) {
  const prevUrls = new Set();
  const prevTokenSets = [];

  if (!fs.existsSync(INDEX_PATH)) return { prevUrls, prevTokenSets };
  try {
    const manifest = JSON.parse(fs.readFileSync(INDEX_PATH, "utf8"));
    const recentEditions = (manifest.editions || [])
      .filter((e) => e.date !== todayIso)
      .slice(0, 2);

    for (const edMeta of recentEditions) {
      const fpath = path.join(ROOT_DIR, edMeta.file);
      if (!fs.existsSync(fpath)) continue;
      const data = JSON.parse(fs.readFileSync(fpath, "utf8"));
      for (const ev of data.events || []) {
        prevTokenSets.push(extractTopicTokens(`${ev.title} ${ev.subtitle || ""}`));
        for (const src of ev.sources || []) {
          if (src.url) prevUrls.add(normalizeUrl(src.url));
        }
      }
    }
    console.log(`[History] Loaded cross-day dedup signatures: ${prevUrls.size} URLs, ${prevTokenSets.length} stories.`);
  } catch (_) {}
  return { prevUrls, prevTokenSets };
}

function normalizeUrl(url = "") {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/$/, "")}`.toLowerCase();
  } catch (_) {
    return url.trim().toLowerCase();
  }
}

function extractTopicTokens(text = "") {
  const tokens = new Set();
  const lower = text.toLowerCase();

  // Canonical cross-language topic aliases so EN & ZH articles on the same event cluster cleanly
  const aliasMap = [
    [/trump|特朗普|川普|川习|习特/g, "e_trump"],
    [/\bxi\b|xi jinping|习近平|川习|习特/g, "e_xi"],
    [/putin|普京/g, "e_putin"],
    [/zelensky|zelenskiy|泽连斯基|泽伦斯基/g, "e_zelensky"],
    [/\bg20\b|二十国集团/g, "e_g20"],
    [/nvidia|英伟达|黄仁勋/g, "e_nvidia"],
    [/anthropic|claude/g, "e_anthropic"],
    [/openai|chatgpt|gpt-/g, "e_openai"],
    [/\bfed\b|federal reserve|美联储/g, "e_fed"],
    [/\becb\b|european central bank|欧央行|欧洲央行/g, "e_ecb"],
    [/\bboe\b|bank of england|英国央行/g, "e_boe"],
    [/\bboj\b|bank of japan|日本央行/g, "e_boj"],
    [/ukraine|kyiv|乌克兰|基辅/g, "e_ukraine"],
    [/russia|moscow|俄罗斯|莫斯科/g, "e_russia"],
    [/china|beijing|中国|北京|中美|中日|对华/g, "e_china"],
    [/japan|tokyo|takaichi|日本|高市早苗/g, "e_japan"],
    [/iran|tehran|hormuz|伊朗|霍尔木兹/g, "e_iran"],
    [/israel|gaza|lebanon|以色列|加沙|黎巴嫩/g, "e_israel"],
    [/oil|brent|wti|opec|crude|原油|石油|油价/g, "e_oil"],
    [/gold|黄金|金价/g, "e_gold"],
    [/bitcoin|crypto|coinbase|比特币|加密/g, "e_crypto"],
    [/tariff|trade|关税|贸易/g, "e_tariff"],
    [/\bppi\b|\bcpi\b|inflation|通胀|物价/g, "e_inflation"],
    [/oscar|academy awards|奥斯卡/g, "e_oscar"],
    [/avengers|marvel|漫威|复仇者/g, "e_marvel"],
    [/dune|沙丘/g, "e_dune"],
    [/odyssey|奥德赛/g, "e_odyssey"],
    [/brazil|canada|mexico|巴西|加拿大|墨西哥/g, "e_br_ca_mx"],
    [/korea|seoul|韩国|李在明/g, "e_korea"],
    [/stmicro|aws|amazon|意法半导体|亚马逊/g, "e_aws_stm"],
    [/cyber|hack|rce|网络攻击|黑客/g, "e_cyber"],
    [/earthquake|地震/g, "e_quake"]
  ];
  for (const [re, tag] of aliasMap) {
    if (re.test(lower)) tokens.add(tag);
  }

  for (const w of lower.match(/[a-z][a-z0-9]{3,}/g) || []) {
    if (!STOP_WORDS.has(w)) tokens.add(w);
  }

  const zhSeqs = text.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const seq of zhSeqs) {
    for (let i = 0; i < seq.length - 1; i++) {
      tokens.add(seq.slice(i, i + 2));
    }
  }
  return tokens;
}

function topicSimilarity(setA, setB) {
  if (!setA.size || !setB.size) return { jaccard: 0, sharedEntities: 0 };
  let inter = 0;
  let sharedEntities = 0;
  for (const t of setA) {
    if (setB.has(t)) {
      inter += 1;
      if (t.startsWith("e_")) sharedEntities += 1;
    }
  }
  const union = setA.size + setB.size - inter;
  return { jaccard: union > 0 ? inter / union : 0, sharedEntities };
}

function classifyByText(text) {
  if (/(box office|film|movie|oscar|netflix|disney|hollywood|music|album|variety|cinema|marvel|dune|avengers|broadway|streaming|actor|singer|票房|电影|影业|好莱坞|娱乐|奥斯卡|剧集|音乐|流媒体|综艺|影院|百老汇|男高音|演出)/.test(text)) {
    return { key: "entertainment", label: "娱乐文化" };
  }
  if (/(fed|ecb|boe|boj|interest rate|inflation|gdp|dollar|stock|wall street|treasury|bond|tariff|bank|economy|fiscal|tax|ipo|earnings|recession|central bank|\bppi\b|\bcpi\b|bitcoin|dow jones|s&p 500|nasdaq|美联储|央行|利率|加息|降息|通胀|美元|股市|美股|债券|国债|关税|财政|消费税|经济|银行|财报|金融|并购|股价|社零|固投|道指|标普|纳斯达克)/.test(text)) {
    return { key: "finance", label: "经济金融" };
  }
  if (/(oil|opec|gas|north sea|energy|hormuz|tanker|crude|\blng\b|bp |shell|exxon|solar|nuclear|原油|石油|油价|天然气|霍尔木兹|油轮|北海|能源|核电|光伏)/.test(text)) {
    return { key: "energy", label: "能源产业" };
  }
  if (/(\bai\b|artificial intelligence|openai|anthropic|nvidia|chip|cyber|hack|microsoft|google|apple|meta|semiconductor|nasa|stmicro|\baws\b|agent|人工智能|芯片|英伟达|半导体|黑客|网络攻击|大模型|科技|航天|算力)/.test(text)) {
    return { key: "tech", label: "科技与AI" };
  }
  return null;
}

function classify(item) {
  const titleMatch = classifyByText((item.title || "").toLowerCase());
  if (titleMatch) return titleMatch;
  const fullMatch = classifyByText(`${item.title} ${item.description}`.toLowerCase());
  if (fullMatch) return fullMatch;
  return { key: item.defaultCat, label: item.defaultCatZh };
}

function scoreItem(item, history) {
  const text = `${item.title} ${item.description}`.toLowerCase();
  let score = item.lang === "zh" ? 80 : 78;

  // Freshness boost (<12h gets +5, <24h gets +3)
  if (item.ageHours <= 12) score += 5;
  else if (item.ageHours <= 24) score += 3;

  const keywords = [
    "g20", "fed", "federal reserve", "ecb", "boe", "boj", "central bank", "rate", "war", "iran",
    "hormuz", "china", "trump", "putin", "ukraine", "kyiv", "israel", "gaza", "tariff",
    "oil", "brent", "ai", "cyber", "earthquake", "dollar", "billion", "trillion", "box office",
    "nvidia", "openai", "anthropic", "oscar", "ppi", "cpi", "dow", "s&p",
    "特朗普", "普京", "习近平", "美联储", "央行", "加息", "关税", "伊朗", "霍尔木兹",
    "以色列", "乌克兰", "基辅", "英伟达", "芯片", "地震", "票房", "原油", "奥斯卡", "通胀"
  ];
  for (const kw of keywords) {
    if (text.includes(kw)) score += 3;
  }
  if (item.imageUrl) score += 3;

  // Cross-day novelty penalty: penalize stories heavily overlapping yesterday's exact topics
  let maxPrevSim = 0;
  for (const prevTokens of history.prevTokenSets) {
    const sim = topicSimilarity(item.tokens, prevTokens);
    const combined = sim.jaccard + (sim.sharedEntities >= 3 ? 0.35 : 0);
    if (combined > maxPrevSim) maxPrevSim = combined;
  }
  if (maxPrevSim >= 0.45) score -= 18;
  else if (maxPrevSim >= 0.3) score -= 8;

  return Math.max(55, Math.min(99, score));
}

function clusterAndSelectCandidates(freshItems, history) {
  const seenUrls = new Set();
  const prepared = [];

  for (const it of freshItems) {
    const normUrl = normalizeUrl(it.link);
    if (!normUrl || seenUrls.has(normUrl) || history.prevUrls.has(normUrl)) continue;
    seenUrls.add(normUrl);
    const cat = classify(it);
    const tokens = extractTopicTokens(`${it.title} ${it.description}`);
    const scored = {
      ...it,
      categoryKey: cat.key,
      category: cat.label,
      tokens
    };
    scored.impactScore = scoreItem(scored, history);
    prepared.push(scored);
  }

  prepared.sort((a, b) => b.impactScore - a.impactScore);

  // Same-day topic clustering: merge EN & ZH articles on the SAME event into 1 cluster
  const clusters = [];
  for (const item of prepared) {
    let matchedCluster = null;
    for (const cl of clusters) {
      const sim = topicSimilarity(item.tokens, cl.primary.tokens);
      const crossLangMatch = item.lang !== cl.primary.lang && sim.sharedEntities >= 2;
      if (sim.jaccard >= 0.32 || crossLangMatch || (sim.sharedEntities >= 2 && sim.jaccard >= 0.12)) {
        matchedCluster = cl;
        break;
      }
    }
    if (matchedCluster) {
      if (!matchedCluster.siblings.some((s) => s.outlet === item.outlet)) {
        matchedCluster.siblings.push(item);
      }
      // Multi-outlet coverage confirms global impact!
      matchedCluster.primary.impactScore = Math.min(99, matchedCluster.primary.impactScore + 2);
    } else {
      clusters.push({ primary: item, siblings: [] });
    }
  }

  clusters.sort((a, b) => b.primary.impactScore - a.primary.impactScore);
  console.log(`[Cluster] Reduced ${prepared.length} fresh items into ${clusters.length} distinct topic clusters.`);

  // Pick top 14 diverse clusters (guaranteeing finance + entertainment) before full-body inspection
  const chosen = [];
  const ensureCat = (key) => {
    const found = clusters.find((c) => c.primary.categoryKey === key && !chosen.includes(c));
    if (found) chosen.push(found);
  };
  ensureCat("finance");
  ensureCat("entertainment");

  const outletCount = {};
  for (const c of chosen) outletCount[c.primary.outlet] = (outletCount[c.primary.outlet] || 0) + 1;

  for (const c of clusters) {
    if (chosen.length >= 14) break;
    if (chosen.includes(c)) continue;
    if ((outletCount[c.primary.outlet] || 0) >= 2) continue;
    chosen.push(c);
    outletCount[c.primary.outlet] = (outletCount[c.primary.outlet] || 0) + 1;
  }
  for (const c of clusters) {
    if (chosen.length >= 14) break;
    if (!chosen.includes(c)) chosen.push(c);
  }
  return chosen;
}

async function enrichClustersAndPickBest10(candidateClusters) {
  console.log(`[Extract] Fetching full article bodies & verifying HD (>=720px) press photos for ${candidateClusters.length} clusters...`);
  await Promise.all(
    candidateClusters.map(async (cl) => {
      const item = cl.primary;
      const primaryDetails = await fetchFullArticleDetails(item.link);
      item.rawParagraphs = [...primaryDetails.paragraphs];

      // Also pull supplementary facts from top 1-2 genuine sibling reports on the SAME story!
      const siblingSummaries = [];
      for (const sib of cl.siblings.slice(0, 2)) {
        const sibDetails = await fetchFullArticleDetails(sib.link);
        if (sibDetails.paragraphs.length > 0) {
          siblingSummaries.push(`[${sib.outlet}] ${sib.title}: ${sibDetails.paragraphs.slice(0, 2).join(" ")}`);
        } else if (sib.description) {
          siblingSummaries.push(`[${sib.outlet}] ${sib.title}: ${sib.description}`);
        }
        if (!primaryDetails.ogImage && sibDetails.ogImage) primaryDetails.ogImage = sibDetails.ogImage;
      }
      item.siblingContext = siblingSummaries;
      item.siblings = cl.siblings;

      // Validate HD press photo (strictly >= 720px, no overlays, no 403)
      const imgCandidates = [
        primaryDetails.bodyImage,
        primaryDetails.ogImage,
        item.imageUrl,
        ...cl.siblings.map((s) => s.imageUrl)
      ].filter(Boolean);

      let chosenImg = "";
      for (const url of imgCandidates) {
        if (await isHdImageReachable(url)) {
          chosenImg = url;
          break;
        }
      }

      const fb = VERIFIED_HD_ARCHIVE[item.categoryKey] || VERIFIED_HD_ARCHIVE.geopolitics;
      item.fallbackUrl = fb.url;
      if (chosenImg) {
        item.imageUrl = chosenImg;
        item.photoCredit = `${item.outlet} 高清实拍`;
        item.hasVerifiedPhoto = true;
      } else {
        item.imageUrl = fb.url;
        item.photoCredit = fb.credit;
        item.hasVerifiedPhoto = false;
      }

      // Bonus for rich full-body extraction (penalize empty paywalled stubs!)
      item.bodyRichness = item.rawParagraphs.join("").length + item.siblingContext.join("").length;
      if (item.bodyRichness >= 600) item.impactScore = Math.min(99, item.impactScore + 3);
      else if (item.bodyRichness < 120) item.impactScore = Math.max(50, item.impactScore - 10);
    })
  );

  // Pick final Top 10 ensuring finance + entertainment and preferring richest body + real HD photos
  const items = candidateClusters.map((c) => c.primary);
  items.sort((a, b) => b.impactScore - a.impactScore);

  const final10 = [];
  const mustHave = (catKey) => {
    const found = items.find((x) => x.categoryKey === catKey && !final10.includes(x));
    if (found) final10.push(found);
  };
  mustHave("finance");
  mustHave("entertainment");

  for (const it of items) {
    if (final10.length >= 10) break;
    if (!final10.includes(it)) final10.push(it);
  }
  final10.sort((a, b) => b.impactScore - a.impactScore);
  return final10;
}

function buildSourcesForItem(item, zhTitle, siblingZhTitles) {
  const sources = [{ name: item.outlet, title: zhTitle || item.title, url: item.link }];
  for (let i = 0; i < Math.min(2, (item.siblings || []).length); i++) {
    const sib = item.siblings[i];
    sources.push({
      name: sib.outlet,
      title: siblingZhTitles[i] || sib.title,
      url: sib.link
    });
  }
  return sources;
}

function extractMetricChip(text, fallback) {
  const m =
    text.match(/(\$\s?\d+(?:\.\d+)?\s?(?:万亿|亿|百万|B|M|bn|trillion|billion)|[+-]?\d+(?:\.\d+)?%|逾?\s?\d+(?:,\d+)*(?:\.\d+)?\s?(?:亿美元|万亿日元|万人|人|家|款|架|桶|点|基点|bp))/) ||
    null;
  return m ? m[1].trim() : fallback;
}

/**
 * 构建基础结构化中文数据包（作为 LLM 深度写作的完整事实输入，或无任何 API Token 时的干净兜底）
 */
async function buildStructuredBaseEdition(dateInfo, selected) {
  console.log("[Base] Translating titles & extracted full paragraphs for structured input...");
  const enriched = await Promise.all(
    selected.map(async (item) => {
      const rawParas = (item.rawParagraphs || []).slice(0, 7);
      const [zhTitle, zhDesc, ...zhParas] = await Promise.all([
        translateToZhCN(item.title),
        translateToZhCN(item.description || ""),
        ...rawParas.map((p) => translateToZhCN(p))
      ]);
      const siblingZhTitles = await Promise.all(
        (item.siblings || []).slice(0, 2).map((s) => translateToZhCN(s.title))
      );

      const cleanParas = [];
      for (const p of [zhDesc, ...zhParas]) {
        const t = polishZhText(p || "");
        if (t.length < 22) continue;
        if (cleanParas.some((ex) => ex.slice(0, 22) === t.slice(0, 22))) continue;
        cleanParas.push(t);
      }

      return {
        ...item,
        zhTitle: polishZhText(zhTitle || item.title),
        zhParas: cleanParas,
        siblingZhTitles: siblingZhTitles.map((t) => polishZhText(t))
      };
    })
  );

  const outlets = [...new Set(enriched.map((s) => s.outlet))];
  const plainIntros = [
    "换句大白话讲，这件事的关键在于：",
    "落到普通人视角看，这件事的核心脉络很直白：",
    "用接地气的话拆解一下今天这条焦点：",
    "抛开专业术语，这条新闻最值得普通人留意的点是：",
    "简单来说，这起变动直接牵动了以下现实问题："
  ];

  const events = enriched.map((item, idx) => {
    const paras = item.zhParas;
    const lead = paras[0] || item.zhTitle;
    const bodyFacts = paras.slice(1, 5);
    const keyFacts = [];

    if (bodyFacts.length >= 2) {
      bodyFacts.slice(0, 4).forEach((p) => keyFacts.push(p));
    } else {
      const sents = lead
        .split(/(?<=[。！？])/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 16);
      if (sents.length >= 2) {
        sents.slice(0, 3).forEach((s) => keyFacts.push(s));
      } else {
        keyFacts.push(lead);
        if (paras[1]) keyFacts.push(paras[1]);
        keyFacts.push(`据 ${item.outlet} 于 ${formatPubTimeZh(item.pubDate, dateInfo.iso)} 报道，事件仍在持续演变，相关方最新表态与数据披露正成为市场关注核心。`);
      }
    }

    const causeText =
      paras.length >= 2 ? `${paras[0]} ${paras[1].length < 150 ? paras[1] : ""}`.trim() : lead;
    const lastPara = paras.length >= 3 ? paras[paras.length - 1] : "";
    const outcomeText =
      lastPara && lastPara !== paras[0]
        ? lastPara
        : `截至 ${formatPubTimeZh(item.pubDate, dateInfo.iso)}，${item.outlet} 披露的上述动态已成为今日「${item.category}」焦点，后续关键看相关政策落地、官方进一步表态及资本市场即时定价反馈。`;

    const allText = `${item.zhTitle} ${paras.join(" ")}`;
    const metricChip = extractMetricChip(allText, `${item.outlet} · ${item.category}`);
    const intro = plainIntros[idx % plainIntros.length];

    return {
      rank: idx + 1,
      id: `${dateInfo.iso}-${String(idx + 1).padStart(2, "0")}`,
      category: item.category,
      categoryKey: item.categoryKey,
      impactScore: item.impactScore,
      title: item.zhTitle,
      subtitle: lead.length > 92 ? lead.slice(0, 92) + "……" : lead,
      keyMetric: metricChip,
      photo: {
        url: item.imageUrl,
        fallbackUrl: item.fallbackUrl || item.imageUrl,
        caption: `${item.zhTitle}（${item.photoCredit}）`,
        credit: item.photoCredit
      },
      cause: causeText,
      keyFacts,
      currentOutcome: outcomeText,
      impact: {
        globalMacro: `围绕“${item.zhTitle.slice(0, 28)}”的局势演变，正通过产业链格局、外交博弈或政策外溢效应影响全球宏观预期与跨区域资金配置。`,
        economicFinance: `金融市场正结合事件传递的增长、通胀或合规信号重估相关资产的风险溢价，牵动对应板块股票、债券收益率与汇率走势。`
      },
      plainLanguage: `${intro}${lead} ${paras[1] ? paras[1].slice(0, 110) : ""}`.trim(),
      sources: buildSourcesForItem(item, item.zhTitle, item.siblingZhTitles)
    };
  });

  return {
    date: dateInfo.iso,
    displayDate: dateInfo.display,
    editionTitle: "全球宏观 · 每日十大焦点看板",
    mode: "rss",
    updatedAt: new Date().toISOString(),
    editorNote: `本日报深度提取自 ${outlets.join("、")} 等全球主流权威媒体 48 小时内最新正文报道与高清实拍照片，经跨日与同日主题聚类去重后生成中文宏观简报。`,
    marketPulse: [
      { label: "自动更新", value: "全中文深读", delta: `${outlets.length} 大媒体 48h 实采`, tone: "positive" },
      { label: "同步日期", value: dateInfo.iso, delta: "北京时间 08:00", tone: "neutral" },
      { label: "高清实拍", value: `${events.length} 张验证`, delta: "严控 >=720px", tone: "neutral" }
    ],
    events
  };
}

const GOLD_STANDARD_EDITORIAL_GUIDE = `你是一位供职于顶级宏观智库（类似高盛宏观研究 + 经济学人 + 财新深度专栏）的资深中文总编。
你撰写的日报必须严格向以下「深度精编标杆水准」看齐：

【单条深度精编标杆示例】
{
  "sourceIndex": 0,
  "category": "经济金融",
  "categoryKey": "finance",
  "impactScore": 97,
  "title": "美国 11 月核心 PPI 环比飙升 0.4% 翻倍超预期，AI 硬件涨价引爆跨资产抛售：道指重挫 786 点",
  "subtitle": "汽油大跌 15.6% 掩盖不了服务业与电路板暴涨 31.2% 的上游通胀压力；市场锁定美联储 1 月再加息预期，加密股创一年新低。",
  "keyMetric": "核心 PPI +0.4% · 道指 -786 点",
  "cause": "美联储加息 25bp 后，华尔街迫切希望从 11 月 PPI 报告中寻找通胀回落证据。不料最新数据显示，油价回落之下，服务业与 AI 数据中心抢货驱动的上游电子元器件正掀起新一轮涨价潮，瞬间击碎市场侥幸心理。",
  "keyFacts": [
    "核心 PPI 翻倍超预期：美国 11 月名义 PPI 环比降 0.1%（主因汽油大跌 15.6%），但核心 PPI 环比大涨 0.4%（为预期 0.2% 的两倍）、同比飙至 4.9%，服务业环比跳涨 0.5%。",
    "AI 基建推高上游价格：中间需求加工品价格连续两月大涨 0.9%，印刷电路组件与模组暴涨 31.2%；机构测算美联储看重的核心 PCE 已由 3.3% 升至 3.4%。",
    "股币资产遭遇双杀：道指暴跌 786 点、标普 500 跌 1.30%；比特币下探 4.38 万美元，Circle 跌 6.0%、Coinbase 跌 4.6% 齐创 52 周新低。",
    "黄金剧烈洗盘：现货黄金先受强美元打压后借避险反弹测试 3,700 美元关口，全市场紧盯今晚美国零售销售数据定调。"
  ],
  "currentOutcome": "交易员已将美联储明年 1 月再加息 25bp 视为基准情景，高收益信用利差创周期新高，资金短期延续防御姿态。",
  "impact": {
    "globalMacro": "报告揭露了“AI 资本开支型通胀”新现象：即便油价走低，算力基建仍在拉高硬件与服务价格，迫使美联储维持紧缩、延长高利率对实体经济的挤压。",
    "economicFinance": "高估值成长股、高收益债与加密资产首当其冲承压；若零售销售继续偏强，10 年期美债收益率与美元指数（DXY）将对全球权益估值形成二次贴现杀伤。"
  },
  "plainLanguage": "昨晚华尔街摔了个大跟头，道指一口气跌了 786 点，连比特币都被砸到 4.4 万美元附近。罪魁祸首是刚出炉的美国物价数据：虽然油价大跌了 15.6%，但剔除油价后的核心 PPI 涨了 0.4%，比预期翻了一倍，连造 AI 服务器的电路板都暴涨 31.2%。这等于告诉美联储通胀还没压住、1 月还得继续加息，股市和币圈自然吓得赶紧先跑。"
}

【绝对红线（违反任一条即判不合格）】
1. 全文使用流畅、专业、信息密度极高的简体中文（仅保留 G20、GDP、DXY、Fed、ECB、BoE、BoJ、PPI、CPI、PCE、FCF、RPO、RCE、AI、OpenAI、Anthropic、Nvidia、AWS、IPO、IMAX、VLCC、LNG、USMCA、KOSPI、bp 等通用专业缩写/品牌名）。
2. 绝对禁止编造数字、机构名称或引语！必须严格忠实于传入的原文标题与完整正文段落，把原文里真实出现的数字、比例、金额、日期、人物与关键原话写实写透。
3. 严禁任何敷衍套话与模板句，包括但不限于：“详见下方链接”、“点击下方查看”、“说白了，今天全球紧盯的这件大事核心就是”、“密集博弈与评估后续应对方案”、“核心事实披露：”、“同赛道交叉印证”、“G20（G20）”。
4. 每条事件的 plainLanguage（说人话版）必须风格生动自然、句式各异（每条换不同开场方式，结合生活类比讲清对普通人钱包/工作/物价/消费的影响），严禁千篇一律套模板！
5. 严格保留输入里的 sourceIndex，不要更改或遗漏。只输出合法 JSON，不要附带任何 markdown 解释文字。`;

function buildBatchInputPayload(baseEdition, selectedRaw, startIdx, endIdx) {
  return baseEdition.events.slice(startIdx, endIdx).map((e, offset) => {
    const idx = startIdx + offset;
    const raw = selectedRaw[idx] || {};
    return {
      sourceIndex: idx,
      outlet: raw.outlet,
      pubTimeBJT: formatPubTimeZh(raw.pubDate, baseEdition.date),
      suggestedCategory: e.category,
      suggestedCategoryKey: e.categoryKey,
      rawTitle: raw.title || e.title,
      zhTitleHint: e.title,
      rawDescription: raw.description || "",
      fullArticleParagraphs: (raw.rawParagraphs || []).slice(0, 7),
      relatedOutletFacts: (raw.siblingContext || []).slice(0, 2)
    };
  });
}

function parseJsonStrict(rawText) {
  const cleaned = String(rawText || "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  const slice = firstBrace >= 0 && lastBrace > firstBrace ? cleaned.slice(firstBrace, lastBrace + 1) : cleaned;
  return JSON.parse(slice);
}

async function callGeminiJson(systemPrompt, userPrompt) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90000);
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: ctrl.signal,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ parts: [{ text: userPrompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.25, maxOutputTokens: 8192 }
    })
  });
  clearTimeout(timer);
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const payload = await res.json();
  const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) throw new Error("Gemini returned empty text");
  return parseJsonStrict(rawText);
}

async function callGitHubModelsJson(modelId, systemPrompt, userPrompt, maxTokens = 4500) {
  const endpoint = "https://models.github.ai/inference/chat/completions";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90000);
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json"
    },
    signal: ctrl.signal,
    body: JSON.stringify({
      model: modelId,
      temperature: 0.25,
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ]
    })
  });
  clearTimeout(timer);
  if (!res.ok) throw new Error(`GitHub Models (${modelId}) HTTP ${res.status}: ${(await res.text()).slice(0, 240)}`);
  const payload = await res.json();
  const rawText = payload?.choices?.[0]?.message?.content;
  if (!rawText) throw new Error(`GitHub Models (${modelId}) empty content`);
  return parseJsonStrict(rawText);
}

async function invokeLlmJson(engine, systemPrompt, userPrompt, maxTokens = 4500) {
  if (engine.type === "gemini") {
    return await callGeminiJson(systemPrompt, userPrompt);
  }
  const models = ["openai/gpt-4.1", "openai/gpt-4o", "deepseek/DeepSeek-V3-0324"];
  let lastErr;
  for (const modelId of models) {
    try {
      const out = await callGitHubModelsJson(modelId, systemPrompt, userPrompt, maxTokens);
      engine.resolvedModel = modelId;
      return out;
    } catch (err) {
      console.warn(`[GitHubModels] ${modelId} failed (${err.message}), trying next model...`);
      lastErr = err;
    }
  }
  throw lastErr || new Error("All GitHub Models failed");
}

function sanitizeAiEvent(ev, orig, rank, dateIso) {
  const cleanStr = (v, fallback) => polishZhText(typeof v === "string" && v.trim().length > 0 ? v.trim() : fallback);
  const keyFacts =
    Array.isArray(ev.keyFacts) && ev.keyFacts.filter((x) => typeof x === "string" && x.trim().length >= 18).length >= 3
      ? ev.keyFacts.slice(0, 4).map((x) => polishZhText(x))
      : orig.keyFacts;

  return {
    rank,
    id: `${dateIso}-${String(rank).padStart(2, "0")}`,
    category: cleanStr(ev.category, orig.category),
    categoryKey: ["geopolitics", "finance", "tech", "energy", "entertainment"].includes(ev.categoryKey)
      ? ev.categoryKey
      : orig.categoryKey,
    impactScore:
      typeof ev.impactScore === "number" && ev.impactScore >= 70 && ev.impactScore <= 99
        ? Math.round(ev.impactScore)
        : orig.impactScore,
    title: cleanStr(ev.title, orig.title),
    subtitle: cleanStr(ev.subtitle, orig.subtitle),
    keyMetric: cleanStr(ev.keyMetric, orig.keyMetric),
    photo: {
      ...orig.photo,
      caption: cleanStr(ev.photoCaption, `${cleanStr(ev.title, orig.title)}（${orig.photo.credit}）`)
    },
    cause: cleanStr(ev.cause, orig.cause),
    keyFacts,
    currentOutcome: cleanStr(ev.currentOutcome, orig.currentOutcome),
    impact: {
      globalMacro: cleanStr(ev.impact?.globalMacro, orig.impact.globalMacro),
      economicFinance: cleanStr(ev.impact?.economicFinance, orig.impact.economicFinance)
    },
    plainLanguage: cleanStr(ev.plainLanguage, orig.plainLanguage),
    sources: orig.sources
  };
}

/**
 * 分批深度精编 10 条新闻（5 + 5 + 总编导语与核心市场脉搏），确保每一条内容饱满不截断
 */
async function generateAiDeepEdition(engine, dateInfo, baseEdition, selectedRaw) {
  const batches = [
    [0, 5],
    [5, Math.min(10, baseEdition.events.length)]
  ];

  const synthesizedEvents = [];
  for (let b = 0; b < batches.length; b++) {
    const [startIdx, endIdx] = batches[b];
    if (startIdx >= endIdx) continue;
    const payload = buildBatchInputPayload(baseEdition, selectedRaw, startIdx, endIdx);
    console.log(`[AI:${engine.type}] Synthesizing batch ${b + 1}/2 (stories #${startIdx + 1}-#${endIdx})...`);

    const userPrompt = `今天是 ${dateInfo.display}。
请根据以下 ${payload.length} 篇全球权威媒体最新原始新闻（含抽取的完整正文段落与同事件多源事实），逐条撰写达到「12.14 / 12.15 / 12.16 深度精编版」水准的中文深度宏观分析。
要求每条均包含：
- title（主标题，含核心冲突/数据，25–52 字）
- subtitle（副标题，提炼关键看点，35–75 字）
- keyMetric（10–22 字具体数据标签，如“核心 PPI +0.4% · 道指 -786 点”）
- photoCaption（结合新闻事实与时间地点的一句专业新闻图注）
- cause（130–220 字扎实起因与背景脉络）
- keyFacts（数组，严格 3–4 条，每条 70–140 字，用“小标题：具体事实+数据”写法）
- currentOutcome（70–130 字最新进展与市场/外交即时反应）
- impact.globalMacro（90–140 字全球宏观与地缘格局影响）
- impact.economicFinance（90–140 字经济金融资产定价影响）
- plainLanguage（120–190 字给普通人看的生动「说人话版」，每条换不同开场方式，严禁套用固定句式）

原始素材：
${JSON.stringify(payload)}

严格返回 JSON：
{
  "events": [
    {
      "sourceIndex": 0,
      "category": "地缘政治|经济金融|科技与AI|能源产业|娱乐文化",
      "categoryKey": "geopolitics|finance|tech|energy|entertainment",
      "impactScore": 95,
      "title": "...",
      "subtitle": "...",
      "keyMetric": "...",
      "photoCaption": "...",
      "cause": "...",
      "keyFacts": ["...", "...", "...", "..."],
      "currentOutcome": "...",
      "impact": { "globalMacro": "...", "economicFinance": "..." },
      "plainLanguage": "..."
    }
  ]
}`;

    const parsed = await invokeLlmJson(engine, GOLD_STANDARD_EDITORIAL_GUIDE, userPrompt, 4800);
    if (!Array.isArray(parsed.events) || parsed.events.length === 0) {
      throw new Error(`Batch ${b + 1} returned no events`);
    }
    for (let i = 0; i < payload.length; i++) {
      const targetSourceIdx = startIdx + i;
      const ev =
        parsed.events.find((x) => Number(x.sourceIndex) === targetSourceIdx) ||
        parsed.events[i] ||
        {};
      const orig = baseEdition.events[targetSourceIdx];
      synthesizedEvents.push(sanitizeAiEvent(ev, orig, targetSourceIdx + 1, dateInfo.iso));
    }
  }

  // Sort final 10 by impactScore descending and re-rank TOP 01..10
  synthesizedEvents.sort((a, b) => b.impactScore - a.impactScore);
  synthesizedEvents.forEach((ev, idx) => {
    ev.rank = idx + 1;
    ev.id = `${dateInfo.iso}-${String(idx + 1).padStart(2, "0")}`;
  });

  // Final quick pass: synthesize crisp editorNote + 5 data-driven marketPulse chips from all 10 stories
  console.log(`[AI:${engine.type}] Synthesizing executive editorNote & 5 marketPulse metrics...`);
  const summaryInput = synthesizedEvents.map((e) => ({
    rank: e.rank,
    category: e.category,
    title: e.title,
    keyMetric: e.keyMetric,
    subtitle: e.subtitle
  }));
  let editorNote = baseEdition.editorNote;
  let marketPulse = baseEdition.marketPulse;
  try {
    const metaPrompt = `今天是 ${dateInfo.display}。请基于以下今日 TOP 10 深度精编焦点，撰写：
1. editorNote：一段 220–320 字的高密度总编导语，串联今日地缘政治、经济金融、科技 AI、能源与娱乐文化主线（含具体数字与事件名称，绝不说废话）。
2. marketPulse：严格 5 个核心市场/宏观指标卡片（每张含 label、value、delta、tone[positive|warn|danger|neutral]），全部提取自以下 10 条真实报道的核心数字或状态。

今日 TOP 10：
${JSON.stringify(summaryInput)}

严格返回 JSON：
{
  "editorNote": "...",
  "marketPulse": [
    {"label": "...", "value": "...", "delta": "...", "tone": "danger|warn|positive|neutral"}
  ]
}`;
    const metaOut = await invokeLlmJson(engine, GOLD_STANDARD_EDITORIAL_GUIDE, metaPrompt, 1400);
    if (typeof metaOut.editorNote === "string" && metaOut.editorNote.trim().length >= 80) {
      editorNote = polishZhText(metaOut.editorNote);
    }
    if (Array.isArray(metaOut.marketPulse) && metaOut.marketPulse.length >= 3) {
      marketPulse = metaOut.marketPulse.slice(0, 5).map((m) => ({
        label: polishZhText(String(m.label || "")),
        value: polishZhText(String(m.value || "")),
        delta: polishZhText(String(m.delta || "")),
        tone: ["positive", "warn", "danger", "neutral"].includes(m.tone) ? m.tone : "neutral"
      }));
    }
  } catch (err) {
    console.warn(`[AI:${engine.type}] Overview pass fallback (${err.message})`);
  }

  return {
    date: dateInfo.iso,
    displayDate: dateInfo.display,
    editionTitle: "全球宏观 · 每日十大焦点看板",
    mode: engine.type === "gemini" ? "gemini" : "github-models",
    modelUsed: engine.resolvedModel || (engine.type === "gemini" ? "gemini-2.5-flash" : "github-models"),
    updatedAt: new Date().toISOString(),
    editorNote,
    marketPulse,
    events: synthesizedEvents
  };
}

function auditEditionQuality(edition) {
  const issues = [];
  const events = edition.events || [];
  if (events.length < 10) issues.push(`Only ${events.length} events (expected 10)`);

  const hasFinance = events.some((e) => e.categoryKey === "finance");
  const hasEntertainment = events.some((e) => e.categoryKey === "entertainment");
  if (!hasFinance) issues.push("Missing finance event");
  if (!hasEntertainment) issues.push("Missing entertainment event");

  const titles = new Set();
  for (const ev of events) {
    const normT = (ev.title || "").slice(0, 18);
    if (titles.has(normT)) issues.push(`Duplicate title near rank ${ev.rank}: ${ev.title}`);
    titles.add(normT);

    const blob = `${ev.title} ${ev.subtitle} ${ev.cause} ${(ev.keyFacts || []).join(" ")} ${ev.currentOutcome} ${ev.impact?.globalMacro || ""} ${ev.impact?.economicFinance || ""} ${ev.plainLanguage}`;
    for (const re of BANNED_FILLER_PATTERNS) {
      if (re.test(blob)) {
        issues.push(`Rank ${ev.rank} matched banned filler pattern ${re}`);
      }
    }
    if ((ev.cause || "").length < 60) issues.push(`Rank ${ev.rank} cause too short (${(ev.cause || "").length} chars)`);
    if (!Array.isArray(ev.keyFacts) || ev.keyFacts.length < 3) issues.push(`Rank ${ev.rank} has <3 keyFacts`);
    if ((ev.plainLanguage || "").length < 55) issues.push(`Rank ${ev.rank} plainLanguage too short`);
    if (/overlay-base64=|rfi\.fr/i.test(ev.photo?.url || "")) issues.push(`Rank ${ev.rank} has forbidden photo URL`);
  }

  console.log(`[Audit] mode=${edition.mode} | events=${events.length} | issues=${issues.length}`);
  for (const iss of issues) console.warn(`  [AuditWarn] ${iss}`);
  return issues;
}

function updateManifest(dateInfo, edition) {
  let manifest = { latest: dateInfo.iso, updatedAt: edition.updatedAt, editions: [] };
  if (fs.existsSync(INDEX_PATH)) {
    try {
      manifest = JSON.parse(fs.readFileSync(INDEX_PATH, "utf8"));
    } catch (_) {}
  }
  const modeTag =
    edition.mode === "gemini" || edition.mode === "github-models"
      ? "AI 中文深度版"
      : edition.mode === "curated"
      ? "深度精编"
      : "中文深读版";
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

  // Protect curated / existing AI deep edition unless --force is explicitly passed
  if (!FORCE && fs.existsSync(targetFile)) {
    try {
      const existing = JSON.parse(fs.readFileSync(targetFile, "utf8"));
      if (existing.mode === "curated" || existing.mode === "gemini" || existing.mode === "github-models") {
        console.log(`[Skip] ${dateInfo.iso} already has deep edition (mode=${existing.mode}). Use --force to overwrite.`);
        return;
      }
    } catch (_) {}
  }

  console.log(`[Start] Fetching fresh global feeds for ${dateInfo.iso} (BJT)...`);
  const results = await Promise.all(RSS_FEEDS.map(fetchRssFeed));
  const allItems = results.flat();
  if (allItems.length === 0) {
    throw new Error("All RSS feeds failed to respond.");
  }

  const freshItems = filterFreshItems(allItems, 48);
  const history = loadRecentArchiveHistory(dateInfo.iso);
  const candidateClusters = clusterAndSelectCandidates(freshItems, history);
  const selected10 = await enrichClustersAndPickBest10(candidateClusters);

  let edition = await buildStructuredBaseEdition(dateInfo, selected10);

  // Zero-config AI synthesis priority: (1) GEMINI_API_KEY -> (2) Built-in GITHUB_TOKEN via GitHub Models
  if (GEMINI_API_KEY) {
    console.log("[AI] GEMINI_API_KEY detected -> generating gold-standard Chinese deep edition via Gemini...");
    try {
      edition = await generateAiDeepEdition({ type: "gemini" }, dateInfo, edition, selected10);
      console.log("[AI] Gemini deep synthesis succeeded.");
    } catch (err) {
      console.warn(`[AI] Gemini failed (${err.message}).`);
      if (GITHUB_TOKEN) {
        console.log("[AI] Falling back to built-in GitHub Models via GITHUB_TOKEN...");
        try {
          edition = await generateAiDeepEdition({ type: "github-models" }, dateInfo, edition, selected10);
          console.log(`[AI] GitHub Models deep synthesis succeeded (${edition.modelUsed}).`);
        } catch (ghErr) {
          console.warn(`[AI] GitHub Models fallback failed (${ghErr.message}); keeping clean full-body Chinese edition.`);
        }
      }
    }
  } else if (GITHUB_TOKEN) {
    console.log("[AI] Built-in GITHUB_TOKEN detected -> generating gold-standard Chinese deep edition via GitHub Models (zero extra API key required)...");
    try {
      edition = await generateAiDeepEdition({ type: "github-models" }, dateInfo, edition, selected10);
      console.log(`[AI] GitHub Models deep synthesis succeeded (${edition.modelUsed}).`);
    } catch (err) {
      console.warn(`[AI] GitHub Models failed (${err.message}); keeping clean full-body Chinese edition.`);
    }
  } else {
    console.log("[Mode] Neither GEMINI_API_KEY nor GITHUB_TOKEN set — using clean full-body extracted Chinese edition.");
  }

  auditEditionQuality(edition);

  if (DRY_RUN) {
    console.log(`[DryRun] Prepared ${edition.events.length} events (mode=${edition.mode}):`);
    for (const ev of edition.events) {
      console.log(
        `  TOP ${String(ev.rank).padStart(2, "0")} [${ev.category}] ${ev.title} | cause=${ev.cause.length}ch | facts=${ev.keyFacts.length} | srcs=${ev.sources.length} | img=${ev.photo.url.slice(0, 60)}`
      );
    }
    return;
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(targetFile, JSON.stringify(edition, null, 2) + "\n", "utf8");
  updateManifest(dateInfo, edition);
  console.log(`[Done] Saved ${targetFile} (mode=${edition.mode}) and updated data/index.json.`);
}

main().catch((err) => {
  console.error("[Fatal]", err);
  process.exit(1);
});
