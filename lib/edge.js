// Cloudflare Worker entry logic. The UI resource is large (the stamp app's is ~3.5 MB), and having the SDK
// serialize it on every resources/read costs more CPU than the free plan allows. So the SDK answers the first
// such request, and its reply is kept as a template (the bytes before and after the JSON-RPC id); later
// identical requests get the same bytes with their own id. Learning the template from the SDK itself keeps
// the reply byte-identical for every protocol version (2025-06-18 answers as SSE, 2026-07-28 as plain JSON).
const enc = new TextEncoder();
const MAX_TEMPLATES = 4; // each holds a copy of the UI resource; a few cover the clients that exist
const SKIP_HEADERS = new Set(["connection", "content-length"]);

export function createFetch({ handler, base, uri }) {
  const templates = new Map(); // request shape (headers + body without id) -> { head, tail, headers }

  const learn = (key, id, text, res) => {
    const needle = '"id":' + JSON.stringify(id);
    const at = text.indexOf(needle);
    if (at < 0 || at !== text.lastIndexOf(needle)) return; // id must appear exactly once to split safely
    const headers = {};
    for (const [k, v] of res.headers) if (!SKIP_HEADERS.has(k)) headers[k] = v;
    if (templates.size >= MAX_TEMPLATES) templates.delete(templates.keys().next().value);
    templates.set(key, { head: enc.encode(text.slice(0, at + 5)), tail: enc.encode(text.slice(at + needle.length)), headers });
  };

  return async function fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname !== base) return new Response("Not found", { status: 404 });
    if (request.method === "GET" && (request.headers.get("accept") || "").includes("text/html")) {
      return Response.redirect(new URL(base + "/", request.url).href, 302);
    }
    if (env?.MCP_LIMITER) {
      const { success } = await env.MCP_LIMITER.limit({ key: request.headers.get("cf-connecting-ip") || "unknown" });
      if (!success) return new Response("Too many requests", { status: 429, headers: { "retry-after": "60" } });
    }
    const h = request.headers, len = Number(h.get("content-length"));
    // One log line per call (JSON-RPC method, client, protocol, status) to diagnose host behaviour.
    // No params or content are logged.
    const note = { ua: (h.get("user-agent") || "").slice(0, 40), pv: h.get("mcp-protocol-version"), len };
    let key, id;
    if (request.method === "POST" && len > 0 && len < 2048 && (h.get("content-type") || "").includes("application/json")) {
      const text = await request.text();
      let msg; try { msg = JSON.parse(text); } catch {}
      note.rpc = Array.isArray(msg) ? "batch" : msg?.method;
      if (msg?.jsonrpc === "2.0" && msg.method === "resources/read" && msg.params?.uri === uri
          && (typeof msg.id === "number" || typeof msg.id === "string")) {
        id = msg.id;
        key = JSON.stringify([h.get("mcp-protocol-version"), h.get("accept"), h.get("mcp-method"), h.get("mcp-name"), { ...msg, id: null }]);
        const t = templates.get(key);
        if (t) {
          console.log(JSON.stringify({ ...note, fast: true, status: 200 }));
          return new Response(new Blob([t.head, JSON.stringify(id), t.tail]), { headers: t.headers });
        }
      }
      if (msg?.method === "resources/read") note.uri = String(msg.params?.uri).slice(0, 60);
      request = new Request(request.url, { method: "POST", headers: h, body: text });
    }
    let res = await handler.fetch(request);
    if (key && res.status === 200) {
      const text = await res.text();
      learn(key, id, text, res);
      res = new Response(text, { status: res.status, headers: res.headers });
      note.learned = templates.has(key);
    }
    console.log(JSON.stringify({ ...note, status: res.status, type: res.headers.get("content-type") }));
    return res;
  };
}
