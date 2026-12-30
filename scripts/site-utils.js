const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const SITE_ORIGIN = "https://happyebook.com";
const BOOKS_JSON = path.join(ROOT, "src", "books.json");
const REQUIRED_BOOK_FIELDS = [
  "id",
  "title",
  "author",
  "category",
  "type",
  "format",
  "cover",
  "description",
  "priceLabel",
];
const VALID_BOOK_TYPES = new Set(["free", "paid", "web", "catalog"]);
const PUBLIC_HTML_DIRS = [
  "articles",
  "books",
  "learning",
  "mini-projects",
  "resources",
];
const ROOT_PUBLIC_PAGES = [
  "index.html",
  "books.html",
  "book.html",
  "about.html",
  "contact.html",
  "privacy.html",
  "affiliate-disclosure.html",
];

function readText(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function fileExists(relativePath) {
  return fs.existsSync(path.join(ROOT, relativePath));
}

function readBooks() {
  const books = JSON.parse(fs.readFileSync(BOOKS_JSON, "utf8"));
  if (!Array.isArray(books)) {
    throw new Error("src/books.json must contain an array.");
  }
  return books;
}

function isExternalUrl(value) {
  return /^https?:\/\//i.test(String(value || ""));
}

function normalizeAssetPath(value) {
  if (!value || isExternalUrl(value)) {
    return "";
  }
  return String(value).replace(/^(\.\.\/)+/, "").replace(/^\.\//, "");
}

function publicBookPagePath(book) {
  return path.join("books", `${book.id}.html`).replace(/\\/g, "/");
}

function publicBookUrl(book) {
  return `${SITE_ORIGIN}/${publicBookPagePath(book)}`;
}

function walkHtmlFiles(dirRelativePath) {
  const dirPath = path.join(ROOT, dirRelativePath);
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const entryRelativePath = path.join(dirRelativePath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkHtmlFiles(entryRelativePath));
    } else if (entry.isFile() && entry.name.endsWith(".html")) {
      results.push(entryRelativePath.replace(/\\/g, "/"));
    }
  }
  return results;
}

function pathToPublicUrl(relativePath) {
  const normalized = relativePath.replace(/\\/g, "/");
  if (normalized === "index.html") {
    return `${SITE_ORIGIN}/`;
  }
  if (normalized.endsWith("/index.html")) {
    return `${SITE_ORIGIN}/${normalized.replace(/index\.html$/, "")}`;
  }
  return `${SITE_ORIGIN}/${normalized}`;
}

