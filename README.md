# 拾光集 · 极简博客

一个**零框架、零依赖**的静态个人博客：Markdown 写文章，构建脚本生成 HTML，托管在 GitHub Pages。

## 特性

- 纯静态，首屏无外部请求，秒开
- 深浅双主题（跟随系统 / 手动切换，记忆偏好）
- 响应式，移动端优先
- 文章目录、阅读进度、上一篇 / 下一篇
- 标签筛选、阅读时长、字数统计
- RSS / sitemap 自动生成
- 构建只依赖 Node.js 内置模块

## 本地使用

```bash
npm run build     # 把 content/posts/*.md 生成到根目录
npm run dev       # 启动本地预览 http://localhost:4173
npm run auth      # GitHub 网页授权（设备码，浏览器输 8 位码即可）
npm run deploy    # 部署到 GitHub Pages
```

`npm run auth` 会把凭证写到 `.gh-token`（已加入 `.gitignore`，不会上传）。也可以直接设置环境变量：

```bash
$env:GITHUB_TOKEN="ghp_xxx"; npm run deploy
```

## 写一篇新文章

在 `content/posts/` 下新建文件，命名 `YYYY-MM-DD-英文slug.md`：

```md
---
title: "文章标题"
date: "2026-12-01"
summary: "出现在列表里的一句话摘要"
tags: ["随笔", "设计"]
---

正文用 Markdown 写。
```

然后运行 `npm run build`，新文章会自动出现在首页与文章列表。

## 自定义

- **站名、简介、导航、联系方式**：编辑 `site.config.mjs`
- **颜色、字体、间距**：编辑 `assets/style.css` 顶部的设计变量
- **「关于」页面**：编辑 `build.mjs` 中的 `pageAbout`

## 目录结构

```
├─ content/posts/      # 文章（Markdown）
├─ assets/             # 样式、脚本、图标
├─ build.mjs           # 静态生成器
├─ server.mjs          # 本地预览服务器
├─ deploy.mjs          # GitHub Pages 一键部署
├─ site.config.mjs     # 站点配置
└─ *.html              # 生成产物
```

## 部署

推送到 GitHub 后，在仓库 **Settings → Pages** 中选择 `Deploy from a branch` → `main` / `/ (root)` 即可。
也可以直接运行 `npm run deploy`（会通过 GitHub API 自动建仓、推送并开启 Pages）。
