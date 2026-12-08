// ─────────────────────────────────────────────────────────────
//  站点配置：改这里就能改站名、简介、导航、页脚
//  改完运行  npm run build  重新生成页面
// ─────────────────────────────────────────────────────────────
export default {
  // 站点信息
  name: "拾光集",
  tagline: "写点有用的东西，也记点想记住的。",
  description: "一个关于代码、设计与日常的极简博客。",
  author: "站长",
  email: "hello@example.com",
  repo: "https://github.com/67lxy/my-blog", // 部署后会自动填成 https://github.com/<用户名>/my-blog
  url: "https://67lxy.github.io/my-blog/", // 部署后自动更新，用于 RSS/sitemap

  // 首页 Hero 区
  hero: {
    eyebrow: "你好，我是",
    title: "一名喜欢做减法的人。",
    intro:
      "我写代码，也写字。这里收集我在工程、设计与生活里的一些片段——不追热点，只留下值得回看的部分。",
  },

  // 导航（必须与页面文件名对应）
  nav: [
    { label: "首页", href: "index.html", key: "home" },
    { label: "文章", href: "posts.html", key: "posts" },
    { label: "关于", href: "about.html", key: "about" },
  ],

  // 首页「精选文章」：填 slug（content/posts 下的文件名），留空数组则自动用最新 3 篇
  featured: [],
  featuredCount: 3,

  // 页脚
  footer: {
    note: "用心写作，慢慢更新。",
    copyright: "拾光集",
  },
};
