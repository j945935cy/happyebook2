#!/usr/bin/env node
"use strict";

// Read a local Workbench edition/listing export. Never fetch Kobo or publish the export.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { ROOT, readBooks } = require("./site-utils");
const [file, mode, ...rest] = process.argv.slice(2);
if (!file || (mode && mode !== "--apply") || rest.length) {
  console.error("Usage: node scripts/sync-workbench-books.js <private-workbench-export.json> [--apply]");
  process.exit(2);
}
const snapshot = JSON.parse(fs.readFileSync(file, "utf8"));
if (!Array.isArray(snapshot.editions) || !Array.isArray(snapshot.listings)) throw Error("Expected editions and listings arrays");
const editions = new Map(snapshot.editions.map(e => [e.id, e]));
if (editions.size !== snapshot.editions.length) throw Error("Duplicate edition IDs in export");
const books = readBooks();
const koboUrl = value => {
  try {
    const url = new URL(value);
    if (url.origin !== "https://www.kobo.com" || url.username || url.password) return "";
    const match = url.pathname.match(/^\/tw\/[a-z-]+\/ebook\/([^/]+)\/?$/i);
    return match ? `https://www.kobo.com/tw/ebook/${match[1]}` : "";
  } catch { return ""; }
};
const group = (rows, getKey) => {
  const result = new Map();
  for (const row of rows) {
    const key = getKey(row);
    if (key) result.set(key, [...(result.get(key) || []), row]);
  }
  return result;
};
const onsite = group(books, b => koboUrl(b.koboUrl));
const listings = group(snapshot.listings.filter(l => l.channel === "Kobo" && l.market === "TW" && l.mode === "單本販售"), l => koboUrl(l.url));
const verified = l => ["可買", "曾確認可買"].includes(l.status) && /^\d{4}-\d{2}-\d{2}$/.test(l.verified || "") && !l.off;
const isbn13 = s => /^97[89]\d{10}$/.test(s) && [...s].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0) % 10 === 0;
const review = [];
const changes = [];
const siteCodes = group(books, b => b.koboId || b.isbn);
const snapshotCodes = group([...listings.values()].flat(), l => String(l.ref || "").trim());
const explicitEdition = (title = "") => {
  const m = title.match(/第\s*(\d{1,2})\s*版/);
  return m ? `第 ${Number(m[1])} 版` : "";
};
const explicitBilingual = (title = "") => /中英(?:文)?(?:對照|雙語)|Chinese[ -]English Bilingual/i.test(title);
for (const b of books) {
  const proposed = {};
  const key = koboUrl(b.koboUrl);
  const active = listings.get(key) || [];
  const ownEvidence = b.published !== false && b.purchaseVerification?.status === "purchase-control-visible" &&
    /^\d{4}-\d{2}-\d{2}$/.test(b.purchaseVerification.checkedAt || "") &&
    b.koboUrl === b.purchaseVerification.url && !!key;
  const edition = explicitEdition(b.title);
  const bilingual = explicitBilingual(b.title) || explicitBilingual(b.subtitle);
  // Explicit published edition labels can be copied, but never infer "first edition".
  if (ownEvidence && edition && !b.editionLabel) proposed.editionLabel = edition;
  if (ownEvidence && bilingual && !b.languages) proposed.languages = ["zh-Hant", "en"];
  if (key && onsite.get(key)?.length === 1 && active.length === 1 && verified(active[0]) && ownEvidence) {
    const l = active[0], e = editions.get(l.edition_id);
    const ref = String(l.ref || "").trim();
    const refs = [b.isbn, b.koboId].filter(Boolean);
    const lang = String(b.language || "");
    const validLangs = (e?.langs || []).filter(x => /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(x));
    const compatible = (a, z) => a.toLowerCase() === z.toLowerCase() ||
      a.toLowerCase().startsWith(z.toLowerCase() + "-") ||
      z.toLowerCase().startsWith(a.toLowerCase() + "-");
    const expected = e?.editionLabel || explicitEdition(e?.title);
    const clash = (ref && refs.length && !refs.includes(ref)) ||
      (ref && siteCodes.get(ref)?.some(x => x.id !== b.id)) ||
      (ref && snapshotCodes.get(ref)?.some(x => x.edition_id !== l.edition_id)) ||
      (expected && (b.editionLabel || edition) && expected !== (b.editionLabel || edition)) ||
      (lang && validLangs.length && !validLangs.some(x => compatible(lang, x)));
    if (!e || clash) review.push({ id: b.id, reason: "edition/code/language conflict" });
    else {
      if (!b.isbn && !b.koboId && /^\d{13}$/.test(ref)) proposed[isbn13(ref) ? "isbn" : "koboId"] = ref;
      if (!b.editionLabel && expected) proposed.editionLabel = expected;
      if (!e.languageNeedsReview) {
        if (!lang && validLangs.length === 1) proposed.language = validLangs[0];
        if (e.bilingual && validLangs.length > 1) {
          if (!b.languages) proposed.languages = validLangs;
          if (!lang) proposed.language = validLangs.find(x => /^zh(?:-|$)/i.test(x)) || validLangs[0];
        }
      }
    }
  } else if (active.length > 1 || (key && onsite.get(key).length > 1)) {
    review.push({ id: b.id, reason: "duplicate product URL" });
  }
  if (Object.keys(proposed).length) {
    changes.push({ id: b.id, fields: Object.keys(proposed) });
    Object.assign(b, proposed);
  }
}
const siteGaps = [];
for (const [key, rows] of listings) {
  if (!onsite.has(key) && rows.some(verified)) {
    siteGaps.push({ url: rows[0].url, status: rows.length === 1 ? rows[0].status : "重複待核", checkedAt: rows[0].verified });
  }
}
const counts = {};
for (const {fields} of changes) for (const key of fields) counts[key] = (counts[key] || 0) + 1;
console.log(JSON.stringify({ mode: mode || "preview", changed: changes.length, counts,
  missingLanguage: books.filter(b => !b.language).length,
  missingBookCode: books.filter(b => !b.isbn && !b.koboId).length, review, siteGaps, changes }, null, 2));
if (mode === "--apply") {
  if (changes.length) fs.writeFileSync(path.join(ROOT, "src/books.json"), JSON.stringify(books, null, 2) + "\n");
  execFileSync(process.execPath, [path.join(ROOT, "scripts/generate-sitemap.js")], { stdio: ["ignore", 2, 2] });
}
