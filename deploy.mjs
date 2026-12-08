#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
//  GitHub Pages 一键部署（纯 REST API，无需本地安装 git）
//
//  用法：
//    set GITHUB_TOKEN=ghp_xxx      （PowerShell: $env:GITHUB_TOKEN="ghp_xxx"）
//    node deploy.mjs                     # 用当前 git 配置里的用户名？不行，直接读环境变量
//    node deploy.mjs <用户名> <仓库名>   # 显式指定
//
//  行为：
//    1. 校验 token 与身份
//    2. 仓库不存在则创建（public）
//    3. 把站点文件提交到 main 分支（单次提交，无历史依赖）
//    4. 开启 GitHub Pages（main 分支根目录）
// ─────────────────────────────────────────────────────────────
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { ghJson } from "./gh-http.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || readTokenFile();
const OWNER = process.argv[2] || process.env.GITHUB_OWNER || "";
const REPO = process.argv[3] || process.env.GITHUB_REPO || "my-blog";
const API = "https://api.github.com";

const SKIP = new Set([
  ".git",
  "node_modules",
  ".DS_Store",
  "Thumbs.db",
  "_shots",
  "verify.py",
  ".gh-token",
]);
const SKIP_EXT = new Set([".log"]);

function readTokenFile() {
  try {
    return readFileSync(join(dirname(fileURLToPath(import.meta.url)), ".gh-token"), "utf8").trim();
  } catch {
    return "";
  }
}

if (!TOKEN) {
  console.error("✗ 缺少 GITHUB_TOKEN。\n  PowerShell: $env:GITHUB_TOKEN=\"ghp_xxx\"; node deploy.mjs");
  process.exit(1);
}

