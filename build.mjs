#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
//  静态博客生成器（零依赖）
//  用法：npm run build
//  内容：content/posts/*.md  →  根目录 *.html
// ─────────────────────────────────────────────────────────────
import { readFileSync, writeFileSync, readdirSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import site from "./site.config.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const POSTS_DIR = join(ROOT, "content", "posts");
const BUILD_TIME = new Date();

/* ── 工具 ─────────────────────────────────────────────── */
const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const pad = (n) => String(n).padStart(2, "0");

function formatDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${y} 年 ${m} 月 ${d} 日`;
}

function formatCN(iso, dateObj) {
  const d = dateObj || new Date(iso + "T00:00:00");
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/* ── Frontmatter ──────────────────────────────────────── */
function parseFrontmatter(raw, file) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) throw new Error(`[${file}] 缺少 frontmatter（--- 包裹的头部）`);
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if (val.startsWith("[") && val.endsWith("]")) {
      meta[key] = val
        .slice(1, -1)
        .split(",")
        .map((s) => s.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    } else {
      meta[key] = val.replace(/^["']|["']$/g, "");
    }
  }
  return { meta, body: raw.slice(m[0].length) };
}

/* ── Markdown 渲染 ────────────────────────────────────── */
function inline(text) {
  // 行内代码先占位，避免其中的字符被后续规则误伤
  const codes = [];
  text = text.replace(/`([^`]+)`/g, (_, c) => {
    codes.push(`<code>${esc(c)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  text = esc(text)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img src="$2" alt="$1" loading="lazy">')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>");
  return text.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

function renderMarkdown(src) {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;
  let inFence = false;
  let fenceLang = "";
  let fenceBuf = [];
  let inList = null; // "ul" | "ol"
  let paraBuf = [];
  let quoteBuf = [];

  const flushPara = () => {
    if (!paraBuf.length) return;
    out.push(`<p>${inline(paraBuf.join(" "))}</p>`);
    paraBuf = [];
  };
  const closeList = () => {
    if (inList) {
      out.push(`</${inList}>`);
      inList = null;
    }
  };
  const flushQuote = () => {
    if (!quoteBuf.length) return;
    out.push(`<blockquote>${renderMarkdown(quoteBuf.join("\n"))}</blockquote>`);
    quoteBuf = [];
  };
  const flushAll = () => {
    flushPara();
    flushQuote();
    closeList();
  };

  while (i < lines.length) {
    const line = lines[i];

    // 代码块
    if (line.trim().startsWith("```")) {
      if (!inFence) {
        flushAll();
        inFence = true;
        fenceLang = line.trim().slice(3).trim();
        fenceBuf = [];
      } else {
        inFence = false;
        out.push(renderCodeBlock(fenceBuf.join("\n"), fenceLang));
        fenceBuf = [];
      }
      i++;
      continue;
    }
    if (inFence) {
      fenceBuf.push(line);
      i++;
      continue;
    }

    // 引用
    if (line.startsWith(">")) {
      flushPara();
      closeList();
      quoteBuf.push(line.replace(/^>\s?/, ""));
      i++;
      continue;
    }
    flushQuote();

    // 空行
    if (!line.trim()) {
      flushPara();
      closeList();
      i++;
      continue;
    }

    // 分隔线
    if (/^(\s*[-*_]\s*){3,}$/.test(line)) {
      flushPara();
      closeList();
      out.push("<hr>");
      i++;
      continue;
    }

    // 标题
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      flushPara();
      closeList();
      const level = h[1].length;
      const id = slugify(h[2]);
      out.push(`<h${level} id="${id}">${inline(h[2])}</h${level}>`);
      i++;
      continue;
    }

    // 无序列表
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    if (ul) {
      flushPara();
      if (inList !== "ul") {
        closeList();
        out.push("<ul>");
        inList = "ul";
      }
      out.push(`<li>${inline(ul[1])}</li>`);
      i++;
      continue;
    }

    // 有序列表
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ol) {
      flushPara();
      if (inList !== "ol") {
        closeList();
        out.push("<ol>");
        inList = "ol";
      }
      out.push(`<li>${inline(ol[1])}</li>`);
      i++;
      continue;
    }

    // 原始 HTML 块（<figure> 等）
    if (/^\s*<(\/?)(figure|figcaption|div|iframe|table|video|picture)\b/i.test(line)) {
      flushPara();
      closeList();
      while (i < lines.length && lines[i].trim()) {
        out.push(lines[i]);
        i++;
      }
      continue;
    }

    // 段落
    closeList();
    paraBuf.push(line.trim());
    i++;
  }
  flushAll();
  return out.join("\n");
}

