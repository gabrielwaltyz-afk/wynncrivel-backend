import { vercelHandler } from "../../lib/proxy.mjs";

export default vercelHandler((req) => `/player/${encodeURIComponent(req.query.id ?? "")}`);
