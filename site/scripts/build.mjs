import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { buildBrandAssets } from "./brand-assets.mjs";
import { publicMarkdown } from "./public-docs.mjs";
import { publicGuideMetadata, publicDiscoveryIndex, publicFullDiscoveryIndex } from "./seo.mjs";

const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(siteRoot, "..");
const helpRoot = path.join(repoRoot, "help-center");
const dashboardRoot = path.join(repoRoot, "dashboard");
const designerOutput = path.join(dashboardRoot, "dist-designer");
const output = path.join(siteRoot, "dist");
const origin = "https://vectory.ahmadz.ai";

// This is the only directory this build clears. Keep it exact and inside site/.
assert.equal(path.resolve(output), path.join(siteRoot, "dist"));
assert.equal(path.dirname(output), siteRoot);

async function run(command, args, cwd) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`${command} exited ${code}`)));
  });
}

async function allFiles(directory) {
  const files = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await allFiles(full));
    else files.push(full);
  }
  return files;
}

// The regular Help center build also verifies every local documentation link,
// externalizes Starlight's scripts for the server CSP, and bundles /help/ into
// dashboard/dist. The public build copies its output; it does not fork the docs.
await run(process.execPath, ["node_modules/typescript/bin/tsc", "-b"], dashboardRoot);
await run(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--config", "vite.designer.config.ts"], dashboardRoot);
await run(process.execPath, ["scripts/build.mjs"], helpRoot);
const helpOutput = path.join(helpRoot, "dist");
const manifest = JSON.parse(await fs.readFile(path.join(helpOutput, "help-manifest.json"), "utf8"));
assert.equal(manifest.version, "0.2.1", "Public release copy and built docs must describe the same release");
assert(manifest.pages.length >= 20, "A partial Help center must not be published");

await fs.rm(output, { recursive: true, force: true });
await fs.mkdir(path.join(output, "help"), { recursive: true });
await fs.cp(helpOutput, path.join(output, "help"), { recursive: true });
await fs.cp(designerOutput, path.join(output, "designer"), { recursive: true });
await fs.rename(path.join(output, "designer/designer.html"), path.join(output, "designer/index.html"));
let landingSource = await fs.readFile(path.join(siteRoot, "src/index.html"), "utf8");
for (const [name, attribute] of [["site.css", "href"], ["site.js", "src"]]) {
  const version = createHash("sha256").update(await fs.readFile(path.join(siteRoot, "src", name))).digest("hex").slice(0, 16);
  const link = `${attribute}="/${name}"`;
  assert(landingSource.includes(link), `Landing asset link is missing: ${name}`);
  landingSource = landingSource.replace(link, `${attribute}="/${name}?v=${version}"`);
}
await fs.writeFile(path.join(output, "index.html"), landingSource);
await fs.copyFile(path.join(siteRoot, "src/site.css"), path.join(output, "site.css"));
await fs.copyFile(path.join(siteRoot, "src/site.js"), path.join(output, "site.js"));
for (const name of ["install.sh", "install-desktop.sh", "install.ps1", "install-native.sh"]) {
  await fs.copyFile(path.join(repoRoot, "deploy", name), path.join(output, name));
}
await fs.copyFile(path.join(repoRoot, "dashboard/public/favicon.svg"), path.join(output, "favicon.svg"));
await fs.mkdir(path.join(output, "fonts"), { recursive: true });
await fs.copyFile(path.join(helpOutput, "fonts/instrument-sans-latin.woff2"), path.join(output, "fonts/instrument-sans-latin.woff2"));
for (const name of ["OFL.txt", "README.txt"]) {
  await fs.copyFile(path.join(helpOutput, "fonts", name), path.join(output, "fonts", name));
}
await fs.copyFile(path.join(repoRoot, "LICENSE"), path.join(output, "LICENSE.txt"));
await fs.copyFile(path.join(repoRoot, "NOTICE"), path.join(output, "NOTICE.txt"));
await fs.copyFile(path.join(dashboardRoot, "src/assets/component-icons/provenance.json"), path.join(output, "designer/component-artwork-provenance.json"));
await fs.mkdir(path.join(output, "media"), { recursive: true });
for (const name of ["product-editor.png", "product-editor-dark.png", "product-overview.png", "product-add-device.png", "product-devices.png", "product-rollout.png"]) {
  await fs.copyFile(path.join(repoRoot, "docs/screenshots", name), path.join(output, "media", name));
}
await fs.copyFile(path.join(siteRoot, "assets/flow-art.webp"), path.join(output, "media/flow-art.webp"));
await buildBrandAssets(output);

// The installed Help center links directly into the server dashboard. The
// public site has no dashboard at /#/, so keep those references as readable
// text rather than leading visitors to an empty route. Its header returns home.
const helpPages = (await allFiles(path.join(output, "help"))).filter((file) => file.endsWith(".html"));
const publicPaths = [];
for (const file of helpPages) {
  const relative = path.relative(path.join(output, "help"), file).replaceAll(path.sep, "/");
  const pathname = "/help/" + relative.replace(/index\.html$/, "");
  let html = await fs.readFile(file, "utf8");
  const headerLink = /<a class="help-open-app" href="\/#\/overview" aria-label="Open Vectory">[\s\S]*?<\/a>/;
  assert(headerLink.test(html), `Missing Help center header in ${relative}`);
  html = html.replace(headerLink, '<a class="help-open-app" href="/" aria-label="Vectory home">Home <span aria-hidden="true">↗</span></a>');
  html = html.replace(/<a\b[^>]*\bhref="\/#\/[^\"]+"[^>]*>([\s\S]*?)<\/a>/g,
    (_match, label) => `<span class="help-local-app-reference" title="Open this view in your own Vectory server">${label}</span>`);
  html = html.replace(/<a\b[^>]*\bhref="\/api-reference\.html"[^>]*>([\s\S]*?)<\/a>/g,
    (_match, label) => `<span class="help-local-app-reference">${label} on your own Vectory server at <code>/api-reference.html</code></span>`);
  assert(!/href="\/#\//.test(html), `Public docs contain an unusable dashboard link: ${relative}`);
  if (relative !== "404.html") {
    const slug = relative === "index.html" ? "index" : relative.replace(/\/index\.html$/, "");
    const page = manifest.markdown.find((entry) => entry.slug === slug);
    html = publicGuideMetadata(html, { origin, pathname, page });
    publicPaths.push(pathname);
  } else {
    html = html.replace("</head>", '<meta name="robots" content="noindex"></head>');
  }
  await fs.writeFile(file, html);
}

for (const entry of manifest.markdown) {
  const file = path.join(output, entry.path);
  const markdown = publicMarkdown(await fs.readFile(file, "utf8"));
  await fs.writeFile(file, markdown);
  entry.sha256 = createHash("sha256").update(markdown).digest("hex");
}
await fs.writeFile(path.join(output, "help/help-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

const sitemapPaths = ["/", "/designer/", ...publicPaths.sort()];
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapPaths.map((pathname) => `  <url><loc>${origin}${pathname}</loc></url>`).join("\n")}\n</urlset>\n`;
await fs.writeFile(path.join(output, "sitemap.xml"), sitemap);
await fs.writeFile(path.join(output, "robots.txt"), [
  "User-agent: *",
  "Allow: /",
  "",
  "User-agent: OAI-SearchBot",
  "Allow: /",
  "",
  "User-agent: GPTBot",
  "Allow: /",
  "",
  "User-agent: ClaudeBot",
  "Allow: /",
  "",
  "User-agent: PerplexityBot",
  "Allow: /",
  "",
  "User-agent: Google-Extended",
  "Allow: /",
  "",
  `Sitemap: ${origin}/sitemap.xml`,
].join("\n") + "\n");
await fs.writeFile(path.join(output, "llms.txt"), publicDiscoveryIndex(origin, manifest.version));
await fs.writeFile(path.join(output, "llms-full.txt"), publicFullDiscoveryIndex(origin, manifest.version, manifest.markdown));
// Cloudflare JavaScript Detections may rewrite HTML unless the origin sends
// no-transform. Keep the existing HTML cache policy and target only HTML
// routes so asset caching and compression retain their current behavior.
const htmlRoutes = [...sitemapPaths, "/404.html", "/help/404.html"];
const baseHeaders = await fs.readFile(path.join(siteRoot, "src/_headers"), "utf8");
const htmlHeaders = htmlRoutes.map((route) =>
  `${origin}${route}\n  Cache-Control: public, max-age=0, must-revalidate, no-transform`,
).join("\n\n");
await fs.writeFile(path.join(output, "_headers"), `${baseHeaders.trimEnd()}\n\n${htmlHeaders}\n`);
await fs.copyFile(path.join(siteRoot, "src/_redirects"), path.join(output, "_redirects"));
await fs.copyFile(path.join(siteRoot, "src/404.html"), path.join(output, "404.html"));
console.log(`Built public site with ${publicPaths.length} documentation pages at ${output}`);
