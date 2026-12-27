// Servidor local para testar sem a Vercel:  npm start
// Depois:  curl http://localhost:3000/health
//          curl http://localhost:3000/player/yNickzinn
import { createServer } from "node:http";
import { handle } from "./lib/proxy.mjs";

const port = Number(process.env.PORT || 3000);

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const ip = req.socket?.remoteAddress || "unknown";
  try {
    const out = await handle({ method: req.method, pathname: url.pathname, headers: req.headers, ip, callback: url.searchParams.get("callback") || ((url.pathname.endsWith(".js") || req.headers["sec-fetch-dest"] === "script") ? "__wynncrivelJsonp" : null) });
    res.writeHead(out.status, out.headers);
    res.end(out.body);
  } catch {
    res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "internal_error" }));
  }
}).listen(port, () => {
  console.log(`wynncrivel-backend ouvindo em http://localhost:${port}`);
});
