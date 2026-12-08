// ─────────────────────────────────────────────────────────────
//  GitHub API 传输层
//  问题：github.com / api.github.com 的 DNS 可能解析到国内不可达的
//  IP，导致连接超时或重置。这里先直连，失败则在候选 IP 中逐个
//  重试（TLS 仍按真实域名校验，安全不受影响），并缓存可用地址。
// ─────────────────────────────────────────────────────────────
import { request as httpRequest } from "node:https";
import dns from "node:dns/promises";

const STATIC_CANDIDATES = {
  "github.com": ["20.205.243.166", "20.200.245.247", "140.82.113.3", "140.82.112.3"],
  "api.github.com": ["20.205.243.168", "20.200.245.245", "140.82.116.6", "140.82.113.6"],
};

const ipCache = new Map();

function rawRequest(url, { method = "GET", headers = {}, body = null, ip = null, timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = httpRequest(
      {
        // 指定 ip 时：连接到该 IP，但 TLS SNI 与 Host 仍用真实域名
        host: ip || u.hostname,
        servername: u.hostname,
        path: u.pathname + u.search,
        method,
        timeout,
        headers: {
          Host: u.hostname,
          "User-Agent": "dsh-blog",
          ...headers,
          ...(body ? { "Content-Length": Buffer.byteLength(body) } : {}),
        },
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: data }));
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("ETIMEDOUT"));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function candidatesFor(host) {
  const list = [...(STATIC_CANDIDATES[host] || [])];
  try {
    const resolved = await dns.resolve4(host);
    for (const ip of resolved) if (!list.includes(ip)) list.push(ip);
  } catch {
    /* DNS 失败时用静态候选 */
  }
  return list;
}

export async function ghRequest(url, opts = {}) {
  const host = new URL(url).hostname;
  const pinned = ipCache.get(host);
  const attempts = [];

  // 1. 直连（多半可用，且不用手动指定 IP）
  try {
    return await rawRequest(url, { ...opts, timeout: opts.timeout || 8000 });
  } catch (e) {
    attempts.push(`直连 ${e.code || e.message}`);
  }

  // 2. 已缓存的可用 IP
  if (pinned) {
    try {
      return await rawRequest(url, { ...opts, ip: pinned, timeout: opts.timeout || 8000 });
    } catch (e) {
      attempts.push(`${pinned} ${e.code || e.message}`);
      ipCache.delete(host);
    }
  }

  // 3. 候选 IP 依次尝试
  for (const ip of await candidatesFor(host)) {
    try {
      const r = await rawRequest(url, { ...opts, ip, timeout: 6000 });
      ipCache.set(host, ip);
      return r;
    } catch (e) {
      attempts.push(`${ip} ${e.code || e.message}`);
    }
  }
  throw new Error(`无法连接 ${host}（已尝试：${attempts.join("；")}）`);
}

export async function ghJson(url, opts = {}) {
  const headers = { Accept: "application/json", ...(opts.headers || {}) };
  const body = opts.json ? JSON.stringify(opts.json) : opts.body;
  if (opts.json) headers["Content-Type"] = "application/json";
  const res = await ghRequest(url, { ...opts, headers, body });
  let data = null;
  try {
    data = JSON.parse(res.text);
  } catch {
    data = res.text;
  }
  return { status: res.status, data, headers: res.headers };
}
