#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
//  GitHub 网页授权（OAuth Device Flow）
//  无需在本地保存任何密钥：你只需在浏览器输入一个 8 位代码。
//
//  用法：node auth.mjs
//  成功后把 access_token 写入 .gh-token（不入库，已在 .gitignore）
// ─────────────────────────────────────────────────────────────
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ghJson } from "./gh-http.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
// GitHub CLI 的公开 OAuth App client_id（公开标识符，不是密钥）
const CLIENT_ID = process.env.GH_CLIENT_ID || "178c6fc778ccc68e1d6a";
const SCOPE = "repo";
const DEVICE_CODE_URL = "https://github.com/login/device/code";
const TOKEN_URL = "https://github.com/login/oauth/access_token";

async function postForm(url, params, attempt = 0) {
  try {
    const { status, data } = await ghJson(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
    });
    if (status >= 500 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
      return postForm(url, params, attempt + 1);
    }
    return data;
  } catch (e) {
    if (attempt < 4) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      return postForm(url, params, attempt + 1);
    }
    throw new Error(`网络错误（${e.message}）`);
  }
}

async function main() {
  console.log("\n▸ 向 GitHub 申请设备授权码 …");
  const dc = await postForm(DEVICE_CODE_URL, { client_id: CLIENT_ID, scope: SCOPE });
  if (dc.error) throw new Error(`${dc.error}: ${dc.error_description || ""}`);

  const verifyUrl = dc.verification_uri || "https://github.com/login/device";
  const code = dc.user_code;
  const expiresIn = Number(dc.expires_in) || 900;
  const interval = Math.max(5, Number(dc.interval) || 5);

  console.log("\n┌──────────────────────────────────────────────┐");
  console.log("│  请在浏览器打开下面网址，输入 8 位授权码      │");
  console.log("└──────────────────────────────────────────────┘\n");
  console.log(`   网址：${verifyUrl}`);
  console.log(`   授权码：${code}\n`);
  console.log(`   （${Math.round(expiresIn / 60)} 分钟内有效；授权后 GitHub 会问你一次是否允许，点绿色按钮即可）\n`);
  console.log("▸ 等待你在网页上完成授权 …");

  const deadline = Date.now() + expiresIn * 1000;
  let wait = interval;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, wait * 1000));
    const t = await postForm(TOKEN_URL, {
      client_id: CLIENT_ID,
      device_code: dc.device_code,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    });
    if (t.access_token) {
      writeFileSync(join(ROOT, ".gh-token"), t.access_token.trim(), "utf8");
      console.log("\n✓ 授权成功！Token 已保存到 .gh-token（该文件不会上传）");
      console.log("  接下来运行： npm run deploy\n");
      return;
    }
    if (t.error === "authorization_pending") continue;
    if (t.error === "slow_down") {
      wait += 5;
      continue;
    }
    if (t.error === "expired_token") throw new Error("授权码已过期，请重新运行 node auth.mjs");
    if (t.error === "access_denied") throw new Error("你在网页上取消了授权");
    throw new Error(`${t.error}: ${t.error_description || ""}`);
  }
  throw new Error("等待超时，请重新运行 node auth.mjs");
}

main().catch((e) => {
  console.error("\n✗ 授权失败：", e.message);
  process.exit(1);
});
