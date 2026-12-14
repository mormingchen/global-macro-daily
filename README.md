# 全球宏观 · 每日十大焦点看板 (Global Macro Daily)

在线访问地址（GitHub Pages）：**https://mormingchen.github.io/global-macro-daily/**

## 核心特性

1. **每日全球 TOP 01–TOP 10 影响力排行**
   - 严选全球真实热点事件，至少涵盖经济金融与娱乐文化维度。
   - 每条事件结构化拆解为：**起因与背景 → 重点内容与核心数据 → 当前结果 → 双视角影响（全球宏观 vs 经济金融）→ 给普通人看的「说人话版」大白话解读**。
2. **100% 真实新闻实拍照片 & 权威信源**
   - 严禁使用 AI 生成图片；全部采用 Reuters、AP、PA、AFP、The Guardian、Al Jazeera、The Straits Times 等权威媒体真实新闻实拍图并标注图源 Credit。
   - 每条新闻附带 2–3 条可点击直达原文的权威媒体 Source 链接。
3. **交互式宏观术语标注 & 速查词典**
   - 自动识别正文中 37+ 高频宏观金融、地缘贸易、能源科技与行业专业术语及英文简称（如 `G20`、`DXY`、`25bp`、`JGB`、`IRGC`、`CapEx`、`CDS`、`IMAX` 等），自动加虚线下划线。
   - 桌面悬停 / 手机轻点弹出**视口防遮挡释义小窗**，完整解释核心含义与宏观实战意义，并内置可搜索分类的「术语速查词典」。
4. **一键自动每日更新 & 北京时间 08:00 云端自动化**
   - **前端一键联网更新**：点击右上角「每日更新」按钮，无需任何手动复制粘贴，直接联网同步最新归档并实时抓取全球五大主流媒体（BBC、The Guardian、CNBC、NYT、Al Jazeera + Variety）实拍头条。
   - **GitHub Actions 每日定时更新**：`.github/workflows/daily-update.yml` 每天 UTC 00:00（**北京时间 08:00**）自动运行 `scripts/daily_update.mjs` 更新归档并重新部署 GitHub Pages。
     - 若在仓库 `Settings → Secrets and variables → Actions` 配置 `GEMINI_API_KEY`，云端自动基于实时抓回的真实新闻与实拍图生成全中文深度宏微观研报；
     - 未配置时自动无缝拉取全球五大主流媒体实时 RSS 实拍头条兜底。
5. **极简报刊级体验**
   - 支持 **浅色报刊 / 深色终端** 双主题切换；
   - 支持 **聚焦深读 / 全景十条** 视图切换与分类筛选；
   - 支持 **历史日期归档切换**；
   - 支持 **一键导出 / 复制 Markdown 笔记**（兼容 Obsidian / Notion / 飞书）。

## 本地运行与测试

```bash
# 试运行每日抓取脚本（不覆盖本地归档）
node scripts/daily_update.mjs --dry-run --force

# 本地静态预览
python3 -m http.server 8080
```
