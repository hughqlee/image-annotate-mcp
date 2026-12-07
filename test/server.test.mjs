import { handler } from "../lib/server.js";
const call = async (body) => { const r = await handler.fetch(new Request("http://localhost/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify(body) })); return [r.status, (await r.text()).slice(0, 300)]; };
console.log(await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } }, clientInfo: { name: "t", version: "1" } } }));
console.log(await call({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }));
console.log(await call({ jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "ui://annotate/app.html" } }));
console.log(await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "apply_marks", arguments: { marks: [{ type: "rect", x: 1, y: 2, w: 3, h: 4 }] } } }));

// bounds: oversized / malformed tool input must be rejected
const bad = await call({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "apply_marks", arguments: { marks: Array.from({ length: 201 }, () => ({ type: "rect", x: 0, y: 0, w: 1, h: 1 })) } } });
const bad2 = await call({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "apply_marks", arguments: { marks: [{ type: "rect", x: 0, y: 0, w: 1, h: 1, color: "red;}<script>" }] } } });
const big = await handler.fetch(new Request("http://localhost/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list", params: { pad: "x".repeat(300 * 1024) } }) }));
const isErr = r => /isError":true|"error"/.test(r[1]);
console.log(isErr(bad) ? "PASS" : "FAIL", "rejects more than 200 marks");
console.log(isErr(bad2) ? "PASS" : "FAIL", "rejects invalid colour");
console.log(big.status === 413 ? "PASS" : "FAIL", "rejects body over 256 KiB (status " + big.status + ")");
if (!isErr(bad) || !isErr(bad2) || big.status !== 413) process.exit(1);

// Directory listing requirements: every tool has a title and explicit readOnly/destructive/openWorld hints;
// the server reports its name, title and icons; the public pages exist.
{
  const raw = async (body) => (await handler.fetch(new Request("http://localhost/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify(body) }))).text();
  const json = s => JSON.parse(s.split("\n").find(l => l.startsWith("data: ")).slice(6));
  const init = json(await raw({ jsonrpc: "2.0", id: 90, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } })).result.serverInfo;
  const tools = json(await raw({ jsonrpc: "2.0", id: 91, method: "tools/list", params: {} })).result.tools;
  const fs = await import("node:fs");
  const checks = [
    [init.title && init.version && init.icons?.length && init.websiteUrl, "serverInfo has title, version, websiteUrl, icons: " + init.name],
    [tools.every(t => t.title && t.annotations?.title === t.title && ["readOnlyHint", "destructiveHint", "openWorldHint"].every(k => typeof t.annotations[k] === "boolean")), "every tool has a title (top-level and in annotations) and explicit hints"],
    [["index.html", "privacy.html", "terms.html", "icon.png", "icon.svg", "screenshot.png"].every(f => fs.existsSync("public/mcp/annotate/" + f)), "public guide, privacy, terms, icon, screenshot built"],
    [JSON.parse(fs.readFileSync("server.json", "utf8")).version === init.version, "server.json version matches the server"],
  ];
  for (const [c, m] of checks) console.log(c ? "PASS" : "FAIL", m);
  if (!checks.every(([c]) => c)) process.exit(1);
}

// Cloudflare Worker path (lib/edge.js): the pre-serialized resources/read reply must be byte-identical
// to the SDK's, other calls must still reach the SDK, and the endpoint path and limiter must behave.
{
  const { createFetch } = await import("../lib/edge.js");
  const { URI, UI_CONTENTS } = await import("../lib/server.js");
  const { BASE } = await import("../config.js");
  const f = createFetch({ handler, base: BASE, uri: URI, contents: UI_CONTENTS });
  const req = (body, extra = {}, path = BASE) => { const s = JSON.stringify(body); return new Request("https://example.com" + path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", "content-length": String(s.length), ...extra }, body: s }); };
  const read = { jsonrpc: "2.0", id: "r-1", method: "resources/read", params: { uri: URI } };
  const sdk = await (await handler.fetch(req(read))).text();
  const fast = await f(req(read), {});
  const list = await (await f(req({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }), {})).text();
  const page = await f(new Request("https://example.com" + BASE, { headers: { accept: "text/html" } }), {});
  const limited = await f(req(read), { MCP_LIMITER: { limit: async () => ({ success: false }) } });
  const checks = [
    [fast.headers.get("content-type") === "text/event-stream" && (await fast.text()) === sdk, "fast resources/read reply is identical to the SDK's"],
    [/"open_annotator"/.test(list), "other calls still reach the SDK"],
    [(await f(req(read, {}, "/mcp"), {})).status === 404, "only the configured endpoint path answers"],
    [page.status === 302 && page.headers.get("location").endsWith(BASE + "/"), "a browser opening the endpoint goes to the guide"],
    [limited.status === 429, "rate limiter returns 429"],
  ];
  for (const [c, m] of checks) console.log(c ? "PASS" : "FAIL", m);
  if (!checks.every(([c]) => c)) process.exit(1);
}
