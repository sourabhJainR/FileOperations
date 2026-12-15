import { FileKitError, safeOutputName } from "./core.js";

const DATABASE_NAME = "filekit-library";
const DATABASE_VERSION = 3;
const TEXT_EXTENSIONS = new Set(["txt", "md", "csv", "json", "xml", "html", "htm", "css", "js", "ts", "yaml", "yml", "log", "svg"]);
const MAX_AUTO_COMPRESS_BYTES = 32 * 1024 * 1024;

function makeId() {
  return globalThis.crypto?.randomUUID?.() || ("file-" + Date.now() + "-" + Math.random().toString(36).slice(2));
}
function requestValue(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Library storage request failed."));
  });
}
function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error("Library storage transaction was aborted."));
    transaction.onerror = () => reject(transaction.error || new Error("Library storage transaction failed."));
  });
}
function normalizedTags(tags) {
  return [...new Set((Array.isArray(tags) ? tags : []).map(tag => String(tag).trim().toLowerCase().replace(/[^a-z0-9 _-]/g, "").slice(0, 32)).filter(Boolean))].slice(0, 30);
}
function extensionOf(name) {
  return String(name).split(".").pop()?.toLowerCase() || "";
}
function canCompress(file) {
  const ext = extensionOf(file.name);
  return (TEXT_EXTENSIONS.has(ext) || /^text\/|application\/(json|xml)/i.test(file.type || "")) &&
    file.size > 1024 && file.size <= MAX_AUTO_COMPRESS_BYTES &&
    !/\.svgz$/i.test(file.name);
}

export async function compressForStorage(file, { minimumSaving = 0.08 } = {}) {
  const source = file instanceof Blob ? file : new Blob([file]);
  if (!canCompress(file) || typeof CompressionStream === "undefined" || typeof Response === "undefined") {
    return { blob: source, encoding: "identity", originalSize: source.size, storedSize: source.size, ratio: 1 };
  }
  try {
    const compressed = await new Response(source.stream().pipeThrough(new CompressionStream("gzip"))).blob();
    if (compressed.size >= source.size * (1 - minimumSaving)) {
      return { blob: source, encoding: "identity", originalSize: source.size, storedSize: source.size, ratio: 1 };
    }
    return {
      blob: new Blob([compressed], { type: "application/gzip" }),
      encoding: "gzip",
      originalSize: source.size,
      storedSize: compressed.size,
      ratio: compressed.size / Math.max(source.size, 1)
    };
  } catch {
    return { blob: source, encoding: "identity", originalSize: source.size, storedSize: source.size, ratio: 1 };
  }
}

export async function decompressFromStorage(blob, encoding = "identity") {
  if (encoding !== "gzip") return blob;
  if (typeof DecompressionStream === "undefined" || typeof Response === "undefined") {
    throw new FileKitError("DECOMPRESSION_UNAVAILABLE", "This browser cannot decompress this library item. Open it in a current browser.");
  }
  try {
    return await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).blob();
  } catch (error) {
    throw new FileKitError("DECOMPRESSION_FAILED", "The stored file could not be decompressed.", { cause: error?.message });
  }
}

export function archiveCandidates(entries, { days = 180, now = Date.now() } = {}) {
  const cutoff = now - Math.max(1, Number(days) || 180) * 24 * 60 * 60 * 1000;
  return entries.filter(entry => {
    if (entry.archived || entry.favorite) return false;
    const activity = Number(entry.lastOpenedAt || entry.addedAt || entry.lastModified || 0);
    return activity > 0 && activity < cutoff;
  }).sort((a, b) => Number(a.lastOpenedAt || a.addedAt || 0) - Number(b.lastOpenedAt || b.addedAt || 0));
}


