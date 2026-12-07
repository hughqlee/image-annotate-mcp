# image-annotate-mcp

A tiny image annotator that runs inside AI chat apps (Claude, ChatGPT) as an [MCP App](https://github.com/modelcontextprotocol/ext-apps).
Paste a screenshot, then highlight, box, check, mosaic or redact (solid box) parts of it — by hand or by asking the agent ("mosaic the email address").

![drag preview](docs/drag-preview.png)

## Install

No account or sign-in. Endpoint: `https://hughqlee.com/mcp/annotate`

- **Claude** (web, desktop, mobile): Settings → Connectors → **Add custom connector** → name `Image Annotate`, URL `https://hughqlee.com/mcp/annotate`. Then turn it on in a chat under **+** → Connectors.
- **ChatGPT**: Settings → Apps → Advanced settings → turn on **Developer mode**, then create an app with the MCP server URL above and authentication **None**.
- **Claude Code**: `claude mcp add --transport http image-annotate https://hughqlee.com/mcp/annotate`
- **Codex and other MCP clients**: add it as a remote (Streamable HTTP) MCP server. The interactive UI shows only in hosts that support MCP Apps.

Guide: [hughqlee.com/mcp/annotate](https://hughqlee.com/mcp/annotate/) · [Privacy policy](https://hughqlee.com/mcp/annotate/privacy) · [Terms](https://hughqlee.com/mcp/annotate/terms) · [한국어 README](README.ko.md)

## How it works

- The image never leaves the browser. The user pastes (Ctrl+V), drops or picks it inside the app; the canvas does all the work.
  (MCP Apps has no standard way to hand chat attachments to an app yet, and this flow is more natural for screenshots anyway.)
- When an image is loaded, the app shares it with the model via `ui/update-model-context`.
- The agent calls `apply_marks` with pixel rectangles; the app draws them.
- Export goes through `ui/download-file` (sandboxed iframes cannot download directly).
- English / Korean and light / dark follow the host until the user toggles them.

## Tools

| Tool | Purpose |
| --- | --- |
| `open_annotator` | Opens the annotator UI |
| `apply_marks` | `{ marks: [{ type: "highlight" \| "rect" \| "check" \| "mosaic" \| "redact", x, y, w, h, color?, strength? }] }` in image pixels |

## Privacy

The image is never uploaded to this server. Inside the chat app, the app shares it with that app's AI model (via `ui/update-model-context`) so the agent can mark it;
the chat app's provider handles that copy under its own policy. Agent marks reach the server as numbers only (positions, types, colours) and are not stored.
The server has no database and keeps nothing. Full policy: [hughqlee.com/mcp/annotate/privacy](https://hughqlee.com/mcp/annotate/privacy).

## Develop

```sh
npm install
npm test          # builds the UI, checks the MCP server, runs the browser test (needs Playwright + Chromium)
```

`npm run build` bundles `src/ui.js` into a single HTML string at `lib/ui-html.js`, which `lib/server.js` serves as `ui://annotate/app.html`.

## Directory listing

- Public pages (guide, privacy, terms, icon) live in `site/` and are copied to `public/mcp/annotate/` by `npm run build`.
- Listing screenshots: `node test/listing-shots.cjs` writes `docs/listing/*.png` (PNG, 2000px wide, app area only) and `site/sample.png`, the made-up checkout screen reviewers paste into the app.
- MCP Registry: `server.json` (`io.github.hughqlee/…`). `.github/workflows/publish-mcp.yml` publishes it (Actions → Run workflow, or push a `v*` tag).
  Keep the version in `server.json`, `package.json` and `lib/server.js` in step; the server test checks it.
- ChatGPT domain check: set the `OPENAI_APPS_CHALLENGE` build variable in Cloudflare (Worker → Settings → Build → Variables)
  to the token from the OpenAI portal and redeploy; the build writes it to `/.well-known/openai-apps-challenge`.
  The Worker only answers under `/mcp/annotate`, so this path also needs a route (`hughqlee.com/.well-known/openai-apps-challenge`).

## Deploy

Cloudflare Workers (free plan is enough). Address: `config.js` (`ORIGIN` + `BASE`); keep `routes` and
`assets.run_worker_first` in `wrangler.jsonc` in step with it.

- `worker.js` → `lib/edge.js`: answers only at `BASE`, limits each IP to 300 requests a minute
  (Workers Rate Limiting binding), sends a browser that opens the endpoint to the guide, and serves the
  app's HTML from a reply built once at startup (the free plan allows 10 ms of CPU per request).
- `public/` (built) is served as static assets; the guide sits at `BASE + "/"`.
- `npm run dev` runs it locally (`http://localhost:8787/mcp/annotate`); `npm run deploy` deploys with your Cloudflare login.
- Or connect the repository in the Cloudflare dashboard (Workers Builds): build command `npm run build`,
  deploy command `npx wrangler deploy`. Pushes to `main` then deploy automatically.

Open questions to check in real hosts: whether every host shows the `ui/update-model-context` image to the model, and whether agent marks land in the same app window (if a new one opens, the app restores the last image from `localStorage` for 30 minutes).
