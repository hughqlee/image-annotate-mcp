// Cloudflare Worker entry. The MCP endpoint is BASE itself (e.g. https://hughqlee.com/mcp/annotate).
// The guide, privacy policy, terms and icons are static assets under BASE + "/" (built into public/),
// served by Cloudflare before this code runs; wrangler.jsonc sends BASE itself to this code first.
import { handler, URI, UI_CONTENTS } from "./lib/server.js";
import { createFetch } from "./lib/edge.js";
import { BASE } from "./config.js";

export default { fetch: createFetch({ handler, base: BASE, uri: URI, contents: UI_CONTENTS }) };
