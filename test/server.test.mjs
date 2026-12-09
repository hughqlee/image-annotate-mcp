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

// Cloudflare Worker path (lib/edge.js): repeated resources/read replies come from a template learned from
// the SDK's first reply and must stay byte-identical to the SDK's, for the 2025-06-18 (SSE) and the
// 2026-07-28 (JSON, Claude since Dec 2026) protocols; other calls must still reach the SDK, and the
// endpoint path and limiter must behave.
{
  const { createFetch } = await import("../lib/edge.js");
  const { URI } = await import("../lib/server.js");
  const { BASE } = await import("../config.js");
  const sdkCalls = { n: 0, fetch: r => (sdkCalls.n++, handler.fetch(r)) };
  const f = createFetch({ handler: sdkCalls, base: BASE, uri: URI });
  const req = (body, extra = {}, path = BASE) => { const s = JSON.stringify(body); return new Request("https://example.com" + path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", "content-length": String(Buffer.byteLength(s)), ...extra }, body: s }); };
  const read = id => ({ jsonrpc: "2.0", id, method: "resources/read", params: { uri: URI } });
  const v2 = "2026-07-28";
  const meta = { "io.modelcontextprotocol/protocolVersion": v2, "io.modelcontextprotocol/clientCapabilities": { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } }, "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" } };
  const read2 = id => ({ jsonrpc: "2.0", id, method: "resources/read", params: { uri: URI, _meta: meta } });
  const h2 = { "mcp-protocol-version": v2, "mcp-method": "resources/read", "mcp-name": URI };
  const same = async (body, extra, type, fromTemplate) => {
    const sdk = await handler.fetch(req(body, extra));
    const before = sdkCalls.n, ours = await f(req(body, extra), {});
    if (fromTemplate !== (sdkCalls.n === before)) return false;
    return ours.status === 200 && ours.headers.get("content-type") === type && sdk.headers.get("content-type") === type && (await ours.text()) === (await sdk.text());
  };
  const checks = [
    [await same(read("r-1"), {}, "text/event-stream", false), "2025-06-18: first resources/read (from the SDK) matches"],
    [await same(read(42), {}, "text/event-stream", true), "2025-06-18: repeated resources/read (from the template, new id) matches"],
    [await same(read2(7), h2, "application/json", false), "2026-07-28: first resources/read matches the SDK's JSON reply"],
    [await same(read2("x-9"), h2, "application/json", true), "2026-07-28: repeated resources/read (template, new id) matches"],
    [/"open_annotator"/.test(await (await f(req({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }), {})).text()), "other calls still reach the SDK"],
    [(await f(req(read(1), {}, "/mcp"), {})).status === 404, "only the configured endpoint path answers"],
  ];
  const page = await f(new Request("https://example.com" + BASE, { headers: { accept: "text/html" } }), {});
  const limited = await f(req(read(1)), { MCP_LIMITER: { limit: async () => ({ success: false }) } });
  checks.push([page.status === 302 && page.headers.get("location").endsWith(BASE + "/"), "a browser opening the endpoint goes to the guide"]);
  checks.push([limited.status === 429, "rate limiter returns 429"]);
  for (const [c, m] of checks) console.log(c ? "PASS" : "FAIL", m);
  if (!checks.every(([c]) => c)) process.exit(1);
}
