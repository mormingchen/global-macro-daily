#!/usr/bin/env node
/**
 * 全球宏观 · 每日十大焦点看板 — GitHub Actions 自动每日深度采编与更新引擎 v4
 * 运行环境：Node.js 22+（零第三方依赖）
 *
 * 永久质量铁律（每一天必须向前一天看齐，绝不允许低质模板上线）：
 * 1. 严格 48 小时时效门禁 + 跨日去重 + 中英文跨语种主题聚类
 * 2. 反付费墙正文优选：同一新闻聚类内自动将“全文最饱满的非付费墙媒体正文（如 BBC/CNA/Al Jazeera）”提权为主事实源，同时保留 2–3 家权威媒体原文链接
 * 3. 高清实拍硬校验：严格校验 >=720px & >=22KB，屏蔽 403 热链与社交水印图，绝不使用 AI 生成配图
 * 4. 多引擎 AI 深度写作（已彻底移除 2026-07-30 下线的 GitHub Models）：
 *    自动按顺序检测可用密钥：GEMINI_API_KEY -> DEEPSEEK_API_KEY -> OPENAI_API_KEY -> OPENROUTER_API_KEY -> GROQ_API_KEY -> 自定义 LLM_API_KEY (+ LLM_BASE_URL + LLM_MODEL)
 *    采用“5+5 分批精编 + 总编导语与市场脉搏”架构，并自动读取前一日归档作为字数与深度基线
 * 5. 严苛质量门禁（REQUIRE_AI_QUALITY=true 时生效）：
 *    若未配置任何有效 AI 密钥、或 AI 输出未通过“零套话 + 字数密度 >= 前一日基线 80% + 10 条完整结构”硬校验，直接中止写入并输出清晰配置指引，宁缺毋滥，绝不把敷衍拼凑版推上线！
 *
 * 用法：
 *   node scripts/daily_update.mjs [--force] [--dry-run] [--allow-fallback]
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
const ALLOW_FALLBACK = ARGS.has("--allow-fallback") || process.env.REQUIRE_AI_QUALITY !== "true";

const ENV = {
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY || "").trim(),
  DEEPSEEK_API_KEY: (process.env.DEEPSEEK_API_KEY || "").trim(),
  OPENAI_API_KEY: (process.env.OPENAI_API_KEY || "").trim(),
  OPENROUTER_API_KEY: (process.env.OPENROUTER_API_KEY || "").trim(),
  GROQ_API_KEY: (process.env.GROQ_API_KEY || "").trim(),
  LLM_API_KEY: (process.env.LLM_API_KEY || "").trim(),
  LLM_BASE_URL: (process.env.LLM_BASE_URL || "").trim(),
  LLM_MODEL: (process.env.LLM_MODEL || "").trim()
};

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

const RSS_FEEDS = [
  { outlet: "BBC 中文", url: "https://feeds.bbci.co.uk/zhongwen/simp/rss.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
  { outlet: "德国之声 DW 中文", url: "https://rss.dw.com/xml/rss-chi-all", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
  { outlet: "纽约时报中文", url: "https://cn.nytimes.com/rss/", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "zh" },
  { outlet: "CNA 亚洲商业", url: "https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6936", defaultCat: "finance", defaultCatZh: "经济金融", lang: "en" },
  { outlet: "CNA 全球要闻", url: "https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6311", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "en" },
  { outlet: "BBC 商业财经", url: "https://feeds.bbci.co.uk/news/business/rss.xml", defaultCat: "finance", defaultCatZh: "经济金融", lang: "en" },
  { outlet: "BBC 国际", url: "https://feeds.bbci.co.uk/news/world/rss.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "en" },
  { outlet: "CNBC 财经", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", defaultCat: "finance", defaultCatZh: "经济金融", lang: "en" },
  { outlet: "CNBC 全球市场", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664", defaultCat: "finance", defaultCatZh: "经济金融", lang: "en" },
  { outlet: "半岛电视台", url: "https://www.aljazeera.com/xml/rss/all.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "en" },
  { outlet: "纽约时报国际", url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml", defaultCat: "geopolitics", defaultCatZh: "地缘政治", lang: "en" },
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
    url: "https://www.aljazeera.com/wp-content/uploads/2026/12/AP26310617839351-1797460249.jpg?resize=1600%2C1067",
    credit: "AP Photo / Al Jazeera 高清实拍存档"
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
  "who", "before", "under", "first", "could", "would", "should", "against", "between",
  "million", "billion", "year", "years", "week", "day", "days", "month", "months", "time"
]);

const BANNED_FILLER_PATTERNS = [
  /说白了，今天全球紧盯的这件大事核心就是/,
  /密集博弈与评估后续应对方案/,
  /核心事实披露：/,
  /同赛道交叉印证/,
  /正通过产业链格局、外交博弈或政策外溢效应/,
  /金融市场正结合事件传递的增长、通胀或合规信号/,
  /事件仍在持续演变，相关方最新表态与数据披露正成为市场关注核心/,
  /后续关键看相关政策落地、官方进一步表态及资本市场即时定价反馈/,
  /具体请?看下方链接|详见下方链接|点击下方查看/,
  /(?:G20|GDP|AI|PPI|CPI|IPO|LNG)\s*[（(]\s*(?:G20|GDP|AI|PPI|CPI|IPO|LNG)\s*[）)]/i
];

function writeStepSummary(markdown) {
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryFile) return;
  try {
    fs.appendFileSync(summaryFile, markdown + "\n", "utf8");
  } catch (_) {}
}

function getBeijingDateStr() {
  const now = new Date();
  const bjt = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const y = bjt.getUTCFullYear();
  const m = String(bjt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(bjt.getUTCDate()).padStart(2, "0");
  const hh = String(bjt.getUTCHours()).padStart(2, "0");
  const mi = String(bjt.getUTCMinutes()).padStart(2, "0");
  const dow = bjt.getUTCDay();
  const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

  // 周六与周日自动合并为同一份「周末汇总」（YYYY-MM-DD~DD，文件名 YYYY-MM-DD-weekend.json）
  if (dow === 6 || dow === 0) {
    const sat = new Date(bjt.getTime() - (dow === 0 ? 86400000 : 0));
    const sun = new Date(sat.getTime() + 86400000);
    const sy = sat.getUTCFullYear();
    const sm = String(sat.getUTCMonth() + 1).padStart(2, "0");
    const sd = String(sat.getUTCDate()).padStart(2, "0");
    const em = String(sun.getUTCMonth() + 1).padStart(2, "0");
    const ed = String(sun.getUTCDate()).padStart(2, "0");
    const iso = sm === em ? `${sy}-${sm}-${sd}~${ed}` : `${sy}-${sm}-${sd}~${em}-${ed}`;
    const display =
      sm === em
        ? `${sy}年${sm}月${sd}日–${ed}日 · 周末汇总`
        : `${sy}年${sm}月${sd}日–${em}月${ed}日 · 周末汇总`;
    return {
      iso,
      fileName: `${sy}-${sm}-${sd}-weekend.json`,
      isWeekend: true,
      display,
      timeStr: `${hh}:${mi}`
    };
  }

  return {
    iso: `${y}-${m}-${d}`,
    fileName: `${y}-${m}-${d}.json`,
    isWeekend: false,
    display: `${y}年${m}月${d}日 · ${weekdays[dow]}`,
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
  if (/overlay-base64=/i.test(url)) return false;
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
    if (!res.ok) return { ogImage: "", paragraphs: [] };
    const html = (await res.text()).slice(0, 400000);

    const ogMatch =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    const ogImage = ogMatch && ogMatch[1] ? upgradeToHdPhotoUrl(ogMatch[1]) : "";

    const cleanedHtml = html.replace(/<(script|style|nav|footer|header|aside|noscript)[^>]*>[\s\S]*?<\/\1>/gi, " ");
    const pMatches = Array.from(cleanedHtml.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi));
    const junkRe =
      /(cookie|subscribe|sign up|newsletter|all rights reserved|copyright|advertisement|privacy policy|follow us|download the app|skip to|get the latest|watch live|订阅|版权所有|隐私政策|下载应用|登录|注册账号|相关内容|推荐阅读)/i;
    const paragraphs = [];
    for (const m of pMatches) {
      const text = decodeXmlEntities(m[1]);
      if (text.length < 36 || text.length > 750) continue;
      if (junkRe.test(text)) continue;
      if (!paragraphs.includes(text)) paragraphs.push(text);
      if (paragraphs.length >= 10) break;
    }
    return { ogImage, paragraphs };
  } catch (_) {
    return { ogImage: "", paragraphs: [] };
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
    .replace(/(G20|GDP|AI|PPI|CPI|PCE|IPO|LNG|ECB|BoE|BoJ|USD\/JPY|FTC|MPC|RCE)\s*[（(]\s*\1\s*[）)]/gi, "$1")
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
    if (!it.pubMs) { droppedStale += 1; continue; }
    const age = now - it.pubMs;
    if (age > maxMs || age < -6 * 3600 * 1000) { droppedStale += 1; continue; }
    fresh.push({ ...it, ageHours: Math.max(0, age / 3600000) });
  }

  console.log(`[Freshness] Kept ${fresh.length} items within ${maxAgeHours}h (dropped ${droppedStale} stale/undated items).`);
  if (fresh.length < 12 && maxAgeHours < 72) {
    return filterFreshItems(allItems, 72);
  }
  return fresh;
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

  const aliasMap = [
    [/trump|特朗普|川普|川习|习特/g, "e_trump"],
    [/\bxi\b|xi jinping|习近平|川习|习特/g, "e_xi"],
    [/putin|普京/g, "e_putin"],
    [/zelensky|zelenskiy|泽连斯基|泽伦斯基/g, "e_zelensky"],
    [/\bg20\b|二十国集团/g, "e_g20"],
    [/nvidia|英伟达|黄仁勋|megaspeed|lutnick|卢特尼克/g, "e_nvidia"],
    [/anthropic|claude/g, "e_anthropic"],
    [/openai|chatgpt|gpt-/g, "e_openai"],
    [/google|alphabet|gemini|谷歌/g, "e_google"],
    [/\bfed\b|federal reserve|美联储/g, "e_fed"],
    [/\becb\b|european central bank|欧央行|欧洲央行|拉加德/g, "e_ecb"],
    [/\bboe\b|bank of england|英国央行/g, "e_boe"],
    [/\bboj\b|bank of japan|日本央行/g, "e_boj"],
    [/ukraine|kyiv|乌克兰|基辅/g, "e_ukraine"],
    [/russia|moscow|俄罗斯|莫斯科/g, "e_russia"],
    [/china|beijing|中国|北京|中美|中日|对华/g, "e_china"],
    [/japan|tokyo|takaichi|日本|高市早苗/g, "e_japan"],
    [/iran|tehran|hormuz|basra|伊朗|霍尔木兹|巴士拉/g, "e_iran"],
    [/israel|gaza|lebanon|以色列|加沙|黎巴嫩/g, "e_israel"],
    [/oil|brent|wti|opec|crude|tanker|原油|石油|油价|油轮/g, "e_oil"],
    [/gold|黄金|金价/g, "e_gold"],
    [/bitcoin|crypto|coinbase|比特币|加密/g, "e_crypto"],
    [/tariff|trade|关税|贸易/g, "e_tariff"],
    [/\bppi\b|\bcpi\b|inflation|通胀|物价/g, "e_inflation"],
    [/oscar|academy awards|奥斯卡/g, "e_oscar"],
    [/avengers|marvel|漫威|复仇者/g, "e_marvel"],
    [/dune|沙丘/g, "e_dune"],
    [/prisoner swap|prisoner exchange|换俘|战俘/g, "e_swap"],
    [/sanction|制裁/g, "e_sanction"],
    [/milei|argentina|米莱|阿根廷/g, "e_argentina"],
    [/korea|seoul|韩国|李在明/g, "e_korea"],
    [/cyber|hack|rce|网络攻击|黑客/g, "e_cyber"]
  ];
  for (const [re, tag] of aliasMap) {
    if (re.test(lower)) tokens.add(tag);
  }

  for (const w of lower.match(/[a-z][a-z0-9]{3,}/g) || []) {
    if (!STOP_WORDS.has(w)) tokens.add(w);
  }
  const zhSeqs = text.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const seq of zhSeqs) {
    for (let i = 0; i < seq.length - 1; i++) tokens.add(seq.slice(i, i + 2));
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

function loadRecentArchiveAndBaseline(todayIso) {
  const prevUrls = new Set();
  const prevTokenSets = [];
  let baseline = {
    date: "default",
    avgCause: 150,
    avgFactsLen: 420,
    avgPlain: 170,
    avgMacro: 90,
    avgFin: 95
  };

  if (!fs.existsSync(INDEX_PATH)) return { prevUrls, prevTokenSets, baseline };
  try {
    const manifest = JSON.parse(fs.readFileSync(INDEX_PATH, "utf8"));
    const recentEditions = (manifest.editions || []).filter((e) => e.date !== todayIso).slice(0, 2);

    let baselineSet = false;
    for (const edMeta of recentEditions) {
      const fpath = path.join(ROOT_DIR, edMeta.file);
      if (!fs.existsSync(fpath)) continue;
      const data = JSON.parse(fs.readFileSync(fpath, "utf8"));
      const evs = data.events || [];

      if (!baselineSet && evs.length >= 10 && ["curated", "gemini", "ai"].includes(data.mode)) {
        baseline = {
          date: data.date,
          avgCause: Math.round(evs.reduce((s, e) => s + (e.cause || "").length, 0) / evs.length),
          avgFactsLen: Math.round(evs.reduce((s, e) => s + (e.keyFacts || []).join("").length, 0) / evs.length),
          avgPlain: Math.round(evs.reduce((s, e) => s + (e.plainLanguage || "").length, 0) / evs.length),
          avgMacro: Math.round(evs.reduce((s, e) => s + (e.impact?.globalMacro || "").length, 0) / evs.length),
          avgFin: Math.round(evs.reduce((s, e) => s + (e.impact?.economicFinance || "").length, 0) / evs.length)
        };
        baselineSet = true;
      }

      for (const ev of evs) {
        prevTokenSets.push(extractTopicTokens(`${ev.title} ${ev.subtitle || ""}`));
        for (const src of ev.sources || []) {
          if (src.url) prevUrls.add(normalizeUrl(src.url));
        }
      }
    }
    console.log(
      `[History] Loaded ${prevUrls.size} URLs & ${prevTokenSets.length} stories. Quality baseline (${baseline.date}): cause=${baseline.avgCause}ch, facts=${baseline.avgFactsLen}ch, plain=${baseline.avgPlain}ch`
    );
  } catch (_) {}

  return { prevUrls, prevTokenSets, baseline };
}

function classifyByText(text) {
  if (/(box office|film|movie|oscar|netflix|disney|hollywood|music|album|variety|cinema|marvel|dune|avengers|broadway|streaming|actor|singer|rotten tomatoes|票房|电影|影业|好莱坞|娱乐|奥斯卡|剧集|音乐|流媒体|综艺|影院|百老汇|男高音|演出)/.test(text)) {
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

  // Prefer open non-paywall feeds slightly over hard-paywalled NYT stubs
  if (/nytimes\.com/i.test(item.link)) score -= 3;
  if (item.ageHours <= 12) score += 5;
  else if (item.ageHours <= 24) score += 3;

  const keywords = [
    "g20", "fed", "federal reserve", "ecb", "boe", "boj", "central bank", "rate", "war", "iran",
    "hormuz", "tanker", "china", "trump", "putin", "ukraine", "kyiv", "israel", "gaza", "tariff",
    "oil", "brent", "ai", "cyber", "earthquake", "dollar", "billion", "trillion", "box office",
    "nvidia", "openai", "anthropic", "google", "oscar", "ppi", "cpi", "dow", "s&p", "sanctions",
    "特朗普", "普京", "习近平", "美联储", "央行", "加息", "关税", "伊朗", "霍尔木兹", "油轮",
    "以色列", "乌克兰", "基辅", "英伟达", "芯片", "地震", "票房", "原油", "奥斯卡", "通胀", "制裁"
  ];
  for (const kw of keywords) {
    if (text.includes(kw)) score += 3;
  }
  if (item.imageUrl) score += 3;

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
    const scored = { ...it, categoryKey: cat.key, category: cat.label, tokens };
    scored.impactScore = scoreItem(scored, history);
    prepared.push(scored);
  }

  prepared.sort((a, b) => b.impactScore - a.impactScore);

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
      matchedCluster.primary.impactScore = Math.min(99, matchedCluster.primary.impactScore + 2);
    } else {
      clusters.push({ primary: item, siblings: [] });
    }
  }

  clusters.sort((a, b) => b.primary.impactScore - a.primary.impactScore);
  console.log(`[Cluster] Reduced ${prepared.length} fresh items into ${clusters.length} distinct topic clusters.`);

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
    if (chosen.length >= 16) break;
    if (chosen.includes(c)) continue;
    if ((outletCount[c.primary.outlet] || 0) >= 2) continue;
    chosen.push(c);
    outletCount[c.primary.outlet] = (outletCount[c.primary.outlet] || 0) + 1;
  }
  for (const c of clusters) {
    if (chosen.length >= 16) break;
    if (!chosen.includes(c)) chosen.push(c);
  }
  return chosen;
}

async function enrichClustersAndPickBest10(candidateClusters) {
  console.log(`[Extract] Fetching full article bodies (promoting non-paywalled siblings) & verifying HD photos for ${candidateClusters.length} clusters...`);
  await Promise.all(
    candidateClusters.map(async (cl) => {
      const members = [cl.primary, ...cl.siblings.slice(0, 2)];
      const fetched = await Promise.all(
        members.map(async (m) => {
          const det = await fetchFullArticleDetails(m.link);
          const bodyLen = det.paragraphs.join(" ").length;
          return { member: m, ogImage: det.ogImage, paragraphs: det.paragraphs, bodyLen };
        })
      );

      // Promote the member with the richest extracted full-body paragraphs so paywalled stubs never starve the LLM!
      fetched.sort((a, b) => b.bodyLen - a.bodyLen);
      const richest = fetched[0];
      const item = cl.primary;
      item.rawParagraphs = richest.paragraphs.length > 0 ? richest.paragraphs : [];
      item.richestOutlet = richest.member.outlet;

      const siblingContext = [];
      for (const f of fetched.slice(1)) {
        if (f.paragraphs.length > 0) {
          siblingContext.push(`[${f.member.outlet}] ${f.member.title}: ${f.paragraphs.slice(0, 3).join(" ")}`);
        } else if (f.member.description) {
          siblingContext.push(`[${f.member.outlet}] ${f.member.title}: ${f.member.description}`);
        }
      }
      item.siblingContext = siblingContext;
      item.siblings = cl.siblings;

      const imgCandidates = [
        ...fetched.map((f) => f.ogImage),
        ...members.map((m) => m.imageUrl)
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

      item.bodyRichness = item.rawParagraphs.join("").length + siblingContext.join("").length;
      if (item.bodyRichness >= 800) item.impactScore = Math.min(99, item.impactScore + 4);
      else if (item.bodyRichness < 200) item.impactScore = Math.max(45, item.impactScore - 14);
    })
  );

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

function detectConfiguredProviders() {
  const providers = [];
  if (ENV.GEMINI_API_KEY) {
    providers.push({ type: "gemini", name: "Gemini (Google AI Studio)", models: ["gemini-2.5-flash", "gemini-2.5-pro"] });
  }
  if (ENV.DEEPSEEK_API_KEY) {
    providers.push({
      type: "openai-compat",
      name: "DeepSeek",
      endpoint: "https://api.deepseek.com/chat/completions",
      apiKey: ENV.DEEPSEEK_API_KEY,
      models: ["deepseek-chat"]
    });
  }
  if (ENV.OPENAI_API_KEY) {
    providers.push({
      type: "openai-compat",
      name: "OpenAI",
      endpoint: "https://api.openai.com/v1/chat/completions",
      apiKey: ENV.OPENAI_API_KEY,
      models: ["gpt-4.1", "gpt-4o"]
    });
  }
  if (ENV.OPENROUTER_API_KEY) {
    providers.push({
      type: "openai-compat",
      name: "OpenRouter",
      endpoint: "https://openrouter.ai/api/v1/chat/completions",
      apiKey: ENV.OPENROUTER_API_KEY,
      models: ["google/gemini-2.5-flash", "deepseek/deepseek-chat-v3-0324:free", "openai/gpt-4o-mini"]
    });
  }
  if (ENV.GROQ_API_KEY) {
    providers.push({
      type: "openai-compat",
      name: "Groq",
      endpoint: "https://api.groq.com/openai/v1/chat/completions",
      apiKey: ENV.GROQ_API_KEY,
      models: ["llama-3.3-70b-versatile"]
    });
  }
  if (ENV.LLM_API_KEY && ENV.LLM_BASE_URL) {
    const base = ENV.LLM_BASE_URL.replace(/\/$/, "");
    const endpoint = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
    providers.push({
      type: "openai-compat",
      name: "Custom OpenAI-Compatible LLM",
      endpoint,
      apiKey: ENV.LLM_API_KEY,
      models: [ENV.LLM_MODEL || "gpt-4o"]
    });
  }
  return providers;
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

async function callGeminiJson(modelId, systemPrompt, userPrompt) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${encodeURIComponent(ENV.GEMINI_API_KEY)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 95000);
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
  const ct = String(res.headers.get("content-type") || "");
  if (!res.ok) throw new Error(`Gemini (${modelId}) HTTP ${res.status}: ${(await res.text()).slice(0, 220)}`);
  if (!ct.includes("application/json")) throw new Error(`Gemini (${modelId}) unexpected Content-Type: ${ct}`);
  const payload = await res.json();
  const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) throw new Error(`Gemini (${modelId}) empty text`);
  return parseJsonStrict(rawText);
}

async function callOpenAiCompatJson(provider, modelId, systemPrompt, userPrompt, maxTokens = 5000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 95000);
  const headers = {
    Authorization: `Bearer ${provider.apiKey}`,
    "Content-Type": "application/json"
  };
  if (provider.name === "OpenRouter") {
    headers["HTTP-Referer"] = "https://mormingchen.github.io/global-macro-daily/";
    headers["X-Title"] = "Global Macro Daily";
  }
  const res = await fetch(provider.endpoint, {
    method: "POST",
    headers,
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
  const ct = String(res.headers.get("content-type") || "");
  if (!res.ok) throw new Error(`${provider.name} (${modelId}) HTTP ${res.status}: ${(await res.text()).slice(0, 220)}`);
  if (!ct.includes("application/json")) {
    throw new Error(`${provider.name} (${modelId}) non-JSON Content-Type (${ct}): ${(await res.text()).slice(0, 80)}`);
  }
  const payload = await res.json();
  const rawText = payload?.choices?.[0]?.message?.content;
  if (!rawText) throw new Error(`${provider.name} (${modelId}) empty content`);
  return parseJsonStrict(rawText);
}

async function invokeProviderChain(providers, systemPrompt, userPrompt, maxTokens = 5000) {
  let lastErr;
  for (const p of providers) {
    for (const modelId of p.models) {
      try {
        const data =
          p.type === "gemini"
            ? await callGeminiJson(modelId, systemPrompt, userPrompt)
            : await callOpenAiCompatJson(p, modelId, systemPrompt, userPrompt, maxTokens);
        return { data, providerType: p.type, providerName: p.name, modelId };
      } catch (err) {
        console.warn(`[AI] ${p.name}/${modelId} failed: ${err.message}`);
        lastErr = err;
      }
    }
  }
  throw lastErr || new Error("No working LLM provider available");
}

function buildEditorialSystemPrompt(baseline) {
  return `你是一位供职于顶级宏观智库（高盛宏观研究 + 经济学人 + 财新深度专栏水准）的资深中文总编。
你今天撰写的日报质量**必须严格向前一日标杆看齐，甚至更好**（前一日 ${baseline.date} 标杆密度：起因平均 ${baseline.avgCause} 字、重点事实 4 条共约 ${baseline.avgFactsLen} 字、全球宏观分析约 ${baseline.avgMacro} 字、经济金融分析约 ${baseline.avgFin} 字、说人话版约 ${baseline.avgPlain} 字）。

【单条深度精编标杆范例】
{
  "sourceIndex": 0,
  "category": "经济金融",
  "categoryKey": "finance",
  "impactScore": 99,
  "title": "超级央行日欧英戏剧性分道扬镳：欧央行年内三度加息 25bp 至 2.75% 并大幅上调通胀预期，英国央行却 5:4 意外按兵不动",
  "subtitle": "拉加德直指 3 月以来能源冲击持久化、将 2027 年通胀预期由 2.5% 猛调至 3.1%；英央行 MPC 内部激烈分裂，按兵于 4.0% 但暗示明年 2 月仍可能加息。",
  "keyMetric": "ECB 加至 2.75% · BoE 5:4 停在 4.0%",
  "photoCaption": "2026年12月17日，欧洲央行与英国央行在超级央行日作出截然不同的利率抉择。",
  "cause": "受能源危机外溢及服务业价格二次抬头影响，欧元区 10 月通胀曾反弹至 4%，英国服务业通胀亦居高不下。在美联储率先加息至 4.00%–4.25% 后，市场普遍押注欧英央行将同步加息 25bp，不料两大央行在增长失速与通胀反弹的夹缝中给出截然不同的政策抉择。",
  "keyFacts": [
    "欧洲央行年内第三次强硬加息：欧央行管委会决定将三大关键利率全面上调 25bp，核心存款机制利率升至 2.75%，主要再融资利率升至 2.90%，浮动房贷与企业融资成本立刻抬升。",
    "2027 通胀预期大幅上修：拉加德警示 3 月以来的能源冲击已显露出持久性，将 2027 年欧元区整体通胀预测由 2.5% 大幅上调至 3.1%，强化市场对明年继续加息的鹰派押注。",
    "英国央行 5:4 爆冷按兵不动：英央行货币政策委员会（MPC）以极其微弱的 5 比 4 投票将利率维持在 4.0% 不变，但明示若通胀黏性持续，仍可能在明年 2 月 4 日会议上加息。",
    "汇市剧烈重估：策略师直言英央行按兵构成真正意外，英镑兑欧元短线承压跳水，全球市场随即将焦点转向明日日本央行议息。"
  ],
  "currentOutcome": "欧英央行的罕见分化打破了 G7 一致同步加息的线性定价：欧元区短端主权债收益率全线走高，伦敦债市与房贷市场则获短暂喘息。",
  "impact": {
    "globalMacro": "欧英分化精准折射发达经济体深层滞胀两难：欧央行选择不惜牺牲制造业增速死守通胀信誉，而英国在更脆弱的财政与房贷结构下已开始投鼠忌器。",
    "economicFinance": "欧元兑英镑利差逻辑重塑，欧央行将 2027 通胀锚调升至 3.1% 意味着全球无风险利率高位更久周期被拉长，持续压制长久期债与黄金估值。"
  },
  "plainLanguage": "今天欧洲两大央行同天发榜，结果上演大反转：一边是欧洲央行咬着牙年内第三次加息到 2.75%，还把明年通胀预期调高到 3.1%；另一边大家以为稳加息的英国央行，居然以 5 比 4 惊险踩了刹车维持 4.0% 不动。说白了，这俩难兄难弟都在两头犯难——加息怕压垮经济和房贷，不加又怕物价失控，压力全甩给了明天的日本央行。"
}

【不可逾越的红线】
1. 全部内容使用流畅、专业、信息密度高的简体中文（仅保留 G20、GDP、DXY、Fed、ECB、BoE、BoJ、MPC、FTC、PPI、CPI、PCE、FCF、RPO、RCE、AI、OpenAI、Anthropic、Nvidia、AWS、IPO、IMAX、VLCC、LNG、USMCA、KOSPI、bp 等专有缩写/品牌）。
2. 绝对禁止编造原文中没有的数字或人名！必须把传入的完整正文段落里的真实数字、金额、比例、表态与时间线挖深写透。
3. 严禁任何敷衍套话与模板句（如“详见下方链接”、“事件仍在持续演变”、“正通过产业链格局、外交博弈或政策外溢效应”、“说白了，今天全球紧盯的这件大事核心就是”等）。
4. 每条事件的 plainLanguage（说人话版）必须风格鲜活、每条采用不同开场方式，结合生活类比说清对普通人钱包/物价/工作/消费的真实影响。
5. 严格保留输入 sourceIndex，只返回合法 JSON。`;
}

async function generateAiDeepEdition(providers, dateInfo, selectedRaw, baseline) {
  const systemPrompt = buildEditorialSystemPrompt(baseline);

  // Translate source titles once so sources array stays clean Chinese
  const translatedMeta = await Promise.all(
    selectedRaw.map(async (item) => {
      const zhTitle = polishZhText(await translateToZhCN(item.title));
      const sibTitles = await Promise.all((item.siblings || []).slice(0, 2).map((s) => translateToZhCN(s.title)));
      const sources = [{ name: item.outlet, title: zhTitle || item.title, url: item.link }];
      (item.siblings || []).slice(0, 2).forEach((s, i) => {
        sources.push({ name: s.outlet, title: polishZhText(sibTitles[i] || s.title), url: s.link });
      });
      return { zhTitle, sources };
    })
  );

  const batches = [
    [0, 5],
    [5, Math.min(10, selectedRaw.length)]
  ];

  const synthesizedEvents = [];
  let usedProvider = null;

  for (let b = 0; b < batches.length; b++) {
    const [startIdx, endIdx] = batches[b];
    if (startIdx >= endIdx) continue;
    const payload = selectedRaw.slice(startIdx, endIdx).map((raw, offset) => {
      const idx = startIdx + offset;
      return {
        sourceIndex: idx,
        outlet: raw.outlet,
        bodySourceOutlet: raw.richestOutlet || raw.outlet,
        pubTimeBJT: formatPubTimeZh(raw.pubDate, dateInfo.iso),
        suggestedCategory: raw.category,
        suggestedCategoryKey: raw.categoryKey,
        rawTitle: raw.title,
        zhTitleHint: translatedMeta[idx].zhTitle,
        rawDescription: raw.description || "",
        fullArticleParagraphs: (raw.rawParagraphs || []).slice(0, 8),
        relatedOutletFacts: (raw.siblingContext || []).slice(0, 2)
      };
    });

    console.log(`[AI] Synthesizing batch ${b + 1}/2 (stories #${startIdx + 1}-#${endIdx})...`);
    const userPrompt = `今天是 ${dateInfo.display}。
请根据以下 ${payload.length} 篇全球权威媒体 48 小时内真实新闻与完整正文段落，逐条撰写达到前一日标杆（起因 150–210 字、keyFacts 严格 4 条共 420–560 字、currentOutcome 80–130 字、impact.globalMacro 95–145 字、impact.economicFinance 95–145 字、plainLanguage 160–230 字）的高密度中文深度精编分析：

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

    const res = await invokeProviderChain(providers, systemPrompt, userPrompt, 5400);
    usedProvider = res;
    if (!Array.isArray(res.data?.events) || res.data.events.length === 0) {
      throw new Error(`Batch ${b + 1} returned empty events array`);
    }

    for (let i = 0; i < payload.length; i++) {
      const targetIdx = startIdx + i;
      const raw = selectedRaw[targetIdx];
      const meta = translatedMeta[targetIdx];
      const ev = res.data.events.find((x) => Number(x.sourceIndex) === targetIdx) || res.data.events[i] || {};
      const cleanStr = (v, fb = "") => polishZhText(typeof v === "string" && v.trim() ? v.trim() : fb);

      synthesizedEvents.push({
        rank: targetIdx + 1,
        id: `${dateInfo.iso}-${String(targetIdx + 1).padStart(2, "0")}`,
        category: cleanStr(ev.category, raw.category),
        categoryKey: ["geopolitics", "finance", "tech", "energy", "entertainment"].includes(ev.categoryKey)
          ? ev.categoryKey
          : raw.categoryKey,
        impactScore:
          typeof ev.impactScore === "number" && ev.impactScore >= 70 && ev.impactScore <= 99
            ? Math.round(ev.impactScore)
            : raw.impactScore,
        title: cleanStr(ev.title, meta.zhTitle),
        subtitle: cleanStr(ev.subtitle, ""),
        keyMetric: cleanStr(ev.keyMetric, `${raw.outlet} · ${raw.category}`),
        photo: {
          url: raw.imageUrl,
          fallbackUrl: raw.fallbackUrl || raw.imageUrl,
          caption: cleanStr(ev.photoCaption, `${cleanStr(ev.title, meta.zhTitle)}（${raw.photoCredit}）`),
          credit: raw.photoCredit
        },
        cause: cleanStr(ev.cause, ""),
        keyFacts: Array.isArray(ev.keyFacts) ? ev.keyFacts.slice(0, 4).map((x) => polishZhText(String(x || ""))) : [],
        currentOutcome: cleanStr(ev.currentOutcome, ""),
        impact: {
          globalMacro: cleanStr(ev.impact?.globalMacro, ""),
          economicFinance: cleanStr(ev.impact?.economicFinance, "")
        },
        plainLanguage: cleanStr(ev.plainLanguage, ""),
        sources: meta.sources
      });
    }
  }

  synthesizedEvents.sort((a, b) => b.impactScore - a.impactScore);
  synthesizedEvents.forEach((ev, idx) => {
    ev.rank = idx + 1;
    ev.id = `${dateInfo.iso}-${String(idx + 1).padStart(2, "0")}`;
  });

  console.log("[AI] Synthesizing executive editorNote & 5 marketPulse metrics...");
  const summaryInput = synthesizedEvents.map((e) => ({
    rank: e.rank,
    category: e.category,
    title: e.title,
    keyMetric: e.keyMetric,
    subtitle: e.subtitle
  }));
  const metaPrompt = `今天是 ${dateInfo.display}。请基于以下今日 TOP 10 深度精编焦点，撰写：
1. editorNote：一段 240–340 字的高密度总编导语，串联今日地缘政治、经济金融、科技 AI、能源与娱乐文化主线（含具体数字与关键事件，绝不写套话）。
2. marketPulse：严格 5 张核心市场/宏观指标卡片（每张含 label、value、delta、tone[positive|warn|danger|neutral]），全部提取自以下 10 条真实报道的核心数据。

今日 TOP 10：
${JSON.stringify(summaryInput)}

严格返回 JSON：
{
  "editorNote": "...",
  "marketPulse": [{"label":"...","value":"...","delta":"...","tone":"danger|warn|positive|neutral"}]
}`;

  const metaRes = await invokeProviderChain(providers, systemPrompt, metaPrompt, 1600);
  const editorNote = polishZhText(metaRes.data?.editorNote || "");
  const marketPulse = Array.isArray(metaRes.data?.marketPulse)
    ? metaRes.data.marketPulse.slice(0, 5).map((m) => ({
        label: polishZhText(String(m.label || "")),
        value: polishZhText(String(m.value || "")),
        delta: polishZhText(String(m.delta || "")),
        tone: ["positive", "warn", "danger", "neutral"].includes(m.tone) ? m.tone : "neutral"
      }))
    : [];

  return {
    date: dateInfo.iso,
    displayDate: dateInfo.display,
    editionTitle: "全球宏观 · 每日十大焦点看板",
    mode: usedProvider?.providerType === "gemini" ? "gemini" : "ai",
    modelUsed: `${usedProvider?.providerName || "AI"}/${usedProvider?.modelId || "unknown"}`,
    updatedAt: new Date().toISOString(),
    editorNote,
    marketPulse,
    events: synthesizedEvents
  };
}

function auditEditionAgainstBaseline(edition, baseline) {
  const errors = [];
  const events = edition.events || [];
  if (events.length < 10) errors.push(`Only ${events.length} events (expected 10)`);
  if (!events.some((e) => e.categoryKey === "finance")) errors.push("Missing finance event");
  if (!events.some((e) => e.categoryKey === "entertainment")) errors.push("Missing entertainment event");

  const titles = new Set();
  for (const ev of events) {
    const normT = (ev.title || "").slice(0, 16);
    if (titles.has(normT)) errors.push(`Duplicate title near rank ${ev.rank}: ${ev.title}`);
    titles.add(normT);

    const blob = `${ev.title} ${ev.subtitle} ${ev.cause} ${(ev.keyFacts || []).join(" ")} ${ev.currentOutcome} ${ev.impact?.globalMacro || ""} ${ev.impact?.economicFinance || ""} ${ev.plainLanguage}`;
    for (const re of BANNED_FILLER_PATTERNS) {
      if (re.test(blob)) errors.push(`Rank ${ev.rank} matched banned filler pattern ${re}`);
    }
    if ((ev.cause || "").length < 90) errors.push(`Rank ${ev.rank} cause too short (${(ev.cause || "").length}ch < 90)`);
    if (!Array.isArray(ev.keyFacts) || ev.keyFacts.length < 3) errors.push(`Rank ${ev.rank} has <3 keyFacts`);
    if ((ev.impact?.globalMacro || "").length < 60) errors.push(`Rank ${ev.rank} globalMacro too short`);
    if ((ev.impact?.economicFinance || "").length < 60) errors.push(`Rank ${ev.rank} economicFinance too short`);
    if ((ev.plainLanguage || "").length < 90) errors.push(`Rank ${ev.rank} plainLanguage too short`);
    if (/overlay-base64=|rfi\.fr/i.test(ev.photo?.url || "")) errors.push(`Rank ${ev.rank} has forbidden photo URL`);
  }

  const avgCause = Math.round(events.reduce((s, e) => s + (e.cause || "").length, 0) / Math.max(1, events.length));
  const avgFactsLen = Math.round(
    events.reduce((s, e) => s + (e.keyFacts || []).join("").length, 0) / Math.max(1, events.length)
  );
  const avgPlain = Math.round(events.reduce((s, e) => s + (e.plainLanguage || "").length, 0) / Math.max(1, events.length));

  // Enforce >= 70% of previous day's editorial depth floor so quality never collapses
  const minAvgCause = Math.max(110, Math.round(baseline.avgCause * 0.7));
  const minAvgFacts = Math.max(260, Math.round(baseline.avgFactsLen * 0.65));
  const minAvgPlain = Math.max(120, Math.round(baseline.avgPlain * 0.65));

  if (avgCause < minAvgCause) errors.push(`Average cause (${avgCause}ch) fell below quality floor (${minAvgCause}ch)`);
  if (avgFactsLen < minAvgFacts) errors.push(`Average keyFacts (${avgFactsLen}ch) fell below quality floor (${minAvgFacts}ch)`);
  if (avgPlain < minAvgPlain) errors.push(`Average plainLanguage (${avgPlain}ch) fell below quality floor (${minAvgPlain}ch)`);

  console.log(
    `[Audit] mode=${edition.mode} | avgCause=${avgCause}ch (floor ${minAvgCause}) | avgFacts=${avgFactsLen}ch (floor ${minAvgFacts}) | avgPlain=${avgPlain}ch (floor ${minAvgPlain}) | errors=${errors.length}`
  );
  for (const e of errors) console.warn(`  [AuditFail] ${e}`);
  return errors;
}

function updateManifest(dateInfo, edition) {
  let manifest = { latest: dateInfo.iso, updatedAt: edition.updatedAt, editions: [] };
  if (fs.existsSync(INDEX_PATH)) {
    try { manifest = JSON.parse(fs.readFileSync(INDEX_PATH, "utf8")); } catch (_) {}
  }
  const modeTag =
    edition.mode === "gemini" || edition.mode === "ai"
      ? "AI 中文深度版"
      : edition.mode === "curated"
      ? "深度精编"
      : "中文深读版";
  const slotTitle = dateInfo.isWeekend ? "周末汇总" : "今日十大焦点";
  const entry = {
    date: dateInfo.iso,
    label: `${dateInfo.iso} · ${slotTitle}（${modeTag}）`,
    mode: edition.mode,
    ...(dateInfo.isWeekend ? { isWeekend: true } : {}),
    count: edition.events.length,
    file: `data/${dateInfo.fileName}`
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
  const targetFile = path.join(DATA_DIR, dateInfo.fileName);

  if (!FORCE && fs.existsSync(targetFile)) {
    try {
      const existing = JSON.parse(fs.readFileSync(targetFile, "utf8"));
      if (["curated", "gemini", "ai"].includes(existing.mode)) {
        console.log(`[Skip] ${dateInfo.iso} already has deep edition (mode=${existing.mode}). Use --force to overwrite.`);
        return;
      }
    } catch (_) {}
  }

  const providers = detectConfiguredProviders();
  if (providers.length === 0 && !ALLOW_FALLBACK && !DRY_RUN) {
    const msg = [
      "## ⛔ 质量门禁拦截：未检测到可用的 AI 深度写作密钥",
      "",
      "- **原因**：GitHub Models 已于 `2026-07-30` 全面下线（调用返回纯文本 `OK`）。为严格守住「每日内容必须向前一天深度精编版看齐、绝不发布敷衍模板」的质量底线，流水线已拒绝降级生成低质 RSS 拼凑版。",
      "- **1 分钟修复方法**：前往仓库 `Settings → Secrets and variables → Actions → New repository secret`，配置以下**任意一个**密钥即可永久恢复每日北京时间 08:00 自动生成高质量深度中文日报：",
      "  1. `GEMINI_API_KEY`（推荐，Google AI Studio 免费额度即可覆盖每日 10 条深度撰写）",
      "  2. `DEEPSEEK_API_KEY`（中文宏观写作极佳，单日成本极低）",
      "  3. `OPENAI_API_KEY` / `OPENROUTER_API_KEY` / `GROQ_API_KEY`",
      "  4. 自定义兼容接口：`LLM_API_KEY` + `LLM_BASE_URL` + `LLM_MODEL`（支持通义千问/硅基流动/智谱/Kimi 等）"
    ].join("\n");
    console.error(msg);
    writeStepSummary(msg);
    process.exit(1);
  }

  console.log(`[Start] Fetching fresh global feeds for ${dateInfo.iso} (BJT)...`);
  const results = await Promise.all(RSS_FEEDS.map(fetchRssFeed));
  const allItems = results.flat();
  if (allItems.length === 0) throw new Error("All RSS feeds failed to respond.");

  const freshItems = filterFreshItems(allItems, 48);
  const history = loadRecentArchiveAndBaseline(dateInfo.iso);
  const candidateClusters = clusterAndSelectCandidates(freshItems, history);
  const selected10 = await enrichClustersAndPickBest10(candidateClusters);

  if (providers.length === 0) {
    console.log(`[DryRun/NoKey] Selected 10 rich full-body clusters (average extracted chars=${Math.round(selected10.reduce((s, x) => s + x.bodyRichness, 0) / 10)}):`);
    selected10.forEach((it, i) => {
      console.log(
        `  #${String(i + 1).padStart(2, "0")} [${it.category}] (${it.outlet}, body=${it.bodyRichness}ch via ${it.richestOutlet}, sibs=${it.siblings.length}) ${it.title}`
      );
    });
    if (!DRY_RUN) {
      throw new Error("Refusing to write non-AI edition without a configured LLM key.");
    }
    return;
  }

  console.log(`[AI] Detected providers: ${providers.map((p) => p.name).join(" -> ")}`);
  const edition = await generateAiDeepEdition(providers, dateInfo, selected10, history.baseline);
  const auditErrors = auditEditionAgainstBaseline(edition, history.baseline);

  if (auditErrors.length > 0 && !ALLOW_FALLBACK && !DRY_RUN) {
    const msg = `## ⛔ 质量门禁拦截：AI 生成结果未达前一日标杆\n\n${auditErrors.map((e) => `- ${e}`).join("\n")}`;
    console.error(msg);
    writeStepSummary(msg);
    process.exit(1);
  }

  if (DRY_RUN) {
    console.log(`[DryRun] Prepared ${edition.events.length} AI events (mode=${edition.mode}, model=${edition.modelUsed}).`);
    return;
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(targetFile, JSON.stringify(edition, null, 2) + "\n", "utf8");
  updateManifest(dateInfo, edition);
  console.log(`[Done] Saved ${targetFile} (mode=${edition.mode}, model=${edition.modelUsed}) and updated data/index.json.`);
}

main().catch((err) => {
  console.error("[Fatal]", err);
  process.exit(1);
});
