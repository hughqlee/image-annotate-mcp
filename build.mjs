import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { BASE, SITE } from "./config.js";
const r = await build({ entryPoints: ["src/ui.js"], bundle: true, format: "esm", minify: true, write: false });
const js = r.outputFiles[0].text.replace(/<\/script/g, "<\\/script");
const html = fs.readFileSync("src/ui.html", "utf8").replace("/*BUNDLE*/", () => js);
fs.mkdirSync("lib", { recursive: true });
fs.writeFileSync("lib/ui-html.js", "export default " + JSON.stringify(html) + ";\n");
// Public pages (guide, privacy, terms, icon) for the directory listings: site/ -> public/<BASE>/.
// Cloudflare serves public/ as static assets, so files must sit at their URL path.
fs.rmSync("public", { recursive: true, force: true });
const dir = path.join("public", BASE);
fs.mkdirSync(dir, { recursive: true });
fs.cpSync("site", dir, { recursive: true });
fs.copyFileSync("docs/listing/1.png", path.join(dir, "screenshot.png"));
// Pages link with root paths ("/privacy") and {{SITE}}; point them at this app's address.
for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".html"))) {
  const p = path.join(dir, f);
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").replaceAll("{{SITE}}", SITE).replace(/(href|src)="\/(?!\/)/g, `$1="${BASE}/`));
}
// ChatGPT app review checks domain ownership at this path; the token comes from the OpenAI portal.
if (process.env.OPENAI_APPS_CHALLENGE) {
  fs.mkdirSync("public/.well-known", { recursive: true });
  fs.writeFileSync("public/.well-known/openai-apps-challenge", process.env.OPENAI_APPS_CHALLENGE.trim());
}
console.log("ui html bytes", html.length);
