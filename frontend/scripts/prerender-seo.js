/**
 * After `craco build` (website only): gives every public page its own HTML
 * file with the right <title>, description, canonical and social tags, so
 * search engines read them without running JavaScript. Also writes
 * sitemap.xml and robots.txt from the same list (src/seo/pages.json).
 *
 *   build/index.html           → "/"
 *   build/leaderboard.html     → "/leaderboard" (served by .htaccess)
 *   build/404.html             → unknown addresses (real 404 status, noindex)
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const out = path.join(root, "build");
const { site, pages } = require(path.join(root, "src", "seo", "pages.json"));

const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const shellPath = path.join(out, "index.html");
const shell = fs.readFileSync(shellPath, "utf8");

function metaRe(attr, value) {
  return new RegExp(`<meta[^>]*\\b${attr}="${value}"[^>]*>`, "i");
}

function render(route, p) {
  const url = route === "404" ? null : `${site}${route === "/" ? "/" : route}`;
  let html = shell;
  const swap = (re, tag) => {
    if (!re.test(html)) throw new Error(`prerender-seo: tag not found in build/index.html: ${re}`);
    html = html.replace(re, tag);
  };
  swap(/<title>[\s\S]*?<\/title>/i, `<title>${esc(p.title)}</title>`);
  swap(metaRe("name", "description"), `<meta name="description" data-rh="true" content="${esc(p.description)}">`);
  swap(metaRe("name", "robots"), `<meta name="robots" data-rh="true" content="${p.noindex ? "noindex, follow" : "index, follow, max-image-preview:large"}">`);
  swap(metaRe("property", "og:title"), `<meta property="og:title" data-rh="true" content="${esc(p.title)}">`);
  swap(metaRe("property", "og:description"), `<meta property="og:description" data-rh="true" content="${esc(p.description)}">`);
  swap(metaRe("property", "og:url"), url ? `<meta property="og:url" data-rh="true" content="${url}">` : "");
  swap(metaRe("name", "twitter:title"), `<meta name="twitter:title" data-rh="true" content="${esc(p.title)}">`);
  swap(metaRe("name", "twitter:description"), `<meta name="twitter:description" data-rh="true" content="${esc(p.description)}">`);
  if (/rel="canonical"/i.test(html)) throw new Error("prerender-seo: build/index.html must not contain a canonical");
  const canonical = url && !p.noindex ? `<link rel="canonical" data-rh="true" href="${url}">` : "";
  // text for crawlers that don't run JavaScript
  const links = Object.entries(pages)
    .filter(([r, x]) => !x.noindex && r !== route)
    .map(([r, x]) => `<a href="${r}">${esc(x.title.split(" – ")[0])}</a>`)
    .join(" · ");
  const fallback = `<noscript><h1>${esc(p.title)}</h1><p>${esc(p.description)}</p><p>${links}</p></noscript>`;
  html = html.replace("</head>", `${canonical}</head>`);
  html = /<noscript>[\s\S]*?<\/noscript>/i.test(html)
    ? html.replace(/<noscript>[\s\S]*?<\/noscript>/i, fallback)
    : html.replace(/<body([^>]*)>/i, `<body$1>${fallback}`);
  return html;
}

const today = new Date().toISOString().slice(0, 10);
let written = 0;
for (const [route, p] of Object.entries(pages)) {
  const html = render(route, p);
  const file = route === "/" ? "index.html" : route === "404" ? "404.html" : `${route.replace(/^\//, "")}.html`;
  fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
  fs.writeFileSync(path.join(out, file), html);
  written++;
}

const urls = Object.entries(pages)
  .filter(([route, p]) => route !== "404" && !p.noindex && p.sitemap)
  .map(
    ([route, p]) =>
      `  <url>\n    <loc>${site}${route === "/" ? "/" : route}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${p.sitemap.changefreq}</changefreq>\n    <priority>${p.sitemap.priority}</priority>\n  </url>`
  );
fs.writeFileSync(
  path.join(out, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`
);

fs.writeFileSync(
  path.join(out, "robots.txt"),
  [
    "User-agent: *",
    "Allow: /",
    "",
    "# account and app areas: nothing useful to index",
    "Disallow: /api/",
    "Disallow: /profile",
    "Disallow: /auth/",
    "# same page with tracking parameters: avoid duplicates",
    "Disallow: /*?*",
    "",
    "# /login, /register and /game stay crawlable on purpose: they carry a",
    "# noindex tag, and Google can only see that tag if it may fetch the page.",
    "",
    `Sitemap: ${site}/sitemap.xml`,
    "",
  ].join("\n")
);

console.log(`› SEO: ${written} pages prerendered, sitemap.xml (${urls.length} URLs) and robots.txt written`);
