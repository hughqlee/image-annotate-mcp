// Request handling for the Cloudflare Worker (worker.js), kept here so the Node tests can run it.
//
// Workers on the free plan get 10 ms of CPU per request. Serializing the app's HTML (hundreds of KB)
// for every resources/read takes most of that, so that one reply is built once when the Worker
// starts and only the request id is filled in per request. Every other request goes to the MCP SDK.
const enc = new TextEncoder();
const SSE = { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" };

export function createFetch({ handler, base, uri, contents }) {
  // Same bytes the SDK would send for this request (SSE frame, result before jsonrpc and id).
  const head = enc.encode('event: message\ndata: {"result":' + JSON.stringify({ contents }) + ',"jsonrpc":"2.0","id":');
  const tail = enc.encode("}\n\n");

  return async function fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname !== base) return new Response("Not found", { status: 404 });
    // A person opening the endpoint in a browser gets the guide page instead of an MCP error.
    if (request.method === "GET" && (request.headers.get("accept") || "").includes("text/html")) {
      return Response.redirect(new URL(base + "/", request.url).href, 302);
    }
    // Per-IP request limit (binding in wrangler.jsonc). The endpoint is public and has no sign-in,
    // so the caller's IP is the only key there is. Counts are per Cloudflare location and approximate.
    if (env?.MCP_LIMITER) {
      const { success } = await env.MCP_LIMITER.limit({ key: request.headers.get("cf-connecting-ip") || "unknown" });
      if (!success) return new Response("Too many requests", { status: 429, headers: { "retry-after": "60" } });
    }
    const h = request.headers, len = Number(h.get("content-length")), accept = h.get("accept") || "";
    // One log line per call (JSON-RPC method, client, accept, status) so a host that fails to show the app
    // can be diagnosed in Workers Logs. No params or content are logged.
    const note = { ua: (h.get("user-agent") || "").slice(0, 40), accept: accept.slice(0, 60), len };
    if (request.method === "POST" && len > 0 && len < 2048 && (h.get("content-type") || "").includes("application/json")) {
      const text = await request.text();
      let msg; try { msg = JSON.parse(text); } catch {}
      note.rpc = Array.isArray(msg) ? "batch" : msg?.method;
      if (msg?.jsonrpc === "2.0" && msg.method === "resources/read" && msg.params?.uri === uri
          && (typeof msg.id === "number" || typeof msg.id === "string")
          && accept.includes("application/json") && accept.includes("text/event-stream")) {
        console.log(JSON.stringify({ ...note, fast: true, status: 200 }));
        return new Response(new Blob([head, JSON.stringify(msg.id), tail]), { headers: SSE });
      }
      if (msg?.method === "resources/read") note.uri = String(msg.params?.uri).slice(0, 60);
      request = new Request(request.url, { method: "POST", headers: h, body: text });
    }
    const res = await handler.fetch(request);
    console.log(JSON.stringify({ ...note, status: res.status, type: res.headers.get("content-type") }));
    return res;
  };
}
