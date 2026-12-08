/* ============================================================
   拾光集 · 交互脚本
   职责：主题切换 / 滚动状态 / 阅读进度 / 标签筛选 / 目录高亮
   ============================================================ */
(function () {
  "use strict";

  /* ── 主题切换 ─────────────────────────────────────── */
  var root = document.documentElement;
  var toggle = document.querySelector(".theme-toggle");
  if (toggle) {
    toggle.addEventListener("click", function () {
      var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try {
        localStorage.setItem("theme", next);
      } catch (e) {}
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", next === "dark" ? "#161513" : "#f7f5f0");
    });
  }

  /* ── 顶部导航滚动状态 ─────────────────────────────── */
  var header = document.querySelector(".site-header");
  var lastScrolled = null;
  function onScroll() {
    if (!header) return;
    var scrolled = window.scrollY > 8;
    if (scrolled !== lastScrolled) {
      header.classList.toggle("is-scrolled", scrolled);
      lastScrolled = scrolled;
    }
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* ── 阅读进度条 ───────────────────────────────────── */
  var progressBar = document.querySelector(".reading-progress span");
  if (progressBar) {
    var article = document.querySelector(".article-body");
    var update = function () {
      if (!article) return;
      var rect = article.getBoundingClientRect();
      var total = article.offsetHeight - window.innerHeight + 200;
      var passed = -rect.top + 200;
      var ratio = total <= 0 ? 1 : Math.min(1, Math.max(0, passed / total));
      progressBar.style.transform = "scaleX(" + ratio + ")";
    };
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    update();
  }

  /* ── 标签筛选 ─────────────────────────────────────── */
  var chips = document.querySelectorAll(".chip[data-filter]");
  if (chips.length) {
    var items = document.querySelectorAll(".archive-item");
    var years = document.querySelectorAll(".archive-year");
    var emptyHint = document.getElementById("empty-hint");

    var applyFilter = function (tag) {
      var shown = 0;
      items.forEach(function (item) {
        var tags = (item.getAttribute("data-tags") || "").split(/\s+/);
        var match = tag === "all" || tags.indexOf(tag) !== -1;
        item.hidden = !match;
        if (match) shown++;
      });
      // 某一年下没有可见文章时，连年份标题一起隐藏
      years.forEach(function (section) {
        var visible = section.querySelectorAll(".archive-item:not([hidden])").length;
        section.hidden = visible === 0;
      });
      if (emptyHint) emptyHint.hidden = shown !== 0;
    };

    chips.forEach(function (chip) {
      chip.addEventListener("click", function () {
        chips.forEach(function (c) {
          c.classList.toggle("is-active", c === chip);
        });
        applyFilter(chip.getAttribute("data-filter"));
        var tag = chip.getAttribute("data-filter");
        history.replaceState(
          null,
          "",
          tag === "all" ? location.pathname : "?tag=" + encodeURIComponent(tag)
        );
      });
    });

    // 从文章页标签跳转过来：?tag=设计
    var initial = new URLSearchParams(location.search).get("tag");
    if (initial) {
      var target = document.querySelector('.chip[data-filter="' + initial + '"]');
      if (target) target.click();
    }
  }

  /* ── 目录高亮 ─────────────────────────────────────── */
  var tocLinks = document.querySelectorAll(".toc a");
  if (tocLinks.length) {
    var headings = Array.prototype.map.call(tocLinks, function (a) {
      return document.getElementById(a.getAttribute("href").slice(1));
    }).filter(Boolean);

    var setActive = function () {
      var current = null;
      headings.forEach(function (h) {
        if (h.getBoundingClientRect().top <= 120) current = h;
      });
      tocLinks.forEach(function (a) {
        var id = a.getAttribute("href").slice(1);
        a.classList.toggle("is-active", !!current && current.id === id);
      });
    };
    window.addEventListener("scroll", setActive, { passive: true });
    setActive();
  }

  /* ── 外部链接自动加 target ────────────────────────── */
  document.querySelectorAll('.article-body a[href^="http"]').forEach(function (a) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  });

  /* ── 页脚年份 ─────────────────────────────────────── */
  var yearEl = document.querySelector("[data-year]");
  if (yearEl) yearEl.textContent = new Date().getFullYear();
})();
