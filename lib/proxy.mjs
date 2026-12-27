// Wynncrível backend — proxy mínimo para a API oficial do Wynncraft.
//
// Rotas:
//   GET /health           -> { ok: true, ... }
//   GET /player/:id       -> repassa para https://api.wynncraft.com/v3/player/<id>
//
// Token (opcional), nesta ordem:
//   1. Authorization: Bearer <token> vindo do cliente (ex.: campo de token no app)
//   2. Variável de ambiente WYNN_API_TOKEN no servidor
// O token nunca é logado nem devolvido em nenhuma resposta.

import { createHash } from "node:crypto";

const UPSTREAM = "https://api.wynncraft.com/v3/player";
const TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 60_000;
const RATE_LIMIT = 30; // requisições por IP por minuto
const RATE_WINDOW_MS = 60_000;

// Nick do Minecraft (3–16 chars) ou UUID (com ou sem hífens).
const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;
const UUID_RE =
  /^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$/;

// Cache e rate limit em memória (por instância — suficiente para uso pessoal).
const cache = new Map(); // chave -> { expires, status, body, contentType }
const hits = new Map(); // ip -> [timestamps]

function allowedOrigin(origin) {
  if (!origin) return null;
  const configured = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const list = configured.length ? configured : ["https://muse.ai", "https://*.muse.ai"];
  let url;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  for (const entry of list) {
    if (entry === "*") return origin;
    if (entry === origin) return origin;
    // Suporta curinga de subdomínio: https://*.muse.ai
    const m = entry.match(/^(https?:\/\/)\*\.(.+)$/);
    if (m && url.protocol === m[1].replace("://", ":") && url.hostname.endsWith("." + m[2])) {
      return origin;
    }
  }
  return null;
}

function corsHeaders(origin) {
  const allowed = allowedOrigin(origin);
  if (!allowed) return {};
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin, Authorization",
  };
}

function json(status, obj, extraHeaders = {}) {
  return {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
    body: JSON.stringify(obj),
  };
}

function rateLimited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > RATE_LIMIT;
}

function pickToken(headers) {
  const auth = headers["authorization"] || headers["Authorization"] || "";
  const m = /^Bearer\s+(.+)$/i.exec(String(auth).trim());
  if (m) return m[1].trim();
  const env = (process.env.WYNN_API_TOKEN || "").trim();
  return env || null;
}

export async function handle(args) {
  const out = await handleInner(args);
  const cb = args && args.callback;
  if (cb && /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/.test(cb) && out.body) {
    return {
      status: 200,
      headers: { ...out.headers, "Content-Type": "text/javascript; charset=utf-8", "X-Backend-Status": String(out.status) },
      body: cb + "(" + JSON.stringify({ status: out.status, data: safeJson(out.body) }) + ");",
    };
  }
  return out;
}
function safeJson(body) { try { return JSON.parse(body); } catch { return { raw: String(body).slice(0, 2000) }; } }