async function api(path, { method = "GET", body } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { status, data } = await ghJson(`${API}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        json: body,
        timeout: 30000,
      });
      if (status >= 400) {
        const msg = data && data.message ? data.message : String(data);
        const err = new Error(`GitHub API ${method} ${path} → ${status}: ${msg}`);
        err.status = status;
        err.data = data;
        // 4xx 不重试；5xx 与网络错误重试
        if (status < 500) throw err;
        lastErr = err;
      } else {
        return data;
      }
    } catch (e) {
      if (e.status && e.status < 500) throw e;
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
  }
  throw lastErr;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || SKIP_EXT.has(name.toLowerCase())) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full, out);
    } else if (st.size < 400 * 1024) {
      out.push(relative(ROOT, full).split("\\").join("/"));
    }
  }
  return out;
}

function blobSha(content) {
  const buf = Buffer.from(`blob ${Buffer.byteLength(content)}\0` + content);
  return createHash("sha1").update(buf).digest("hex");
}

function assertUsable(html) {
  if (!/<main id="main">/.test(html)) throw new Error("index.html 看起来不完整，请先 npm run build");
}

// 把真实的 Pages 地址与仓库地址写回配置，再重新构建，
// 这样 RSS / sitemap / 关于页里的链接才是正确的
function syncConfig(owner, repoFull) {
  const configPath = join(ROOT, "site.config.mjs");
  let cfg = readFileSync(configPath, "utf8");
  const siteUrl = `https://${owner.toLowerCase()}.github.io/${REPO === `${owner}.github.io` ? "" : REPO + "/"}`;
  cfg = cfg.replace(/url: "[^"]*",/, `url: "${siteUrl}",`);
  cfg = cfg.replace(/repo: "[^"]*",/, `repo: "https://github.com/${repoFull}",`);
  writeFileSync(configPath, cfg, "utf8");
  console.log(`  ✓ 站点地址写入配置：${siteUrl}`);

  const built = spawnSync(process.execPath, [join(ROOT, "build.mjs")], { cwd: ROOT, stdio: "inherit" });
  if (built.status !== 0) throw new Error("重新构建失败");
}

// 空仓库无法直接写 blob/tree，先用 Contents API 落一个初始提交
async function ensureNonEmpty(repoFull) {
  try {
    const ref = await api(`/repos/${repoFull}/git/refs/heads/main`);
    return ref;
  } catch (e) {
    if (e.status !== 404 && e.status !== 409) throw e;
  }
  console.log("  ▸ 空仓库，创建初始提交 …");
  const init = await api(`/repos/${repoFull}/contents/.nojekyll`, {
    method: "PUT",
    body: { message: "Initialize repository", content: "" },
  });
  console.log(`  ✓ 初始提交 ${init.commit.sha.slice(0, 7)}`);
}

async function main() {
  console.log("\n▸ 校验 Token …");
  const me = await api("/user");
  console.log(`  ✓ 已登录：${me.login}`);

  const owner = OWNER || me.login;
  const repoFull = `${owner}/${REPO}`;

  let repo = null;
  try {
    repo = await api(`/repos/${repoFull}`);
    console.log(`  ✓ 仓库已存在：${repoFull}`);
  } catch (e) {
    if (e.status !== 404) throw e;
    console.log(`  ▸ 创建仓库 ${repoFull} …`);
    repo = await api(`/user/repos`, {
      method: "POST",
      body: {
        name: REPO,
        description: "A minimal personal blog.",
        private: false,
        has_issues: true,
        has_wiki: false,
        has_projects: false,
        auto_init: false,
      },
    });
    console.log("  ✓ 仓库已创建");
  }
  if (repo.private) throw new Error(`仓库 ${repoFull} 是私有的，GitHub Pages 无法公开访问，请先改为 public`);

  console.log("\n▸ 同步站点地址并重新构建 …");
  syncConfig(owner, repoFull);

  await ensureNonEmpty(repoFull);

  console.log("\n▸ 收集站点文件 …");
  const files = walk(ROOT);
  console.log(`  共 ${files.length} 个文件`);
  const indexHtml = readFileSync(join(ROOT, "index.html"), "utf8");
  assertUsable(indexHtml);

  console.log("\n▸ 上传 blob …");
  const tree = [];
  for (const file of files) {
    const content = readFileSync(join(ROOT, file));
    const created = await api(`/repos/${repoFull}/git/blobs`, {
      method: "POST",
      body: { content: content.toString("base64"), encoding: "base64" },
    });
    const mode = file.endsWith(".exe") ? "100755" : "100644";
    tree.push({ path: file, mode, type: "blob", sha: created.sha });
    process.stdout.write(`\r  ${tree.length}/${files.length}  ${file.padEnd(48).slice(0, 48)}`);
  }
  console.log("");

  console.log("\n▸ 创建提交 …");
  const newTree = await api(`/repos/${repoFull}/git/trees`, {
    method: "POST",
    body: { tree },
  });

  let parentSha = null;
  try {
    const ref = await api(`/repos/${repoFull}/git/refs/heads/main`);
    parentSha = ref.object.sha;
  } catch (e) {
    if (e.status !== 404) throw e;
  }

  const commitBody = {
    message: `Deploy blog: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`,
    tree: newTree.sha,
    parents: parentSha ? [parentSha] : [],
  };
  if (process.env.GIT_AUTHOR_NAME) {
    commitBody.author = {
      name: process.env.GIT_AUTHOR_NAME,
      email: process.env.GIT_AUTHOR_EMAIL || `${me.login}@users.noreply.github.com`,
      date: new Date().toISOString(),
    };
  }
  const commit = await api(`/repos/${repoFull}/git/commits`, { method: "POST", body: commitBody });
  console.log(`  ✓ commit ${commit.sha.slice(0, 7)}`);

  if (parentSha) {
    await api(`/repos/${repoFull}/git/refs/heads/main`, {
      method: "PATCH",
      body: { sha: commit.sha, force: true },
    });
  } else {
    await api(`/repos/${repoFull}/git/refs`, {
      method: "POST",
      body: { ref: "refs/heads/main", sha: commit.sha },
    });
  }
  console.log("  ✓ main 分支已更新");

  console.log("\n▸ 配置 GitHub Pages …");
  let pages = null;
  try {
    pages = await api(`/repos/${repoFull}/pages`);
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  if (pages) {
    await api(`/repos/${repoFull}/pages`, {
      method: "PUT",
      body: { source: { branch: "main", path: "/" } },
    });
    console.log("  ✓ Pages 已存在，已切到 main 分支");
  } else {
    try {
      await api(`/repos/${repoFull}/pages`, {
        method: "POST",
        body: { source: { branch: "main", path: "/" } },
      });
      console.log("  ✓ Pages 已开启（main / 根目录）");
    } catch (e) {
      // 某些账号需要在网页端首次启用；给出明确提示而不是直接失败
      console.log("  ⚠ 自动开启 Pages 失败：" + e.message);
      console.log("    请到仓库 Settings → Pages → Source 选择 Deploy from a branch: main / (root)");
    }
  }

  console.log("\n▸ 等待首次构建 …");
  let url = `https://${owner}.github.io/${REPO}/`;
  for (let i = 0; i < 20; i++) {
    try {
      const info = await api(`/repos/${repoFull}/pages`);
      if (info.html_url) url = info.html_url.endsWith("/") ? info.html_url : info.html_url + "/";
      if (info.status === "built" || info.status === "errored") {
        console.log(`  · 状态：${info.status}`);
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 3000));
  }

  console.log(`\n✓ 部署完成！\n  仓库：https://github.com/${repoFull}\n  网站：${url}\n  （首次生效可能需要 1–2 分钟）\n`);
}

main().catch((e) => {
  console.error("\n✗ 部署失败：", e.message);
  process.exit(1);
});
