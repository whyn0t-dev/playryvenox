/**
 * Builds the CrazyGames version of Ryvenox Empire and zips it for upload.
 *
 *   yarn build:crazygames      (or: npm run build:crazygames)
 *
 * Output: build-crazygames/ and crazygames-build.zip (upload it in the
 * CrazyGames Developer Portal / QA Tool, game type "HTML5").
 *
 * Differences with the website build:
 *  - REACT_APP_PLATFORM=crazygames: full-screen game, CrazyGames login & ads only
 *  - PUBLIC_URL=. : relative asset paths (the game is served from a sub-folder)
 *  - <!-- web-only --> blocks removed from index.html (AdSense, Google CMP,
 *    PostHog, Emergent, canonical/sitemap), ads.txt and source maps removed
 *  - CrazyGames SDK v3 loaded in <head>
 */
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const out = path.join(root, "build-crazygames");
const zipPath = path.join(root, "crazygames-build.zip");

const env = {
  ...process.env,
  REACT_APP_PLATFORM: "crazygames",
  PUBLIC_URL: ".",
  BUILD_PATH: out,
  GENERATE_SOURCEMAP: "false",
  INLINE_RUNTIME_CHUNK: "false",
};

// ---- index.html: strip <!-- web-only --> blocks BEFORE building (the build
// minifies HTML and drops comments), then always restore the original.
const templatePath = path.join(root, "public", "index.html");
const original = fs.readFileSync(templatePath, "utf8");
let html = original.replace(/<!--\s*web-only:start[\s\S]*?web-only:end\s*-->/g, "");
if (/adsbygoogle|posthog|fundingchoices|emergent\.sh/.test(html)) {
  throw new Error("public/index.html has web-only scripts outside the web-only markers");
}
html = html.replace(
  "<head>",
  '<head>\n\t\t<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>'
);
console.log(`› index.html: ${original.length - html.length} bytes of web-only code removed`);

console.log("› Building CrazyGames version…");
fs.writeFileSync(templatePath, html);
try {
  execSync("npx craco build", { cwd: root, env, stdio: "inherit" });
} finally {
  fs.writeFileSync(templatePath, original);
}
const indexPath = path.join(out, "index.html");
const built = fs.readFileSync(indexPath, "utf8");
if (/adsbygoogle|posthog|fundingchoices|emergent\.sh/.test(built) || !built.includes("crazygames-sdk-v3")) {
  throw new Error("Unexpected build/index.html content");
}

// ---- files that must not ship to a portal
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]
  );
for (const f of walk(out)) {
  const base = path.basename(f);
  if (base === "ads.txt" || base === ".htaccess" || base === "og-cover-ryvenox.png" || base === ".DS_Store" || f.endsWith(".map") || base === "asset-manifest.json") {
    fs.unlinkSync(f);
  }
}

// ---- size report (portals care about the initial download)
const files = walk(out);
const total = files.reduce((s, f) => s + fs.statSync(f).size, 0);
const initial = files
  .filter((f) => /main\.[^/]+\.(js|css)$/.test(f) || f === indexPath)
  .reduce((s, f) => s + fs.statSync(f).size, 0);
console.log(`› ${files.length} files, ${(total / 1048576).toFixed(2)} MB total, initial JS+CSS ${(initial / 1048576).toFixed(2)} MB`);

// ---- zip
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
try {
  execSync(`cd "${out}" && zip -qr "${zipPath}" .`, { stdio: "inherit", shell: "/bin/bash" });
  console.log(`✓ ${path.relative(root, zipPath)} ready (${(fs.statSync(zipPath).size / 1048576).toFixed(2)} MB)`);
} catch (_) {
  console.log("! 'zip' not found: zip the content of build-crazygames/ yourself (index.html at the root).");
}