async function handleInner({ method, pathname, headers = {}, ip = "unknown" }) {
  const cors = corsHeaders(headers["origin"] || headers["Origin"]);

  // Normaliza o caminho: na Vercel a rota pode chegar com prefixo
  // (ex.: /api/player/<id> ou caminho da função). Extrai a parte útil.
  pathname = String(pathname || "/").split("?")[0];
  const playerIdx = pathname.indexOf("/player/");
  if (playerIdx > 0) pathname = pathname.slice(playerIdx);
  else if (pathname !== "/" && (pathname.endsWith("/health") || pathname.endsWith("/health.js"))) pathname = "/health";
  if (pathname.startsWith("/player/") && pathname.endsWith(".js")) pathname = pathname.slice(0, -3);

  if (method === "OPTIONS") {
    return { status: 204, headers: cors, body: "" };
  }
  if (method !== "GET") {
    return json(405, { error: "method_not_allowed", message: "Só GET." }, { ...cors, Allow: "GET, OPTIONS" });
  }

  if (pathname === "/health" || pathname === "/") {
    return json(
      200,
      { ok: true, service: "wynncrivel-backend", time: new Date().toISOString() },
      cors,
    );
  }

  const playerMatch = /^\/player\/([^/]+)\/?$/.exec(pathname);
  if (!playerMatch) {
    return json(404, { error: "not_found", message: "Rota desconhecida. Use /health ou /player/:nickOuUuid." }, cors);
  }

  let id;
  try {
    id = decodeURIComponent(playerMatch[1]);
  } catch {
    return json(400, { error: "invalid_id", message: "Identificador inválido." }, cors);
  }
  if (!USERNAME_RE.test(id) && !UUID_RE.test(id)) {
    return json(
      400,
      { error: "invalid_id", message: "Use um nick do Minecraft (3–16 caracteres) ou um UUID." },
      cors,
    );
  }

  if (rateLimited(ip)) {
    return json(
      429,
      { error: "rate_limited", message: "Muitas requisições. Tente de novo em instantes." },
      { ...cors, "Retry-After": "60" },
    );
  }

  const token = pickToken(headers);
  // A chave do cache inclui um hash do token para nunca misturar respostas
  // autenticadas com anônimas (nem entre tokens diferentes).
  const authKey = token ? createHash("sha256").update(token).digest("hex").slice(0, 16) : "anon";
  const cacheKey = `${id.toLowerCase()}:${authKey}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    return {
      status: cached.status,
      headers: {
        "Content-Type": cached.contentType,
        "X-Cache": "HIT",
        "Cache-Control": token ? "private, max-age=60" : "public, max-age=60",
        ...cors,
      },
      body: cached.body,
    };
  }

  const upstreamHeaders = {
    Accept: "application/json",
    "User-Agent": "wynncrivel-backend/1.0 (proxy pessoal para a API oficial do Wynncraft)",
  };
  if (token) upstreamHeaders.Authorization = `Bearer ${token}`;

  let upstream;
  try {
    // ?fullResult (sem valor): sem isso a API devolve só o resumo, sem os personagens.
    upstream = await fetch(`${UPSTREAM}/${encodeURIComponent(id)}?fullResult`, {
      method: "GET",
      headers: upstreamHeaders,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err && (err.name === "TimeoutError" || err.name === "AbortError");
    return json(
      timedOut ? 504 : 502,
      {
        error: timedOut ? "upstream_timeout" : "upstream_unreachable",
        message: timedOut
          ? "A API do Wynncraft demorou demais para responder."
          : "Não foi possível falar com a API do Wynncraft.",
      },
      cors,
    );
  }

  const body = await upstream.text();
  const contentType = upstream.headers.get("content-type") || "application/json; charset=utf-8";

  if (upstream.status === 200) {
    cache.set(cacheKey, {
      expires: Date.now() + CACHE_TTL_MS,
      status: upstream.status,
      body,
      contentType,
    });
  }

  // Status e corpo fiéis ao que a API oficial respondeu (inclusive 403/404,
  // com o corpo original para diagnóstico). Sem relays de terceiros.
  return {
    status: upstream.status,
    headers: {
      "Content-Type": contentType,
      "X-Cache": "MISS",
      "Cache-Control": token ? "private, max-age=60" : "public, max-age=60",
      ...cors,
    },
    body,
  };
}

// Adaptador para as Vercel Functions (Node.js runtime, estilo req/res).
export function vercelHandler(pathnameFromReq) {
  return async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const pathname = pathnameFromReq ? pathnameFromReq(req, url) : url.pathname;
    const ip =
      String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
      req.socket?.remoteAddress ||
      "unknown";
    try {
      const out = await handle({ method: req.method, pathname, headers: req.headers, ip, callback: url.searchParams.get("callback") || (req.query && req.query.callback) || ((req.headers["sec-fetch-dest"] === "script" || (url.pathname.endsWith(".js") || String((req.query && req.query.id) || "").endsWith(".js") || url.pathname.endsWith("/health"))) ? "__wynncrivelJsonp" : null) });
      res.writeHead(out.status, out.headers);
      res.end(out.body);
    } catch {
      // Nunca incluir detalhes internos (e jamais o token) no erro.
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "internal_error" }));
    }
  };
}
