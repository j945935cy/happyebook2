const fs = require("fs");
const path = require("path");
const {
  ROOT,
  collectPublicHtmlPaths,
  isIndexableBook,
  extractSitemapUrls,
  fileExists,
  pathToPublicUrl,
  printReport,
  publicBookUrl,
  readText,
  validateBooks,
} = require("./site-utils");

const result = validateBooks({ includeSitemap: true });
const publicHtmlPaths = collectPublicHtmlPaths();
const sitemapUrls = extractSitemapUrls();
const requiredPages = ["index.html", "books.html", "book.html", "about.html", "contact.html", "404.html"];
const CURRENT_CSS_VERSION = "20261127-1";
const CSS_VERSION_OVERRIDES = new Map();
const CURRENT_SCRIPT_VERSION = "20261128-1";
const SCRIPT_VERSION_OVERRIDES = new Map([["books.html", "20261226-trial-batch4"], ["index.html", "20261226-trial-batch4"], ["book.html", "20261226-trial-batch4"], ["books/claude-code-practical-intro.html", "20261226-trial-batch4"], ["books/ai-workflow-three-minutes.html", "20261226-trial-batch4"], ["books/lead-orca-bots-with-dot-zh.html", "20261226-trial-batch4"], ["books/happy-ebook-selected-vol-01-ed-3.html", "20261226-trial-batch4"], ["books/hermes-quickstart-2.html", "20261226-trial-batch4"], ["books/ai-agent-security-governance-bilingual.html", "20261226-trial-batch4"], ["books/ai-agent-workflow-bilingual.html", "20261226-trial-batch4"], ["books/ai-agent-security-governance-zh.html", "20261226-trial-batch4"]]);
const referencedImagePaths = new Set();

function normalizeReferencedImagePath(pagePath, value) {
  const cleanValue = String(value).replace(/[?#].*$/, "").replace(/\\/g, "/");
  if (cleanValue.startsWith("/")) {
    return cleanValue.replace(/^\/+/, "");
  }
  if (cleanValue.startsWith("assets/")) {
    return cleanValue;
  }
  return path.posix.normalize(path.posix.join(path.posix.dirname(pagePath), cleanValue)).replace(/^(\.\.\/)+/, "");
}

for (const page of requiredPages) {
  if (!fileExists(page)) {
    result.errors.push(`Required page missing: ${page}`);
  }
}

for (const relativePath of publicHtmlPaths) {
  const html = readText(relativePath);

  if (!/\bsrc=["'](?:\.\.\/)*src\/analytics\.js["']/i.test(html)) {
    result.errors.push(`${relativePath}: Google Analytics loader is missing.`);
  }

  if (/\b(?:href|src)=["'](?:\.\.\/)*-3["']/i.test(html)) {
    result.errors.push(`${relativePath}: broken shared asset path ending in "-3".`);
  }

  const cssVersionPattern = /\b(?:href|src)=["'](?:\.\.\/)*src\/styles\.css\?v=([^"']+)["']/gi;
  let cssMatch;
  while ((cssMatch = cssVersionPattern.exec(html))) {
    const expectedCssVersion = CSS_VERSION_OVERRIDES.get(relativePath) || CURRENT_CSS_VERSION;
    if (cssMatch[1] !== expectedCssVersion) {
      result.errors.push(`${relativePath}: shared CSS version is ${cssMatch[1]}, expected ${expectedCssVersion}.`);
    }
  }

  const expectedScriptVersion = SCRIPT_VERSION_OVERRIDES.get(relativePath) || CURRENT_SCRIPT_VERSION;
  const scriptVersionPattern = /\b(?:href|src)=["'](?:\.\.\/)*src\/script\.js\?v=([^"']+)["']/gi;
  let scriptMatch;
  while ((scriptMatch = scriptVersionPattern.exec(html))) {
    if (scriptMatch[1] !== expectedScriptVersion) {
      result.errors.push(`${relativePath}: shared script version is ${scriptMatch[1]}, expected ${expectedScriptVersion}.`);
    }
  }

  const assetPattern = /\b(?:src|href)=["']([^"']+\.(?:png|jpe?g|webp))(?:\?[^"']*)?["']/gi;
  let match;
  while ((match = assetPattern.exec(html))) {
    const value = match[1];
    if (/^https?:\/\//i.test(value)) {
      continue;
    }
    referencedImagePaths.add(normalizeReferencedImagePath(relativePath, value));
  }
}

if (!fileExists("src/analytics.js")) {
  result.errors.push("Google Analytics loader missing: src/analytics.js.");
}

for (const book of result.books) {
  const pagePath = book.id ? `books/${book.id}.html` : "";
  if (pagePath && fileExists(pagePath) && isIndexableBook(book, readText(pagePath)) && !sitemapUrls.has(publicBookUrl(book))) {
    result.errors.push(`${book.id}: missing from sitemap.xml.`);
  }
  if (book.cover && !/^https?:\/\//i.test(book.cover)) {
    referencedImagePaths.add(String(book.cover).replace(/^(\.\.\/)+/, "").replace(/^\.\//, ""));
  }
}

for (const relativePath of publicHtmlPaths) {
  const publicUrl = pathToPublicUrl(relativePath);
  if (!sitemapUrls.has(publicUrl)) {
    result.warnings.push(`${relativePath}: public HTML page is not listed in sitemap.xml.`);
  }
}

for (const imagePath of Array.from(referencedImagePaths).sort()) {
  const absolutePath = path.join(ROOT, imagePath);
  if (!fs.existsSync(absolutePath)) {
    result.errors.push(`Referenced image not found: ${imagePath}`);
    continue;
  }
  const sizeMb = fs.statSync(absolutePath).size / 1024 / 1024;
  if (sizeMb > 2) {
    result.warnings.push(`Large referenced image may slow GitHub Pages loading: ${imagePath} (${sizeMb.toFixed(1)} MB)`);
  }
}

printReport("Happy eBook site preflight", result);
console.log(`\nPublic HTML pages: ${publicHtmlPaths.length}`);
console.log(`Sitemap URLs: ${sitemapUrls.size}`);

if (result.errors.length) {
  process.exit(1);
}

console.log("\nPASS: site data, pages, assets, and sitemap checks completed.");

