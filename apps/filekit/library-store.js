import { FileKitError, safeOutputName } from "./core.js";

const DATABASE_NAME = "filekit-library";
const DATABASE_VERSION = 1;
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

  async function listEntries({ query = "", category = "", tag = "", favorite, archived, sort = "recent", limit = 500, offset = 0 } = {}) {
    const db = await database();
    const entries = await requestValue(db.transaction("entries", "readonly").objectStore("entries").getAll());
    const needle = String(query).trim().toLowerCase();
    const filtered = entries.filter(entry => {
      if (category && entry.category !== category) return false;
      if (tag && !(entry.tags || []).includes(tag)) return false;
      if (favorite !== undefined && entry.favorite !== favorite) return false;
      if (archived !== undefined && entry.archived !== archived) return false;
      if (needle) {
        const haystack = [entry.name, entry.purpose, entry.category, entry.folder, ...(entry.tags || [])].join(" ").toLowerCase();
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
    const allowed = ["name", "category", "purpose", "folder", "tags", "favorite", "archived"];
    const patch = {};
    for (const key of allowed) if (Object.hasOwn(changes, key)) patch[key] = key === "tags" ? normalizedTags(changes[key]) : changes[key];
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
    const db = await database();
    const tx = db.transaction(["entries", "blobs"], "readwrite");
    tx.objectStore("entries").delete(id);
    tx.objectStore("blobs").delete(id);
    await transactionDone(tx);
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

  async function requestPersistentStorage() {
    if (!globalThis.navigator?.storage?.persist) return false;
    return navigator.storage.persist();
  }

  return { saveFile, listEntries, getEntry, getBlob, updateEntry, markOpened, deleteEntry, getStats, requestPersistentStorage };
}
