// Static site builder for CCHSJ — no dependencies, runs on any Node 18+.
//
//   node build.mjs        → writes the finished site to ./dist
//
// How it works
//   • Every file in src/pages/ is one page. Its path decides its URL:
//       src/pages/index.html                       →  /
//       src/pages/campaigns/housing-first.html     →  /campaigns/housing-first/
//   • Each page starts with a JSON comment holding its settings, e.g.
//       <!-- { "title": "Housing First", "description": "…", "section": "campaigns" } -->
//   • The page body is dropped into src/layout.html, which holds the shared
//     <head>, header, navigation and footer.
//   • src/assets/ is copied to /assets/, and src/static/ is copied to the
//     site root (_headers, _redirects, robots.txt …).

import { readFile, writeFile, mkdir, rm, cp, readdir } from "node:fs/promises";
import { join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const out = join(root, "dist");

const SITE = {
  name: "California Coalition for Housing & Survivor Justice",
  short: "CCHSJ",
  url: process.env.SITE_URL || process.env.CF_PAGES_URL || "",
  year: new Date().getFullYear(),
};

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))
  );
  return files.flat();
}

function parsePage(raw, file) {
  const m = raw.match(/^\s*<!--\s*(\{[\s\S]*?\})\s*-->\s*/);
  if (!m) throw new Error(`${file}: missing settings comment at top of file`);
  let meta;
  try {
    meta = JSON.parse(m[1]);
  } catch (err) {
    throw new Error(`${file}: settings comment is not valid JSON (${err.message})`);
  }
  return { meta, body: raw.slice(m[0].length) };
}

function urlFor(rel) {
  const p = rel.split(sep).join("/").replace(/\.html$/, "");
  if (p === "index") return "/";
  if (p === "404") return "/404.html";
  return `/${p.replace(/\/index$/, "")}/`;
}

function outFileFor(rel) {
  const p = rel.split(sep).join("/").replace(/\.html$/, "");
  if (p === "index" || p === "404") return join(out, `${p}.html`);
  return join(out, p.replace(/\/index$/, ""), "index.html");
}

const escapeAttr = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

async function build() {
  const started = Date.now();
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });

  const layout = await readFile(join(src, "layout.html"), "utf8");
  const pagesDir = join(src, "pages");
  const files = (await walk(pagesDir)).filter((f) => f.endsWith(".html"));
  const sitemap = [];

  for (const file of files) {
    const rel = relative(pagesDir, file);
    const { meta, body } = parsePage(await readFile(file, "utf8"), rel);
    const url = urlFor(rel);
    const title = meta.title ? `${meta.title} — ${SITE.short}` : `${SITE.name} (${SITE.short})`;

    let html = layout
      .replaceAll("{{title}}", escapeAttr(title))
      .replaceAll("{{description}}", escapeAttr(meta.description || ""))
      .replaceAll("{{canonical}}", escapeAttr(SITE.url ? SITE.url.replace(/\/$/, "") + url : url))
      .replaceAll("{{bodyClass}}", escapeAttr(meta.bodyClass || ""))
      .replaceAll("{{year}}", String(SITE.year))
      .replace("{{content}}", () => body);

    // Mark the current page and its section in the navigation.
    html = html.replace(/<a([^>]*?)data-nav="([^"]+)"/g, (all, pre, key) => {
      if (key === url) return `<a${pre}aria-current="page" data-nav="${key}"`;
      if (meta.section && key === meta.section) return `<a${pre}data-active data-nav="${key}"`;
      return all;
    });

    const dest = outFileFor(rel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, html);
    if (url !== "/404.html" && !meta.noindex) sitemap.push(url);
    console.log(`  ${url.padEnd(48)} ← src/pages/${rel.split(sep).join("/")}`);
  }

  await cp(join(src, "assets"), join(out, "assets"), { recursive: true });
  await cp(join(src, "static"), out, { recursive: true });

  if (SITE.url) {
    const base = SITE.url.replace(/\/$/, "");
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      sitemap.sort().map((u) => `  <url><loc>${base}${u}</loc></url>`).join("\n") +
      `\n</urlset>\n`;
    await writeFile(join(out, "sitemap.xml"), xml);
  }

  console.log(`\nBuilt ${files.length} pages into dist/ in ${Date.now() - started} ms`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
