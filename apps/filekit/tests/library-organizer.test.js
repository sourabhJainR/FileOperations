import test from "node:test";
import assert from "node:assert/strict";
import { classifyFile, buildOrganizationPlan, shouldIgnorePath } from "../organizer.js";
import { archiveCandidates } from "../library-store.js";

const now = new Date("2026-12-01T00:00:00Z").getTime();

test("file names create useful finance labels and a year-aware destination", () => {
  const result = classifyFile({ name: "Acme_Invoice_2025.pdf", path: "Downloads/Acme_Invoice_2025.pdf", lastModified: now }, { now });
  assert.equal(result.area, "Documents");
  assert.equal(result.purpose, "Invoice or receipt");
  assert.ok(result.tags.includes("finance"));
  assert.equal(result.year, "2025");
  assert.equal(result.needsReview, false);
});

test("existing folder context helps classify otherwise generic files", () => {
  const result = classifyFile({ name: "scan-004.pdf", path: "Old records/Legal/scan-004.pdf", lastModified: now }, { now });
  assert.equal(result.area, "Documents");
  assert.equal(result.section, "Legal");
  assert.ok(result.confidence >= 0.8);
});

test("file type rules classify media, spreadsheets, code and archives", () => {
  assert.equal(classifyFile({ name: "holiday.jpg", lastModified: now }, { now }).section, "Images");
  assert.equal(classifyFile({ name: "budget.xlsx", lastModified: now }, { now }).section, "Spreadsheets");
  assert.equal(classifyFile({ name: "worker.rs", lastModified: now }, { now }).purpose, "Source code");
  assert.equal(classifyFile({ name: "backup.zip", lastModified: now }, { now }).area, "Archives");
});

test("ambiguous file names are routed to a review folder, not guessed", () => {
  const result = classifyFile({ name: "scan-004.bin", path: "Downloads/scan-004.bin", lastModified: now }, { now });
  assert.equal(result.needsReview, true);
  assert.equal(result.area, "Review");
  const [item] = buildOrganizationPlan([{ name: "scan-004.bin", path: "Downloads/scan-004.bin", size: 50, lastModified: now }], { now });
  assert.equal(item.targetFolder, "Review/Unsorted");
});

test("organizer ignores generated and hidden directories", () => {
  for (const path of [".git/config", "project/node_modules/pkg/index.js", "app/dist/bundle.js", "app/.env", "Thumbs.db"]) {
    assert.equal(shouldIgnorePath(path), true, path);
  }
  assert.equal(shouldIgnorePath("Documents/Invoice.pdf"), false);
});

test("organizer creates deterministic conflict-safe names", () => {
  const files = [
    { name: "invoice.pdf", path: "Inbox/a/invoice.pdf", size: 10, lastModified: now },
    { name: "invoice.pdf", path: "Inbox/b/invoice.pdf", size: 11, lastModified: now }
  ];
  const plan = buildOrganizationPlan(files, { now });
  assert.notEqual(plan[0].targetPath, plan[1].targetPath);
  assert.match(plan[1].targetPath, /invoice \(2\)\.pdf$/);
  assert.ok(plan.every(item => item.action === "move"));
});

test("archive candidates exclude favorites, already archived and recently used files", () => {
  const day = 24 * 60 * 60 * 1000;
  const entries = [
    { id: "old", addedAt: now - 220 * day, lastOpenedAt: now - 200 * day },
    { id: "favorite", favorite: true, addedAt: now - 400 * day },
    { id: "archived", archived: true, addedAt: now - 400 * day },
    { id: "recent", addedAt: now - 10 * day }
  ];
  assert.deepEqual(archiveCandidates(entries, { days: 180, now }).map(item => item.id), ["old"]);
});

import { compressForStorage, decompressFromStorage } from "../library-store.js";
import { exportOrganizedZip } from "../organizer.js";
import JSZip from "jszip";

test("text storage compression is reversible and only used when it saves enough space", async () => {
  const text = "Quarterly planning and budget notes. ".repeat(500);
  const file = Object.assign(new Blob([text], { type: "text/plain" }), { name: "notes.txt", lastModified: now });
  const result = await compressForStorage(file);
  if (typeof CompressionStream !== "undefined") {
    assert.equal(result.encoding, "gzip");
    assert.ok(result.storedSize < result.originalSize * 0.92);
    const restored = await decompressFromStorage(result.blob, result.encoding);
    assert.equal(await restored.text(), text);
  } else {
    assert.equal(result.encoding, "identity");
  }
});

test("already-compressed image formats are not recompressed", async () => {
  const file = Object.assign(new Blob([new Uint8Array(4096)], { type: "image/png" }), { name: "photo.png" });
  const result = await compressForStorage(file);
  assert.equal(result.encoding, "identity");
  assert.equal(result.storedSize, file.size);
});

test("organized ZIP export preserves suggested folders and file bytes", async () => {
  const source = Object.assign(new Blob(["invoice body"]), { name: "invoice.pdf", lastModified: now });
  const [planItem] = buildOrganizationPlan([{ file: source, name: source.name, path: "Inbox/invoice.pdf", size: source.size, lastModified: now }], { now });
  const zipBlob = await exportOrganizedZip([planItem], JSZip);
  const zip = await JSZip.loadAsync(await zipBlob.arrayBuffer());
  const item = zip.file(planItem.targetPath);
  assert.ok(item);
  assert.equal(await item.async("string"), "invoice body");
});
