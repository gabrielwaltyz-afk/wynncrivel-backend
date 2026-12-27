import { vercelHandler } from "../lib/proxy.mjs";

export default vercelHandler(() => "/health");