async function contentFingerprint(blob) {
  if (!globalThis.crypto?.subtle || blob.size > 100 * 1024 * 1024) return null;
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}
async function searchableText(file) {
  if (file.size > 2 * 1024 * 1024) return "";
  const ext = extensionOf(file.name);
  if (!TEXT_EXTENSIONS.has(ext) && !/^text\//i.test(file.type || "")) return "";
  try { return (await file.text()).replace(/\0/g, " ").slice(0, 500_000).toLowerCase(); } catch { return ""; }
}

export function createFileLibrary({ indexedDB = globalThis.indexedDB } = {}) {
  if (!indexedDB) throw new FileKitError("INDEXEDDB_UNAVAILABLE", "This browser does not support persistent local library storage.");
  let databasePromise;

  function database() {
    if (!databasePromise) {
      databasePromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains("entries")) {
            const entries = db.createObjectStore("entries", { keyPath: "id" });
            entries.createIndex("by_added", "addedAt");
            entries.createIndex("by_category", "category");
            entries.createIndex("by_archived", "archived");
            entries.createIndex("by_favorite", "favorite");
          }
          if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs", { keyPath: "id" });
          if (!db.objectStoreNames.contains("collections")) db.createObjectStore("collections", { keyPath: "id" });
          if (!db.objectStoreNames.contains("rules")) db.createObjectStore("rules", { keyPath: "id" });
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => db.close();
          resolve(db);
        };
        request.onerror = () => reject(request.error || new Error("Could not open local library storage."));
        request.onblocked = () => reject(new FileKitError("LIBRARY_BLOCKED", "Close other FileKit tabs to finish the library update."));
      });
    }
    return databasePromise;
  }

  async function saveFile(file, details = {}) {
    if (!(file instanceof Blob) || typeof file.name !== "string") {
      throw new FileKitError("INVALID_LIBRARY_FILE", "Choose a valid file to add to the library.");
    }
    const compressed = await compressForStorage(file);
    const [contentHash, extractedText] = await Promise.all([contentFingerprint(file), details.searchText !== undefined ? Promise.resolve(String(details.searchText).slice(0, 500_000)) : searchableText(file)]);
    const id = makeId();
    const timestamp = Date.now();
    const entry = {
      id,
      name: safeOutputName(file.name),
      originalName: file.name,
      type: file.type || "application/octet-stream",
      size: file.size,
      storedSize: compressed.storedSize,
      encoding: compressed.encoding,
      compressionRatio: compressed.ratio,
      category: String(details.category || "General"),
      purpose: String(details.purpose || "Unclassified"),
      folder: String(details.folder || "General"),
      sourcePath: String(details.sourcePath || ""),
      tags: normalizedTags(details.tags),
      contentHash,
      searchText: extractedText.toLowerCase(),
      collectionIds: Array.isArray(details.collectionIds) ? [...new Set(details.collectionIds.map(String))] : [],
      deletedAt: null,
      favorite: false,
      archived: false,
      addedAt: timestamp,
      updatedAt: timestamp,
      lastModified: Number(file.lastModified || timestamp),
      lastOpenedAt: null
    };
    const db = await database();
    const tx = db.transaction(["entries", "blobs"], "readwrite");
    tx.objectStore("entries").put(entry);
    tx.objectStore("blobs").put({ id, blob: compressed.blob });
    await transactionDone(tx);
    return entry;
  }

  async function listEntries({ query = "", category = "", tag = "", favorite, archived, sort = "recent", limit = 500, offset = 0, includeTrash = false } = {}) {
    const db = await database();
    const entries = await requestValue(db.transaction("entries", "readonly").objectStore("entries").getAll());
    const needle = String(query).trim().toLowerCase();
    const filtered = entries.filter(entry => {
      if (entry.deletedAt && !includeTrash) return false;
      if (includeTrash === false && entry.deletedAt) return false;
      if (includeTrash === true && !entry.deletedAt) return false;
      if (category && entry.category !== category) return false;
      if (tag && !(entry.tags || []).includes(tag)) return false;
      if (favorite !== undefined && entry.favorite !== favorite) return false;
      if (archived !== undefined && entry.archived !== archived) return false;
      if (needle) {
        const haystack = [entry.name, entry.purpose, entry.category, entry.folder, ...(entry.tags || []), entry.searchText || ""].join(" ").toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
    const comparators = {
      name: (a, b) => a.name.localeCompare(b.name),
      oldest: (a, b) => a.addedAt - b.addedAt,
      largest: (a, b) => b.size - a.size,
      recent: (a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt)
    };
    filtered.sort(comparators[sort] || comparators.recent);
    const start = Math.max(0, Number(offset) || 0);
    const count = Math.min(10000, Math.max(1, Number(limit) || 500));
    return { items: filtered.slice(start, start + count), total: filtered.length };
  }

  async function getEntry(id) {
    const db = await database();
    return requestValue(db.transaction("entries", "readonly").objectStore("entries").get(id));
  }

  async function getBlob(id) {
    const db = await database();
    const record = await requestValue(db.transaction("blobs", "readonly").objectStore("blobs").get(id));
    if (!record) throw new FileKitError("LIBRARY_FILE_MISSING", "The file content is missing from this browser's library.", { id });
    const entry = await getEntry(id);
    if (!entry) throw new FileKitError("LIBRARY_ENTRY_MISSING", "The file details are missing from this browser's library.", { id });
    const decoded = await decompressFromStorage(record.blob, entry.encoding);
    const blob = entry.encoding === "gzip" ? new Blob([decoded], { type: entry.type }) : decoded;
    return { blob, entry };
  }

  async function updateEntry(id, changes = {}) {
    const db = await database();
    const tx = db.transaction("entries", "readwrite");
    const store = tx.objectStore("entries");
    const current = await requestValue(store.get(id));
    if (!current) {
      tx.abort();
      throw new FileKitError("LIBRARY_ENTRY_MISSING", "This file is no longer in the library.", { id });
    }
    const allowed = ["name", "category", "purpose", "folder", "tags", "favorite", "archived", "collectionIds", "deletedAt"];
    const patch = {};
    for (const key of allowed) if (Object.hasOwn(changes, key)) patch[key] = key === "tags" ? normalizedTags(changes[key]) : key === "collectionIds" ? [...new Set((changes[key] || []).map(String))] : changes[key];
    const updated = { ...current, ...patch, updatedAt: Date.now() };
    store.put(updated);
    await transactionDone(tx);
    return updated;
  }

  async function markOpened(id) {
    const db = await database();
    const tx = db.transaction("entries", "readwrite");
    const store = tx.objectStore("entries");
    const entry = await requestValue(store.get(id));
    if (!entry) { tx.abort(); return null; }
    const now = Date.now();
    const updated = { ...entry, lastOpenedAt: now, updatedAt: now };
    store.put(updated);
    await transactionDone(tx);
    return updated;
  }

  async function deleteEntry(id) {
    return moveToTrash(id);
  }

  async function moveToTrash(id) {
    return updateEntry(id, { deletedAt: Date.now() });
  }

  async function restoreFromTrash(id) {
    return updateEntry(id, { deletedAt: null });
  }

  async function permanentlyDelete(id) {
    const db = await database();
    const tx = db.transaction(["entries", "blobs"], "readwrite");
    tx.objectStore("entries").delete(id);
    tx.objectStore("blobs").delete(id);
    await transactionDone(tx);
  }

  async function listTrash(options = {}) {
    return listEntries({ ...options, includeTrash: true, sort: options.sort || "oldest" });
  }

  async function findDuplicates() {
    const { items } = await listEntries({ limit: 10000 });
    const groups = new Map();
    for (const item of items) if (item.contentHash) {
      const group = groups.get(item.contentHash) || [];
      group.push(item); groups.set(item.contentHash, group);
    }
    return [...groups.entries()].filter(([, group]) => group.length > 1).map(([hash, entries]) => ({
      hash, entries, duplicateCount: entries.length - 1,
      reclaimableBytes: entries.slice(1).reduce((sum, entry) => sum + (entry.storedSize || entry.size || 0), 0)
    }));
  }

  async function createCollection(name) {
    const clean = String(name || "").trim().slice(0, 80);
    if (!clean) throw new FileKitError("INVALID_COLLECTION", "Enter a collection name.");
    const db = await database();
    const id = makeId(), collection = { id, name: clean, createdAt: Date.now() };
    const tx = db.transaction("collections", "readwrite");
    tx.objectStore("collections").add(collection);
    await transactionDone(tx);
    return collection;
  }

  async function saveRule(rule) {
    const db = await database();
    const tx = db.transaction("rules", "readwrite");
    tx.objectStore("rules").put(rule);
    await transactionDone(tx);
    return rule;
  }

  async function listRules() {
    const db = await database();
    return requestValue(db.transaction("rules", "readonly").objectStore("rules").getAll());
  }

  async function deleteRule(id) {
    const db = await database();
    const tx = db.transaction("rules", "readwrite");
    tx.objectStore("rules").delete(id);
    await transactionDone(tx);
  }

  async function listCollections() {
    const db = await database();
    return requestValue(db.transaction("collections", "readonly").objectStore("collections").getAll());
  }

  async function exportBackup() {
    const db = await database();
    const [entries, blobs, collections, rules] = await Promise.all([
      requestValue(db.transaction("entries", "readonly").objectStore("entries").getAll()),
      requestValue(db.transaction("blobs", "readonly").objectStore("blobs").getAll()),
      listCollections(),
      listRules()
    ]);
    const totalStoredBytes = blobs.reduce((sum, record) => sum + (record.blob?.size || 0), 0);
    if (totalStoredBytes > 150 * 1024 * 1024) throw new FileKitError("BACKUP_LIMIT", "This library is larger than the 150 MiB backup export limit. Export selected files in smaller groups.");
    const payload = { format: "filekit-library-backup", version: 1, exportedAt: Date.now(), entries, collections, rules, blobs: [] };
    for (const record of blobs) {
      const bytes = new Uint8Array(await record.blob.arrayBuffer());
      let binary = ""; for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      payload.blobs.push({ id: record.id, base64: btoa(binary) });
    }
    return new Blob([JSON.stringify(payload)], { type: "application/json" });
  }

  async function importBackup(file) {
    if (!(file instanceof Blob) || file.size > 200 * 1024 * 1024) throw new FileKitError("BACKUP_LIMIT", "Backup must be smaller than 200 MiB.");
    let payload; try { payload = JSON.parse(await file.text()); } catch { throw new FileKitError("INVALID_BACKUP", "Backup file is not valid JSON."); }
    if (payload?.format !== "filekit-library-backup" || !Array.isArray(payload.entries) || !Array.isArray(payload.blobs) || !Array.isArray(payload.collections) || (payload.rules !== undefined && !Array.isArray(payload.rules))) throw new FileKitError("INVALID_BACKUP", "This is not a supported FileKit library backup.");
    if (payload.entries.length > 10000 || payload.blobs.length !== payload.entries.length) throw new FileKitError("INVALID_BACKUP", "Backup record counts are invalid.");
    const blobMap = new Map(payload.blobs.map(record => [record.id, record.base64]));
    if (blobMap.size !== payload.entries.length) throw new FileKitError("INVALID_BACKUP", "Backup contains duplicate or missing content IDs.");
    const prepared = [];
    let totalStored = 0;
    for (const entry of payload.entries) {
      const encoded = blobMap.get(entry.id);
      if (typeof encoded !== "string" || !entry.id || !entry.name || safeOutputName(entry.name) !== entry.name) throw new FileKitError("INVALID_BACKUP", "Backup contains an incomplete or unsafe file record.");
      if (!Number.isFinite(entry.size) || entry.size < 0 || entry.size > 100 * 1024 * 1024) throw new FileKitError("INVALID_BACKUP", "Backup contains a file outside the supported size limit.", { name: entry.name });
      let binary; try { binary = atob(encoded); } catch { throw new FileKitError("INVALID_BACKUP", "Backup contains invalid file bytes."); }
      const bytes = new Uint8Array(binary.length); for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      totalStored += bytes.byteLength;
      if (totalStored > 150 * 1024 * 1024 || (Number.isFinite(entry.storedSize) && entry.storedSize !== bytes.byteLength)) throw new FileKitError("INVALID_BACKUP", "Backup content sizes do not match their metadata.");
      const storedBlob = new Blob([bytes]);
      if (entry.contentHash && globalThis.crypto?.subtle) {
        const originalBlob = await decompressFromStorage(storedBlob, entry.encoding);
        const actualHash = await contentFingerprint(originalBlob);
        if (actualHash !== entry.contentHash) throw new FileKitError("BACKUP_INTEGRITY_FAILED", "Backup content failed its SHA-256 check.", { name: entry.name });
      }
      prepared.push({ entry: { ...entry, deletedAt: entry.deletedAt || null }, blob: storedBlob });
    }
    const db = await database();
    const tx = db.transaction(["entries", "blobs", "collections"], "readwrite");
    for (const item of prepared) {
      tx.objectStore("entries").put(item.entry);
      tx.objectStore("blobs").put({ id: item.entry.id, blob: item.blob });
    }
    for (const collection of payload.collections) if (collection.id && collection.name) tx.objectStore("collections").put(collection);
    for (const rule of payload.rules || []) if (rule.id && rule.name) tx.objectStore("rules").put(rule);
    await transactionDone(tx);
    return { imported: prepared.length, collections: payload.collections.length, rules: (payload.rules || []).length };
  }

  async function inspectIntegrity() {
    const db = await database();
    const [entries, blobs] = await Promise.all([
      requestValue(db.transaction("entries", "readonly").objectStore("entries").getAll()),
      requestValue(db.transaction("blobs", "readonly").objectStore("blobs").getAll())
    ]);
    const entryIds = new Set(entries.map(entry => entry.id));
    const blobIds = new Set(blobs.map(record => record.id));
    return {
      missingBlobs: entries.filter(entry => !blobIds.has(entry.id)).map(entry => ({ id: entry.id, name: entry.name })),
      orphanBlobs: blobs.filter(record => !entryIds.has(record.id)).map(record => record.id),
      invalidEntries: entries.filter(entry => !entry.id || !entry.name || !Number.isFinite(entry.size) || entry.size < 0).map(entry => entry.id || null),
      totalEntries: entries.length,
      totalBlobs: blobs.length
    };
  }

  async function cleanupOrphanBlobs() {
    const report = await inspectIntegrity();
    if (!report.orphanBlobs.length) return report;
    const db = await database();
    const tx = db.transaction("blobs", "readwrite");
    for (const id of report.orphanBlobs) tx.objectStore("blobs").delete(id);
    await transactionDone(tx);
    return { ...report, removedOrphanBlobs: report.orphanBlobs.length };
  }

  async function getStats() {
    const { items } = await listEntries({ limit: 10000 });
    const totalFiles = items.length;
    const storedBytes = items.reduce((sum, item) => sum + (item.storedSize || item.size), 0);
    const originalBytes = items.reduce((sum, item) => sum + item.size, 0);
    const archivedCount = items.filter(item => item.archived).length;
    const favoriteCount = items.filter(item => item.favorite).length;
    return { totalFiles, storedBytes, originalBytes, archivedCount, favoriteCount, savedBytes: Math.max(0, originalBytes - storedBytes) };
  }

  async function getStorageReport() {
    const { items } = await listEntries({ limit: 10000 });
    const byType = new Map();
    for (const entry of items) {
      const type = extensionOf(entry.name) || "unknown";
      const current = byType.get(type) || { type, count: 0, bytes: 0 };
      current.count++; current.bytes += entry.storedSize || entry.size || 0; byType.set(type, current);
    }
    const duplicates = await findDuplicates();
    const estimate = await globalThis.navigator?.storage?.estimate?.().catch?.(() => null);
    return {
      files: items.length,
      storedBytes: items.reduce((sum, entry) => sum + (entry.storedSize || entry.size || 0), 0),
      originalBytes: items.reduce((sum, entry) => sum + (entry.size || 0), 0),
      compressionSavings: items.reduce((sum, entry) => sum + Math.max(0, (entry.size || 0) - (entry.storedSize || entry.size || 0)), 0),
      duplicateGroups: duplicates.length,
      duplicateBytes: duplicates.reduce((sum, group) => sum + group.reclaimableBytes, 0),
      largest: [...items].sort((a, b) => b.size - a.size).slice(0, 10),
      oldest: [...items].sort((a, b) => (a.lastOpenedAt || a.addedAt || 0) - (b.lastOpenedAt || b.addedAt || 0)).slice(0, 10),
      byType: [...byType.values()].sort((a, b) => b.bytes - a.bytes),
      quota: estimate?.quota || null,
      usage: estimate?.usage || null
    };
  }

  async function requestPersistentStorage() {
    if (!globalThis.navigator?.storage?.persist) return false;
    return navigator.storage.persist();
  }

  return { saveFile, listEntries, getEntry, getBlob, updateEntry, markOpened, deleteEntry, moveToTrash, restoreFromTrash, permanentlyDelete, listTrash, findDuplicates, createCollection, listCollections, saveRule, listRules, deleteRule, exportBackup, importBackup, inspectIntegrity, cleanupOrphanBlobs, getStats, getStorageReport, requestPersistentStorage };
}