function slugify(text) {
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[`*_~\[\]()>#.!?,:;"'“”‘’]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "section";
}

/* ── 极简语法高亮 ─────────────────────────────────────
   先 esc 再分词。规则顺序即优先级：字符串最先，其次注释，
   再次关键字/数字。每个字符只归属于一个 token，避免嵌套
   span 把词法拆碎（这是手写高亮最常见的坑）。
   "fmt" 标记可跨占位继续匹配：json 的 key 规则需要跨串匹配冒号。
   ─────────────────────────────────────────────────────── */
const KEYWORD_RE =
  /\b(?:const|let|var|function|return|if|else|for|while|new|class|import|export|from|async|await|try|catch|throw|typeof|instanceof|of|in|this|true|false|null|undefined|NaN)\b/;

const LANG_RULES = {
  js: [
    [/(?:&quot;(?:\\.|[^&\\])*&quot;|&#39;(?:\\.|[^&\\])*&#39;|`(?:\\.|[^`\\])*`)/g, "s"],
    [/(&quot;|&#39;|`)/g, "s", "fmt"],
    [/(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g, "c"],
    [KEYWORD_RE, "k"],
    [/\b\d+(?:\.\d+)?\b/g, "n"],
  ],
  css: [
    [/(?:&quot;(?:\\.|[^&\\])*&quot;|&#39;(?:\\.|[^&\\])*&#39;)/g, "s"],
    [/(?:\/\*[\s\S]*?\*\/)/g, "c"],
    [/(&amp;#[\w-]+|&amp;#[\w-]+\b|--[\w-]+)/g, "n"],
    [/(?:^|[\s,;{}])([.#][\w-]+|@[\w-]+|:[\w-]+)/g, "k"],
  ],
  html: [
    [/(&lt;\/?[\w-]+)/g, "k"],
    [/(&gt;)/g, "k"],
    [/([\w-]+)=/g, "a"],
  ],
  json: [
    [/(?:&quot;(?:\\.|[^&\\])*&quot;)\s*:/g, "k", "fmt"],
    [/(&quot;(?:\\.|[^&\\])*&quot;)/g, "s"],
    [/\b(?:true|false|null)\b/g, "b"],
  ],
  md: [
    [/(?:\*\*[^*]+\*\*)/g, "k"],
    [/(?:`[^`]+`)/g, "s"],
  ],
};

const LANG_ALIAS = {
  javascript: "js",
  jsx: "js",
  typescript: "js",
  tsx: "js",
  ts: "js",
  jsonc: "json",
  markup: "html",
  xml: "html",
  scss: "css",
  less: "css",
  bash: "sh",
  shell: "sh",
  powershell: "sh",
  md: "md",
  markdown: "md",
  text: null,
  plain: null,
  txt: null,
};

function highlight(code, lang) {
  let key = String(lang || "").toLowerCase();
  key = LANG_ALIAS[key] ?? key;
  const rules = LANG_RULES[key];
  if (!rules) return esc(code);

  const text = esc(code);
  const owners = new Uint8Array(text.length).fill(255);

  // 规则顺序即优先级：先匹配到的字符被“占用”，后续规则不得覆盖
  rules.forEach(([re, cls], ruleIdx) => {
    for (const m of text.matchAll(new RegExp(re.source, "g"))) {
      if (!m[0]) continue;
      // 有捕获组时只高亮捕获部分，避免把前导空格也染上颜色
      const start = m[1] !== undefined && m.index !== undefined ? m.index + m[0].indexOf(m[1]) : m.index;
      const end = start + (m[1] !== undefined ? m[1].length : m[0].length);
      let free = true;
      for (let i = start; i < end; i++) {
        if (owners[i] !== 255) {
          free = false;
          break;
        }
      }
      if (!free) continue;
      for (let i = start; i < end; i++) owners[i] = ruleIdx;
    }
  });

  let out = "";
  let open = 255;
  for (let i = 0; i < text.length; i++) {
    const owner = owners[i];
    if (owner !== open) {
      if (open !== 255) out += "</span>";
      if (owner !== 255) out += `<span class="tok-${rules[owner][1]}">`;
      open = owner;
    }
    out += text[i];
  }
  if (open !== 255) out += "</span>";
  return out;
}

function renderCodeBlock(code, lang) {
  const label = lang ? `<span class="code-lang">${esc(lang)}</span>` : "";
  return `<div class="code-block">${label}<pre><code class="lang-${esc(lang || "text")}">${highlight(code, lang)}</code></pre></div>`;
}

/* ── 读取文章 ─────────────────────────────────────────── */
function readPosts() {
  const files = readdirSync(POSTS_DIR).filter((f) => f.endsWith(".md"));
  const posts = files.map((file) => {
    const raw = readFileSync(join(POSTS_DIR, file), "utf8");
    const { meta, body } = parseFrontmatter(raw, file);
    if (!meta.title) throw new Error(`[${file}] frontmatter 缺少 title`);
    if (!meta.date) throw new Error(`[${file}] frontmatter 缺少 date（YYYY-MM-DD）`);
    const cjk = (body.match(/[\u4e00-\u9fa5]/g) || []).length;
    const latin = (body.match(/[A-Za-z0-9]+/g) || []).length;
    const wordCount = cjk + latin;
    // 中文约 320 字/分钟，英文约 200 词/分钟
    const minutes = Math.max(1, Math.round(cjk / 320 + latin / 200));
    return {
      slug: basename(file, ".md").replace(/^\d{4}-\d{2}-\d{2}-/, ""),
      title: meta.title,
      date: meta.date,
      summary: meta.summary || "",
      tags: meta.tags || [],
      draft: meta.draft === "true",
      body,
      html: renderMarkdown(body),
      minutes,
      words: wordCount,
    };
  });
  return posts
    .filter((p) => !p.draft)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/* ── 页面模板 ─────────────────────────────────────────── */
function navHTML(current) {
  return site.nav
    .map((item) => {
      const active = item.key === current ? ' class="active"' : "";
      const aria = item.key === current ? ' aria-current="page"' : "";
      return `<a href="${item.href}"${active}${aria}>${item.label}</a>`;
    })
    .join("");
}

function layout({ title, description, current, content, extraClass = "" }) {
  const fullTitle = title ? `${title} · ${site.name}` : `${site.name} — ${site.tagline}`;
  const desc = description || site.description;
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${esc(desc)}">
<meta name="theme-color" content="#f7f5f0">
<meta property="og:title" content="${esc(fullTitle)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<title>${esc(fullTitle)}</title>
<link rel="icon" href="assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/style.css">
<script>
  (function () {
    try {
      var saved = localStorage.getItem("theme");
      var theme = saved || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
      document.documentElement.setAttribute("data-theme", theme);
    } catch (e) {}
  })();
</script>
</head>
<body class="${extraClass}">
<div class="grain" aria-hidden="true"></div>
<a class="skip-link" href="#main">跳到正文</a>

<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="index.html">
      <span class="brand-mark" aria-hidden="true">${esc(site.name.slice(0, 1))}</span>
      <span class="brand-name">${esc(site.name)}</span>
    </a>
    <nav class="nav" aria-label="主导航">${navHTML(current)}</nav>
    <button class="theme-toggle" type="button" aria-label="切换深色模式" title="切换深浅色">
      <svg class="icon-sun" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
      <svg class="icon-moon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
    </button>
  </div>
</header>

<main id="main">
${content}
</main>

<footer class="site-footer">
  <div class="wrap footer-inner">
    <p class="footer-note">${esc(site.footer.note)}</p>
    <p class="footer-meta">© ${BUILD_TIME.getFullYear()} ${esc(site.footer.copyright)} · 由 Markdown 驱动</p>
  </div>
</footer>

<script src="assets/app.js"></script>
</body>
</html>
`;
}

function postCard(post, index = 0) {
  return `<li class="post-item reveal" style="--delay:${index * 60}ms">
  <a class="post-link" href="post-${post.slug}.html">
    <time class="post-date" datetime="${post.date}">${formatDate(post.date)}</time>
    <span class="post-title">${esc(post.title)}</span>
    ${post.summary ? `<span class="post-summary">${esc(post.summary)}</span>` : ""}
    <span class="post-meta">
      ${post.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}
      <span class="dot" aria-hidden="true">·</span>
      <span>${post.minutes} 分钟阅读</span>
    </span>
  </a>
</li>`;
}

function postList(posts, start = 0) {
  return `<ul class="post-list">${posts.map((p, i) => postCard(p, start + i)).join("\n")}</ul>`;
}

/* ── 首页 ─────────────────────────────────────────────── */
function pageIndex(posts) {
  const hero = site.featured?.length
    ? posts.find((p) => site.featured.includes(p.slug)) || posts[0]
    : posts[0];
  const rest = posts.filter((p) => p !== hero).slice(0, 4);
  const years = [...new Set(posts.map((p) => p.date.slice(0, 4)))].length;

  const content = `<section class="hero">
  <div class="wrap">
    <p class="hero-eyebrow reveal">${esc(site.hero.eyebrow)} <span class="accent">${esc(site.author)}</span></p>
    <h1 class="hero-title reveal" style="--delay:80ms">${esc(site.hero.title)}</h1>
    <p class="hero-intro reveal" style="--delay:160ms">${esc(site.hero.intro)}</p>
    <div class="hero-actions reveal" style="--delay:240ms">
      <a class="btn" href="posts.html">浏览全部文章</a>
      <a class="btn btn-ghost" href="about.html">关于我</a>
    </div>
  </div>
</section>

<section class="section reveal">
  <div class="wrap">
    <a class="featured" href="post-${hero.slug}.html">
      <span class="featured-label">最新一篇</span>
      <h2 class="featured-title">${esc(hero.title)}</h2>
      <p class="featured-summary">${esc(hero.summary)}</p>
      <span class="featured-meta">
        <time datetime="${hero.date}">${formatDate(hero.date)}</time>
        <span class="dot" aria-hidden="true">·</span>
        <span>${hero.minutes} 分钟阅读</span>
        <span class="featured-arrow" aria-hidden="true">→</span>
      </span>
    </a>
  </div>
</section>

<section class="section reveal">
  <div class="wrap">
    <div class="section-head">
      <h2 class="section-title">最近更新</h2>
      <a class="section-link" href="posts.html">全部 ${posts.length} 篇 →</a>
    </div>
    ${rest.length ? postList(rest, 1) : '<p class="muted">更多文章正在路上。</p>'}
  </div>
</section>

<section class="stats reveal">
  <div class="wrap stats-inner">
    <div class="stat"><span class="stat-num">${posts.length}</span><span class="stat-label">篇文章</span></div>
    <div class="stat"><span class="stat-num">${years}</span><span class="stat-label">个年头的记录</span></div>
    <div class="stat"><span class="stat-num">${posts.reduce((s, p) => s + p.words, 0).toLocaleString("zh-CN")}</span><span class="stat-label">字</span></div>
  </div>
</section>`;

  return layout({
    title: "",
    current: "home",
    content,
    extraClass: "home",
  });
}

/* ── 文章列表页 ───────────────────────────────────────── */
function pagePosts(posts) {
  const tags = [...new Set(posts.flatMap((p) => p.tags))];
  const years = [...new Set(posts.map((p) => p.date.slice(0, 4)))];

  const archive = years
    .map((year) => {
      const list = posts
        .filter((p) => p.date.startsWith(year))
        .map(
          (p) => `<li class="archive-item" data-tags="${esc(p.tags.join(" "))}">
      <a href="post-${p.slug}.html">
        <time class="archive-date" datetime="${p.date}"><span class="archive-month">${p.date.slice(5, 7)}</span><span class="archive-day">${p.date.slice(8, 10)}</span></time>
        <span class="archive-title">${esc(p.title)}</span>
        <span class="archive-arrow" aria-hidden="true">→</span>
      </a>
    </li>`
        )
        .join("\n    ");
      return `<section class="archive-year">
    <h2 class="archive-year-title">${year}</h2>
    <ul class="archive-list">
    ${list}
    </ul>
  </section>`;
    })
    .join("\n  ");

  const content = `<section class="page-head">
  <div class="wrap">
    <p class="eyebrow">Archive</p>
    <h1 class="page-title">全部文章</h1>
    <p class="page-desc">共 ${posts.length} 篇，${years.length} 个年头。按时间倒序排列，慢慢读。</p>
  </div>
</section>

<section class="section">
  <div class="wrap">
    <div class="filter-bar" role="group" aria-label="按标签筛选">
      <button class="chip is-active" data-filter="all" type="button">全部</button>
      ${tags.map((t) => `<button class="chip" data-filter="${esc(t)}" type="button">${esc(t)}</button>`).join("\n      ")}
    </div>
    <div id="archive-wrap">
      ${archive}
    </div>
    <p class="empty-hint" id="empty-hint" hidden>这个标签下还没有文章。</p>
  </div>
</section>`;

  return layout({ title: "全部文章", current: "posts", content });
}

/* ── 文章详情 ─────────────────────────────────────────── */
function pagePost(post, prev, next) {
  const toc = [...post.body.matchAll(/^(##|###)\s+(.*)$/gm)];
  const tocHTML =
    toc.length >= 3
      ? `<aside class="toc" aria-label="目录">
    <p class="toc-title">目录</p>
    <ol>
      ${toc
        .map(
          (m) =>
            `<li class="toc-${m[1].length === 2 ? "h2" : "h3"}"><a href="#${slugify(m[2])}">${esc(
              m[2].replace(/[*`_]/g, "")
            )}</a></li>`
        )
        .join("\n      ")}
    </ol>
  </aside>`
      : "";

  const content = `<div class="reading-progress" aria-hidden="true"><span></span></div>

<article class="post">
  <header class="post-head wrap-narrow">
    <a class="back-link" href="posts.html">← 返回文章列表</a>
    <h1 class="article-title">${esc(post.title)}</h1>
    <div class="article-meta">
      <time datetime="${post.date}">${formatDate(post.date)}</time>
      <span class="dot" aria-hidden="true">·</span>
      <span>${post.minutes} 分钟阅读</span>
      ${post.tags.map((t) => `<a class="tag tag-link" href="posts.html?tag=${encodeURIComponent(t)}">${esc(t)}</a>`).join("")}
    </div>
  </header>

  <div class="article-layout wrap">
    <div class="article-body">
      ${post.html}
    </div>
    ${tocHTML}
  </div>

  <nav class="post-nav wrap-narrow" aria-label="上一篇 / 下一篇">
    ${
      next
        ? `<a class="post-nav-item post-nav-prev" href="post-${next.slug}.html"><span class="post-nav-label">← 上一篇</span><span class="post-nav-title">${esc(next.title)}</span></a>`
        : `<span class="post-nav-item is-empty"></span>`
    }
    ${
      prev
        ? `<a class="post-nav-item post-nav-next" href="post-${prev.slug}.html"><span class="post-nav-label">下一篇 →</span><span class="post-nav-title">${esc(prev.title)}</span></a>`
        : `<span class="post-nav-item is-empty"></span>`
    }
  </nav>
</article>`;

  return layout({
    title: post.title,
    description: post.summary || `${post.title} — ${site.name}`,
    current: "posts",
    content,
    extraClass: "reading",
  });
}

/* ── 关于页 ───────────────────────────────────────────── */
function pageAbout(posts) {
  const content = `<section class="page-head">
  <div class="wrap">
    <p class="eyebrow">About</p>
    <h1 class="page-title">关于这个站，和写字的人</h1>
  </div>
</section>

<section class="section about-body">
  <div class="wrap-narrow prose">
    <p class="lead">你好，我是${esc(site.author)}。一个白天写代码、晚上写点别的的人。</p>

    <p>这个地方叫「${esc(site.name)}」，用来存放那些值得被认真写下来的东西：工程上的思考、设计上的取舍，以及一些没什么用但很想记住的日常。</p>

    <h2>我在做什么</h2>
    <p>写软件，也关心软件如何被人阅读。我喜欢把复杂的东西拆简单，把啰嗦的东西说短。这个博客本身就是一次这样的练习——它没有框架、没有追踪、没有广告，只有文字。</p>

    <h2>这个站怎么来的</h2>
    <p>纯静态，零依赖，Markdown 写作。构建脚本把 <code>content/posts/</code> 里的每一篇渲染成 HTML，托管在 GitHub Pages 上。源码是公开的，欢迎交流。</p>

    <h2>联系我</h2>
    <ul class="contact-list">
      <li><span>邮箱</span><a href="mailto:${esc(site.email)}">${esc(site.email)}</a></li>
      ${
        site.repo
          ? `<li><span>GitHub</span><a href="${esc(site.repo)}" target="_blank" rel="noopener noreferrer">${esc(site.repo.replace("https://github.com/", ""))}</a></li>`
          : ""
      }
    </ul>

    <blockquote>写下来，才知道自己到底懂没懂。</blockquote>

    <p class="muted">这个站目前有 ${posts.length} 篇文章，最后更新于 ${formatDate(BUILD_TIME.toISOString().slice(0, 10))}。</p>
  </div>
</section>`;

  return layout({ title: "关于", current: "about", content });
}

/* ── 静态资源 ─────────────────────────────────────────── */
const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#1c1b19"/>
  <circle cx="32" cy="32" r="17" fill="none" stroke="#d06b4e" stroke-width="3"/>
  <circle cx="32" cy="32" r="6" fill="#d06b4e"/>
</svg>`;

/* ── 写入 ─────────────────────────────────────────────── */
function write(name, content) {
  writeFileSync(join(ROOT, name), content, "utf8");
  console.log("  ✓", name);
}

function cleanOld() {
  for (const f of readdirSync(ROOT)) {
    if (/^post-.*\.html$/.test(f) || /^(index|posts|about|feed|sitemap)\.(html|xml)$/.test(f)) {
      rmSync(join(ROOT, f), { force: true });
    }
  }
}

function build() {
  console.log(`\n▸ 构建 ${site.name}\n`);
  cleanOld();
  const posts = readPosts();
  if (!posts.length) throw new Error("content/posts 下没有可发布的文章");

  write("index.html", pageIndex(posts));
  write("posts.html", pagePosts(posts));
  posts.forEach((post, i) => {
    write(`post-${post.slug}.html`, pagePost(post, posts[i - 1], posts[i + 1]));
  });
  write("about.html", pageAbout(posts));

  // 站点地图与 feed
  const base = site.url.replace(/\/$/, "");
  write(
    "sitemap.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${base}/</loc></url>
  <url><loc>${base}/posts.html</loc></url>
  <url><loc>${base}/about.html</loc></url>
${posts.map((p) => `  <url><loc>${base}/post-${p.slug}.html</loc><lastmod>${p.date}</lastmod></url>`).join("\n")}
</urlset>
`
  );
  write(
    "feed.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>${esc(site.name)}</title>
  <link>${base}/</link>
  <description>${esc(site.description)}</description>
  <language>zh-CN</language>
  <lastBuildDate>${BUILD_TIME.toUTCString()}</lastBuildDate>
${posts
  .slice(0, 20)
  .map(
    (p) => `  <item>
    <title>${esc(p.title)}</title>
    <link>${base}/post-${p.slug}.html</link>
    <guid>${base}/post-${p.slug}.html</guid>
    <pubDate>${new Date(p.date + "T00:00:00").toUTCString()}</pubDate>
    <description>${esc(p.summary)}</description>
  </item>`
  )
  .join("\n")}
</channel>
</rss>
`
  );

  // 兜底：保证目录存在
  mkdirSync(join(ROOT, "assets"), { recursive: true });

  console.log(`\n✓ 完成：${posts.length} 篇文章\n`);
}

build();