function htmlAttributes(tag) {
  return Object.fromEntries([...tag.matchAll(/([a-z][a-z-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)]
    .map(([, key, doubleQuoted, singleQuoted]) => [key.toLowerCase(), doubleQuoted ?? singleQuoted]));
}

function isNoindex(html) {
  return [...html.matchAll(/<meta\b[^>]*>/gi)].some(([tag]) => {
    const { name = "", content = "" } = htmlAttributes(tag);
    return /^(robots|googlebot)$/i.test(name) && /(?:^|[\s,])(?:noindex|none)(?=$|[\s,])/i.test(content);
  });
}

function isIndexableBook(book, html) {
  const proof = book.purchaseVerification;
  const validProof = proof?.status === "purchase-control-visible" &&
    /^\d{4}-\d{2}-\d{2}$/.test(proof.checkedAt || "") &&
    [book.koboUrl, book.buyUrl].includes(proof.url) && !!proof.url;
  if (book.published === false || book.storeStatus === "coming-soon" || !validProof || isNoindex(html)) return false;
  const canonicals = [...html.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => htmlAttributes(tag))
    .filter(({rel}) => /(?:^|\s)canonical(?:$|\s)/i.test(rel || ""));
  return canonicals.length === 1 && canonicals[0].href === publicBookUrl(book);
}

function collectPublicHtmlPaths() {
  const paths = new Set();
  for (const page of ROOT_PUBLIC_PAGES) {
    if (fileExists(page) && !isNoindex(readText(page))) paths.add(page);
  }
  for (const dir of PUBLIC_HTML_DIRS.filter(dir => dir !== "books")) {
    for (const file of walkHtmlFiles(dir)) {
      if (!isNoindex(readText(file))) paths.add(file);
    }
  }
  for (const book of readBooks()) {
    const file = publicBookPagePath(book);
    if (fileExists(file) && isIndexableBook(book, readText(file))) paths.add(file);
  }
  return Array.from(paths).sort((a, b) => pathToPublicUrl(a).localeCompare(pathToPublicUrl(b)));
}

function extractSitemapUrls() {
  if (!fileExists("sitemap.xml")) {
    return new Set();
  }
  const xml = readText("sitemap.xml");
  const urls = new Set();
  const locPattern = /<loc>([^<]+)<\/loc>/g;
  let match;
  while ((match = locPattern.exec(xml))) {
    urls.add(match[1].trim());
  }
  return urls;
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function lastModifiedForPath(relativePath) {
  try {
    const status = execFileSync("git", ["status", "--porcelain", "--", relativePath], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (status) return todayIsoDate();

    const value = execFileSync("git", ["log", "-1", "--format=%cs", "--", relativePath], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  } catch {
    // Fall back when the release package does not include Git history.
  }
  return fs.statSync(path.join(ROOT, relativePath)).mtime.toISOString().slice(0, 10);
}

function priorityForPath(relativePath) {
  if (relativePath === "index.html") {
    return "1.0";
  }
  if (relativePath === "books.html") {
    return "0.9";
  }
  if (relativePath.startsWith("learning/") || relativePath.startsWith("mini-projects/")) {
    return "0.85";
  }
  if (relativePath.startsWith("books/")) {
    return "0.75";
  }
  return "0.7";
}

function changefreqForPath(relativePath) {
  if (relativePath.startsWith("books/")) {
    return "monthly";
  }
  return "weekly";
}

function validateBooks({ includeSitemap = false } = {}) {
  const books = readBooks();
  const errors = [];
  const warnings = [];
  const seenIds = new Map();
  const seenGoogleIds = new Map();
  const seenGoogleKeys = new Map();
  const seenPurchaseUrls = new Set();

  books.forEach((book, index) => {
    const label = book && book.id ? book.id : `index ${index}`;
    const verification = book.purchaseVerification;
    let purchaseUrlValid = false;
    try {
      const url = new URL(verification?.url);
      purchaseUrlValid = url.protocol === "https:" && !url.username && !url.password && (
        (url.hostname === "www.kobo.com" && /^\/[^/]+\/[^/]+\/ebook\/[^/]+$/.test(url.pathname)) ||
        (url.hostname === "www.books.com.tw" && /^\/products\/[A-Za-z0-9]+$/.test(url.pathname)) ||
        (url.hostname === "readmoo.com" && /^\/book\/[0-9]+$/.test(url.pathname)) ||
        (url.hostname === "leanpub.com" && /^\/[a-z0-9-]+$/.test(url.pathname))
      );
    } catch { /* Invalid or absent purchase URL. */ }
    if (book.storeStatus === "coming-soon") {
      if (book.type !== "catalog" || book.koboUrl || book.buyUrl || book.readUrl || book.downloadUrl ||
          verification || book.priceLabel !== "近日上市" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(book.submissionVerifiedOn || "")) {
        errors.push(`${label}: coming-soon entries must be verified submissions with no action URLs.`);
      }
    } else {
      if (book.type !== "paid" || verification?.status !== "purchase-control-visible" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(verification?.checkedAt || "") || !purchaseUrlValid ||
          ![book.koboUrl, book.buyUrl].includes(verification?.url)) {
        errors.push(`${label}: a verified retailer product purchase URL is required for the public catalog.`);
      }
      if (seenPurchaseUrls.has(verification?.url)) errors.push(`${label}: duplicate retailer product URL.`);
      seenPurchaseUrls.add(verification?.url);
      for (const key of ["buyUrl", "koboUrl"]) {
        if (book[key] && book[key] !== verification?.url) errors.push(`${label}: unverified ${key}.`);
      }
    }

    for (const field of REQUIRED_BOOK_FIELDS) {
      const value = book[field];
      const hasValue = Array.isArray(value) ? value.length > 0 : String(value || "").trim().length > 0;
      if (!hasValue) {
        errors.push(`${label}: missing required field "${field}".`);
      }
    }

    if (book.id && /\s|[\\/]/.test(book.id)) {
      errors.push(`${label}: id must not contain spaces or slashes.`);
    }

    if (book.id) {
      if (seenIds.has(book.id)) {
        errors.push(`${label}: duplicate id also used at index ${seenIds.get(book.id)}.`);
      } else {
        seenIds.set(book.id, index);
      }
    }

    if (book.type && !VALID_BOOK_TYPES.has(book.type)) {
      errors.push(`${label}: type "${book.type}" is not one of free, paid, web, catalog.`);
    }

    if (book.category && !Array.isArray(book.category) && typeof book.category !== "string") {
      errors.push(`${label}: category must be a string or array.`);
    }


    const storeUrl = book.buyUrl || book.readUrl || "";
    let googleId = "";
    try {
      googleId = new URL(storeUrl, SITE_ORIGIN).searchParams.get("id") || "";
    } catch {
      googleId = "";
    }
    if (googleId) {
      if (seenGoogleIds.has(googleId)) {
        errors.push(`${label}: duplicate Google Books id ${googleId} also used by ${seenGoogleIds.get(googleId)}.`);
      } else {
        seenGoogleIds.set(googleId, label);
      }
    }
    if (book.googleBooksKey) {
      if (seenGoogleKeys.has(book.googleBooksKey)) {
        errors.push(`${label}: duplicate googleBooksKey ${book.googleBooksKey} also used by ${seenGoogleKeys.get(book.googleBooksKey)}.`);
      } else {
        seenGoogleKeys.set(book.googleBooksKey, label);
      }
    }

    const coverPath = normalizeAssetPath(book.cover);
    if (coverPath && !fileExists(coverPath)) {
      errors.push(`${label}: cover file not found: ${book.cover}`);
    }
    if (book.googleBooksKey && coverPath.startsWith("assets/images/google-book-cover-images/")) {
      const key = String(book.googleBooksKey).replace(/^GGKEY:/i, "");
      const coverName = path.basename(coverPath);
      const expectedPrefix = `GGKEY_${key}_partner-cover`;
      const pendingPlaceholder = `GGKEY_${key}_cover-pending.svg`;
      if (!coverName.startsWith(expectedPrefix) && coverName !== pendingPlaceholder) {
        errors.push(`${label}: cover filename does not match googleBooksKey ${book.googleBooksKey}: ${coverName}.`);
      }
    }

    if (book.id && !fileExists(publicBookPagePath(book))) {
      errors.push(`${label}: missing static book page ${publicBookPagePath(book)}.`);
    }

    const hasActionUrl = Boolean(book.readUrl || book.buyUrl || book.koboUrl || book.downloadUrl);
    if (!hasActionUrl && book.type !== "catalog") {
      warnings.push(`${label}: no readUrl, buyUrl, koboUrl, or downloadUrl.`);
    }
  });

  if (includeSitemap) {
    const sitemapUrls = extractSitemapUrls();
    for (const book of books) {
      const pagePath = book.id ? publicBookPagePath(book) : "";
      if (!pagePath || !fileExists(pagePath) || !isIndexableBook(book, readText(pagePath))) continue;
      if (book.id && !sitemapUrls.has(publicBookUrl(book))) {
        errors.push(`${book.id}: missing from sitemap.xml.`);
      }
    }
  }

  return {
    books,
    errors,
    warnings,
  };
}

function printReport(title, result) {
  console.log(title);
  console.log(`Books: ${result.books.length}`);
  console.log(`Errors: ${result.errors.length}`);
  console.log(`Warnings: ${result.warnings.length}`);

  if (result.errors.length) {
    console.log("\nErrors:");
    result.errors.forEach((message) => console.log(`- ${message}`));
  }

  if (result.warnings.length) {
    console.log("\nWarnings:");
    result.warnings.forEach((message) => console.log(`- ${message}`));
  }
}

module.exports = {
  ROOT,
  SITE_ORIGIN,
  collectPublicHtmlPaths,
  changefreqForPath,
  extractSitemapUrls,
  fileExists,
  lastModifiedForPath,
  isIndexableBook,
  pathToPublicUrl,
  priorityForPath,
  publicBookPagePath,
  publicBookUrl,
  readBooks,
  readText,
  todayIsoDate,
  validateBooks,
  xmlEscape,
  printReport,
};

