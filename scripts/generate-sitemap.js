const fs = require("fs");
const path = require("path");
const {
  ROOT,
  changefreqForPath,
  collectPublicHtmlPaths,
  extractSitemapUrls,
  lastModifiedForPath,
  pathToPublicUrl,
  priorityForPath,
  xmlEscape,
} = require("./site-utils");

const paths = collectPublicHtmlPaths();
if (process.argv.includes("--check")) {
  const expected = new Set(paths.map(pathToPublicUrl));
  const actual = extractSitemapUrls();
  const missing = [...expected].filter(url => !actual.has(url));
  const unexpected = [...actual].filter(url => !expected.has(url));
  // Reject duplicate locs as well as missing and unexpected URLs.
  const locCount = (fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8").match(/<loc>/g) || []).length;
  if (missing.length || unexpected.length || actual.size !== locCount) {
    console.error({ missing, unexpected, duplicateLocs: locCount - actual.size });
    process.exit(1);
  }
  console.log(`Sitemap matches ${expected.size} public URLs.`);
  process.exit(0);
}
const urls = paths.map((relativePath) => ({
  loc: pathToPublicUrl(relativePath),
  lastmod: lastModifiedForPath(relativePath),
  changefreq: changefreqForPath(relativePath),
  priority: priorityForPath(relativePath),
}));

const xml = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...urls.flatMap((url) => [
    "  <url>",
    `    <loc>${xmlEscape(url.loc)}</loc>`,
    `    <lastmod>${url.lastmod}</lastmod>`,
    `    <changefreq>${url.changefreq}</changefreq>`,
    `    <priority>${url.priority}</priority>`,
    "  </url>",
  ]),
  "</urlset>",
  "",
].join("\n");

fs.writeFileSync(path.join(ROOT, "sitemap.xml"), xml, "utf8");

const bookUrlCount = urls.filter((url) => url.loc.includes("/books/")).length;
console.log(`Generated sitemap.xml with ${urls.length} URLs.`);
console.log(`Book URLs: ${bookUrlCount}`);
