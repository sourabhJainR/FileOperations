import JSZip from "jszip";
import { applyFileRules, normalizeFileRule } from "./rules.js";
import * as pdfjs from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import * as XLSX from "xlsx";
import * as mammoth from "mammoth";
pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
import { createFileLibrary, archiveCandidates } from "./library-store.js";
import { classifyFile, buildOrganizationPlan, scanDirectoryHandle, applyOrganizationPlan, exportOrganizedZip } from "./organizer.js";

const $ = id => document.getElementById(id);
const library = createFileLibrary();
let allEntries = [];
let view = "library";
let trashEntries = [];
let collections = [];
let automationRules = [];
let collectionFilter = "";
let categoryFilter = "";
let tagFilter = "";
let selectedId = null;
let gridMode = "grid";
let visibleCount = 100;
let currentPlan = [];
let directoryHandle = null;
let previewUrl = null;
let archiveSelection = [];


async function extractSearchText(file) {
  if (!file || file.size > 25 * 1024 * 1024) return "";
  const name = file.name.toLowerCase();
  try {
    if (/\.(txt|md|csv|json|xml|html?|css|js|ts|yaml|yml|log|svg|py|cs|java|rs|go|sql)$/i.test(name) || /^text\//i.test(file.type || "")) {
      return (await file.text()).slice(0, 500_000);
    }
    if (name.endsWith(".pdf")) {
      const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      try {
        const chunks = [];
        for (let pageNo = 1; pageNo <= Math.min(pdf.numPages, 100); pageNo++) {
          const page = await pdf.getPage(pageNo);
          const content = await page.getTextContent();
          chunks.push(content.items.map(item => item.str || "").join(" "));
          if (chunks.join(" ").length >= 500_000) break;
        }
        return chunks.join("\n").slice(0, 500_000);
      } finally { await pdf.destroy(); }
    }
    if (name.endsWith(".docx")) {
      const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
      return result.value.slice(0, 500_000);
    }
    if (/\.(xlsx|xls|xlsm)$/i.test(name)) {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      return workbook.SheetNames.slice(0, 10).map(sheet => XLSX.utils.sheet_to_csv(workbook.Sheets[sheet])).join("\n").slice(0, 500_000);
    }
  } catch { return ""; }
  return "";
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}
function formatBytes(value) {
  const bytes = Number(value || 0);
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB";
}
function formatDate(value) {
  if (!value) return "Not opened yet";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value));
}
function extension(name) {
  const part = String(name || "").split(".").pop();
  return part && part !== name ? part.toUpperCase().slice(0, 5) : "FILE";
}
function iconClass(entry) {
  const ext = extension(entry.name).toLowerCase();
  if (["jpg", "jpeg", "png", "webp", "gif", "svg", "heic"].includes(ext)) return "image";
  if (["xlsx", "xls", "csv", "ods"].includes(ext)) return "sheet";
  if (["zip", "7z", "rar", "gz", "tar"].includes(ext)) return "archive";
  if (["js", "ts", "py", "cs", "java", "rs", "go", "sql"].includes(ext)) return "code";
  if (ext === "pdf") return "pdf";
  return "";
}
function status(message, isError = false) {
  $("statusMessage").textContent = message || "";
  $("statusMessage").classList.toggle("error", Boolean(isError));
}
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function entryMatches(entry, query) {
  const text = [entry.name, entry.purpose, entry.category, entry.folder, ...(entry.tags || []), entry.searchText || ""].join(" ").toLowerCase();
  return text.includes(query);
}
function getVisibleEntries() {
  let entries = [...allEntries];
  if (view === "favorites") entries = entries.filter(entry => entry.favorite && !entry.archived);
  if (view === "trash") entries = [...trashEntries];
  else if (view === "recent") {
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    entries = entries.filter(entry => !entry.archived && Math.max(entry.lastOpenedAt || 0, entry.addedAt || 0) >= cutoff);
    entries.sort((a, b) => Math.max(b.lastOpenedAt || 0, b.addedAt || 0) - Math.max(a.lastOpenedAt || 0, a.addedAt || 0));
  } else if (view === "archives") entries = entries.filter(entry => entry.archived);
  else if (collectionFilter) entries = entries.filter(entry => (entry.collectionIds || []).includes(collectionFilter));
  else entries = entries.filter(entry => !entry.archived);
  if (categoryFilter) entries = entries.filter(entry => entry.category === categoryFilter);
  if (tagFilter) entries = entries.filter(entry => (entry.tags || []).includes(tagFilter));
  const query = $("searchInput").value.trim().toLowerCase();
  if (query) entries = entries.filter(entry => entryMatches(entry, query));
  if (view !== "recent") {
    const sort = $("sortSelect").value;
    const compare = {
      recent: (a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt),
      name: (a, b) => a.name.localeCompare(b.name),
      oldest: (a, b) => a.addedAt - b.addedAt,
      largest: (a, b) => b.size - a.size
    }[sort];
    entries.sort(compare || (() => 0));
  }
  return entries;
}
function refreshSidebar() {
  const active = allEntries.filter(entry => !entry.archived);
  $("allCount").textContent = active.length;
  $("favoriteCount").textContent = active.filter(entry => entry.favorite).length;
  $("archiveCount").textContent = allEntries.filter(entry => entry.archived).length;
  $("trashCount").textContent = trashEntries.length;
  $("ruleNav").innerHTML = automationRules.map(rule => `<div class="tag-chip">${escapeHtml(rule.name)} <button type="button" data-rule-delete="${escapeHtml(rule.id)}" aria-label="Delete rule">×</button></div>`).join("");
  $("ruleNav").querySelectorAll("[data-rule-delete]").forEach(button => button.addEventListener("click", async event => { event.stopPropagation(); if (!confirm("Delete this automation rule?")) return; await library.deleteRule(button.dataset.ruleDelete); await reload(); status("Rule deleted."); }));
  $("collectionNav").innerHTML = collections.map(collection => `<button class="side-link" data-collection="${escapeHtml(collection.id)}">${escapeHtml(collection.name)}</button>`).join("");
  $("collectionNav").querySelectorAll("[data-collection]").forEach(button => button.addEventListener("click", () => { collectionFilter = button.dataset.collection; view = "library"; categoryFilter = ""; tagFilter = ""; render(); }));
  const categoryCounts = new Map();
  active.forEach(entry => categoryCounts.set(entry.category, (categoryCounts.get(entry.category) || 0) + 1));
  document.querySelectorAll("[data-category]").forEach(button => {
    const count = categoryCounts.get(button.dataset.category);
    button.classList.toggle("active", categoryFilter === button.dataset.category && !tagFilter);
    const old = button.querySelector(".side-count");
    if (old) old.remove();
    if (count) {
      const span = document.createElement("span");
      span.className = "side-count";
      span.textContent = count;
      button.append(span);
    }
  });
  const counts = new Map();
  active.forEach(entry => (entry.tags || []).forEach(tag => counts.set(tag, (counts.get(tag) || 0) + 1)));
  const tags = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 12);
  $("tagNav").innerHTML = tags.length ? tags.map(([tag, count]) =>
    '<button class="tag-chip ' + (tagFilter === tag ? "active" : "") + '" data-tag="' + escapeHtml(tag) + '" type="button">#' + escapeHtml(tag) + ' <span>' + count + "</span></button>"
  ).join("") : '<span class="muted small">Tags appear as you add files.</span>';
  $("tagNav").querySelectorAll("[data-tag]").forEach(button => button.addEventListener("click", () => {
    tagFilter = tagFilter === button.dataset.tag ? "" : button.dataset.tag;
    categoryFilter = ""; visibleCount = 100;
    render();
  }));
  document.querySelectorAll("[data-view]").forEach(button => button.classList.toggle("active", button.dataset.view === view && !categoryFilter && !tagFilter));
}
function refreshStats() {
  const total = allEntries.length;
  const stored = allEntries.reduce((sum, entry) => sum + (entry.storedSize || entry.size || 0), 0);
  const original = allEntries.reduce((sum, entry) => sum + (entry.size || 0), 0);
  const saved = Math.max(0, original - stored);
  const archived = allEntries.filter(entry => entry.archived).length;
  $("statFiles").textContent = total.toLocaleString();
  $("statStorage").textContent = formatBytes(stored);
  $("statStorageFoot").textContent = formatBytes(original) + " before compression";
  $("statSaved").textContent = formatBytes(saved);
  $("statArchived").textContent = archived.toLocaleString();
  const stats = navigator.storage?.estimate ? navigator.storage.estimate() : Promise.resolve(null);
  stats.then(result => {
    if (!result?.quota) {
      $("storagePercent").textContent = "On this device";
      $("storageText").textContent = "Your files stay in this browser profile.";
      $("storageBar").style.width = "0%";
      return;
    }
    const percent = Math.min(100, Math.round((result.usage || 0) / result.quota * 100));
    $("storagePercent").textContent = percent + "% used";
    $("storageText").textContent = formatBytes(result.usage || 0) + " used of " + formatBytes(result.quota) + " available to this site.";
    $("storageBar").style.width = percent + "%";
  }).catch(() => {});
}
function renderFilters() {
  const filters = [];
  if (categoryFilter) filters.push(["Category: " + categoryFilter, () => { categoryFilter = ""; render(); }]);
  if (tagFilter) filters.push(["Tag: " + tagFilter, () => { tagFilter = ""; render(); }]);
  $("activeFilters").innerHTML = filters.map(([label], index) =>
    '<span class="filter-pill">' + escapeHtml(label) + '<button type="button" data-filter-index="' + index + '" aria-label="Remove filter">×</button></span>'
  ).join("");
  $("activeFilters").querySelectorAll("[data-filter-index]").forEach(button => button.addEventListener("click", () => filters[Number(button.dataset.filterIndex)][1]()));
  $("clearSearch").classList.toggle("hidden", !filters.length && !$("searchInput").value);
}
function renderCards(entries) {
  $("fileGrid").classList.toggle("list-view", gridMode === "list");
  $("gridView").classList.toggle("selected", gridMode === "grid");
  $("listView").classList.toggle("selected", gridMode === "list");
  const shown = entries.slice(0, visibleCount);
  $("fileGrid").innerHTML = shown.map(entry => {
    const tags = (entry.tags || []).slice(0, 3).map(tag => '<span class="file-tag">#' + escapeHtml(tag) + "</span>").join("");
    const compression = entry.encoding === "gzip" ? '<span class="compression-note">' + Math.round((1 - entry.compressionRatio) * 100) + "% smaller</span>" : "";
    return '<article class="file-card ' + (selectedId === entry.id ? "selected" : "") + '" data-id="' + escapeHtml(entry.id) + '" tabindex="0" role="button" aria-label="Open details for ' + escapeHtml(entry.name) + '">' +
      '<div class="file-card-top"><div class="file-type-icon ' + iconClass(entry) + '">' + escapeHtml(extension(entry.name)) + "</div>" +
      '<button class="favorite-button ' + (entry.favorite ? "on" : "") + '" type="button" data-favorite="' + escapeHtml(entry.id) + '" aria-label="' + (entry.favorite ? "Remove from favorites" : "Add to favorites") + '">' + (entry.favorite ? "★" : "☆") + "</button></div>" +
      "<h3>" + escapeHtml(entry.name) + "</h3><div class=\"file-purpose\">" + escapeHtml(entry.purpose) + "</div>" +
      '<div class="file-tags">' + tags + "</div><div class=\"file-meta\"><span>" + formatBytes(entry.size) + "</span><span>" + escapeHtml(entry.category) + "</span>" + compression + "</div></article>";
  }).join("");
  $("loadMoreWrap").hidden = entries.length <= shown.length;
  $("loadMoreButton").textContent = "Show " + Math.min(100, entries.length - shown.length) + " more files";
  $("fileGrid").querySelectorAll(".file-card").forEach(card => {
    const open = () => openDetails(card.dataset.id);
    card.addEventListener("click", event => { if (!event.target.closest("[data-favorite]")) open(); });
    card.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } });
  });
  $("fileGrid").querySelectorAll("[data-favorite]").forEach(button => button.addEventListener("click", async event => {
    event.stopPropagation();
    const entry = allEntries.find(item => item.id === button.dataset.favorite);
    if (!entry) return;
    await library.updateEntry(entry.id, { favorite: !entry.favorite });
    await reload();
    if (selectedId === entry.id) renderDetails(allEntries.find(item => item.id === entry.id));
  }));
}
function render() {
  refreshSidebar();
  renderFilters();
  const entries = getVisibleEntries();
  const title = view === "favorites" ? "Favorites" : view === "recent" ? "Recently touched" : view === "archives" ? "Your archives" : view === "trash" ? "Trash" : collectionFilter ? (collections.find(c => c.id === collectionFilter)?.name || "Collection") : categoryFilter ? categoryFilter : tagFilter ? "#" + tagFilter : "Your files";
  $("resultsTitle").textContent = title;
  $("resultsCount").textContent = entries.length ? Math.min(entries.length, visibleCount) + " of " + entries.length + " files" : "No matching files";
  $("pageTitle").textContent = view === "archives" ? "A quieter place for older files." : view === "trash" ? "Recently removed files." : view === "favorites" ? "The files you return to." : view === "recent" ? "Pick up where you left off." : "Everything, in its place.";
  $("pageSubtitle").textContent = view === "archives" ? "Archived files remain searchable and can be restored whenever you need them." : view === "trash" ? "Restore files or permanently delete them. Your original files outside FileKit are not affected." : "One calm home for the files you care about. Search by name, purpose, tags or indexed text.";
  $("fileGrid").classList.toggle("hidden", !entries.length);
  $("emptyState").classList.toggle("visible", !entries.length && allEntries.length === 0);
  $("emptyState").classList.toggle("hidden", entries.length > 0 || allEntries.length > 0);
  $("dropZone").classList.toggle("hidden", view === "archives" || view === "trash");
  $("fileGrid").classList.toggle("hidden", !entries.length);
  if (allEntries.length > 0 && !entries.length) {
    $("emptyState").classList.remove("visible");
    $("emptyState").classList.add("hidden");
    $("resultsCount").textContent = "Try another search or clear your filters.";
  }
  renderCards(entries);
  refreshStats();
}
async function reload() {
  const [result, trash, savedCollections, savedRules] = await Promise.all([library.listEntries({ limit: 10000, sort: "recent" }), library.listTrash({ limit: 10000 }), library.listCollections(), library.listRules()]);
  allEntries = result.items;
  trashEntries = trash.items;
  collections = savedCollections;
  automationRules = savedRules;
  render();
}
function typeLabel(entry) {
  return entry.type && entry.type !== "application/octet-stream" ? entry.type : extension(entry.name) + " file";
}
function renderDetails(entry) {
  if (!entry) {
    $("detailsPanel").innerHTML = '<div class="details-empty"><div class="details-icon">⌁</div><strong>Select a file</strong><span>Purpose, tags, storage and quick actions will appear here.</span></div>';
    return;
  }
  const inTrash = Boolean(entry.deletedAt);
  $("detailsPanel").innerHTML = '<div class="details-content">' +
    '<div class="details-preview" id="detailPreview"><span>' + escapeHtml(extension(entry.name)) + "</span></div>" +
    '<div class="eyebrow">' + escapeHtml(entry.category.toUpperCase()) + "</div>" +
    '<h2>' + escapeHtml(entry.name) + "</h2><div class=\"details-purpose\">" + escapeHtml(entry.purpose) + "</div>" +
    '<div class="detail-actions"><button class="button primary" id="downloadDetail" type="button">Download</button><button class="button quiet" id="favoriteDetail" type="button">' + (entry.favorite ? "★ Favorited" : "☆ Favorite") + "</button></div>" +
    '<div class="detail-section"><div class="detail-label">FILE DETAILS</div>' +
    '<div class="detail-meta-row"><span>Size</span><strong>' + formatBytes(entry.size) + "</strong></div>" +
    '<div class="detail-meta-row"><span>Stored</span><strong>' + formatBytes(entry.storedSize || entry.size) + "</strong></div>" +
    '<div class="detail-meta-row"><span>Added</span><strong>' + formatDate(entry.addedAt) + "</strong></div>" +
    '<div class="detail-meta-row"><span>Last opened</span><strong>' + formatDate(entry.lastOpenedAt) + "</strong></div>" +
    '<div class="detail-meta-row"><span>Compression</span><strong>' + (entry.encoding === "gzip" ? Math.round((1 - entry.compressionRatio) * 100) + "% smaller" : "Original format") + "</strong></div></div>" +
    '<div class="detail-section"><div class="detail-label">EDIT LABELS</div>' +
    '<div class="detail-field"><label for="editPurpose">Purpose</label><input id="editPurpose" value="' + escapeHtml(entry.purpose) + '"></div>' +
    '<div class="detail-field"><label for="editCategory">Category</label><select id="editCategory">' + ["Documents", "Work", "Personal", "Media", "Data", "Development", "Archives", "Review", "General"].map(value => '<option ' + (value === entry.category ? "selected" : "") + ">" + value + "</option>").join("") + "</select></div>" +
    '<div class="detail-field"><label for="editFolder">Folder label</label><input id="editFolder" value="' + escapeHtml(entry.folder) + '"></div>' +
    '<div class="detail-field"><label for="editTags">Tags (comma separated)</label><input id="editTags" value="' + escapeHtml((entry.tags || []).join(", ")) + '"></div>' +
    '<div class="detail-field"><label for="editCollections">Collections</label><select id="editCollections" multiple size="3">' + collections.map(collection => '<option value="' + escapeHtml(collection.id) + '" ' + ((entry.collectionIds || []).includes(collection.id) ? "selected" : "") + '>' + escapeHtml(collection.name) + '</option>').join("") + "</select></div>" +
    '<button class="button quiet" id="saveLabels" type="button">Save labels</button></div>' +
    '<div class="detail-section"><div class="detail-label">LOCATION</div><div class="detail-value">' + escapeHtml(entry.sourcePath || entry.folder || "FileKit Library") + "</div></div>" +
    '<div class="detail-actions"><button class="button quiet" id="archiveDetail" type="button">' + (entry.archived ? "Restore to library" : "Archive file") + "</button><button class=\"button quiet\" id=\"removeDetail\" type=\"button\">Remove from library</button></div></div>";
  if (inTrash) {
    $("archiveDetail").hidden = true; $("removeDetail").hidden = true;
    const actions = document.createElement("div"); actions.className = "detail-actions";
    actions.innerHTML = '<button class="button primary" id="restoreDetail" type="button">Restore from Trash</button><button class="button quiet" id="purgeDetail" type="button">Delete permanently</button>';
    $("detailsPanel").querySelector(".details-content").append(actions);
    $("restoreDetail").addEventListener("click", async () => { await library.restoreFromTrash(entry.id); selectedId = null; await reload(); renderDetails(null); status("File restored."); });
    $("purgeDetail").addEventListener("click", async () => { if (!confirm("Permanently delete this FileKit copy? This cannot be undone.")) return; await library.permanentlyDelete(entry.id); selectedId = null; await reload(); renderDetails(null); status("File permanently deleted."); });
  } else {
    $("removeDetail").textContent = "Move to Trash";
    $("removeDetail").addEventListener("click", async () => { if (!confirm("Move this file to Trash? You can restore it later.")) return; await library.moveToTrash(entry.id); selectedId = null; await reload(); renderDetails(null); status("File moved to Trash."); });
  }
  $("downloadDetail").addEventListener("click", () => downloadEntry(entry.id));
  $("favoriteDetail").addEventListener("click", async () => {
    await library.updateEntry(entry.id, { favorite: !entry.favorite });
    await reload();
    renderDetails(allEntries.find(item => item.id === entry.id));
  });
  $("saveLabels").addEventListener("click", async () => {
    const tags = $("editTags").value.split(",").map(tag => tag.trim()).filter(Boolean);
    const collectionIds = [...$("editCollections").selectedOptions].map(option => option.value);
    await library.updateEntry(entry.id, { purpose: $("editPurpose").value.trim() || "Unclassified", category: $("editCategory").value, folder: $("editFolder").value.trim() || "General", tags, collectionIds });
    await reload();
    renderDetails(allEntries.find(item => item.id === entry.id));
    status("Labels saved.");
  });
  $("archiveDetail").addEventListener("click", async () => {
    await library.updateEntry(entry.id, { archived: !entry.archived });
    await reload();
    renderDetails(allEntries.find(item => item.id === entry.id));
    status(entry.archived ? "File restored to your library." : "File moved to Archives.");
  });
  loadPreview(entry).catch(() => {});
}
async function loadPreview(entry) {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  const preview = $("detailPreview");
  if (!preview) return;
  const ext = extension(entry.name).toLowerCase();
  if (entry.size > 24 * 1024 * 1024) {
    preview.innerHTML = '<span>Preview paused for large files</span>';
    return;
  }
  const { blob } = await library.getBlob(entry.id);
  if (blob.type.startsWith("image/")) {
    previewUrl = URL.createObjectURL(blob);
    preview.innerHTML = '<img src="' + previewUrl + '" alt="">';
  } else if (ext === "pdf" && blob.size < 30 * 1024 * 1024) {
    previewUrl = URL.createObjectURL(blob);
    preview.innerHTML = '<iframe title="PDF preview" src="' + previewUrl + '#toolbar=0&navpanes=0"></iframe>';
  }
}
async function openDetails(id) {
  const entry = await library.markOpened(id);
  if (!entry) return;
  selectedId = id;
  const index = allEntries.findIndex(item => item.id === id);
  if (index >= 0) allEntries[index] = entry;
  render();
  renderDetails(entry);
}
async function downloadEntry(id) {
  try {
    const { blob, entry } = await library.getBlob(id);
    downloadBlob(blob, entry.name);
    await library.markOpened(id);
    await reload();
    status("Downloaded " + entry.name + ".");
  } catch (error) {
    status(error.message || "Could not download this file.", true);
  }
}

async function addFiles(files) {
  if (!files?.length) return;
  let added = 0, failed = 0, saved = 0;
  status("Adding " + files.length + " file(s) to your local library...");
  for (const file of files) {
    try {
      const path = file.webkitRelativePath || file.name;
      if (path.split("/").some(part => part.startsWith(".") || ["node_modules", ".git", "dist", "build"].includes(part.toLowerCase()))) continue;
      const suggested = classifyFile({ name: file.name, path, size: file.size, lastModified: file.lastModified });
      const searchText = await extractSearchText(file);
      const ruled = applyFileRules(file, { category: suggested.area, purpose: suggested.purpose, folder: suggested.targetFolder, tags: [...suggested.tags, "imported"] }, automationRules);
      const entry = await library.saveFile(file, { ...ruled.metadata, sourcePath: path, searchText });
      saved += Math.max(0, file.size - entry.storedSize);
      added++;
    } catch {
      failed++;
    }
  }
  await reload();
  status("Added " + added + " file(s)." + (saved ? " Saved " + formatBytes(saved) + " with compression." : "") + (failed ? " " + failed + " could not be added." : ""), failed > 0);
}
function showOrganizer() {
  currentPlan = [];
  directoryHandle = null;
  $("planList").innerHTML = "";
  $("organizerStats").textContent = "Choose a folder to see the proposed changes.";
  $("organizerStatus").textContent = "Folder access stays on your device.";
  $("applyPlanButton").disabled = true;
  $("applyPlanButton").classList.remove("hidden");
  $("downloadPlanButton").classList.add("hidden");
  $("organizerDialog").showModal();
}
function renderPlan(plan) {
  const moves = plan.filter(item => item.action === "move").length;
  const reviews = plan.filter(item => item.needsReview).length;
  const unchanged = plan.length - moves;
  const bytes = plan.reduce((sum, item) => sum + item.size, 0);
  $("organizerStats").textContent = plan.length + " files  ·  " + moves + " moves  ·  " + unchanged + " already organized  ·  " + reviews + " need review  ·  " + formatBytes(bytes);
  $("planList").innerHTML = plan.slice(0, 150).map(item =>
    '<div class="plan-row"><div><span class="plan-path" title="' + escapeHtml(item.sourcePath) + '">' + escapeHtml(item.sourcePath) + '</span><span class="plan-folder">' + formatBytes(item.size) + " · " + escapeHtml(item.purpose) + '</span></div><span class="plan-arrow">→</span><div><span class="plan-path" title="' + escapeHtml(item.targetPath) + '">' + escapeHtml(item.targetPath) + '</span><span class="plan-folder">' + escapeHtml(item.reason) + '</span></div><span class="confidence ' + (item.needsReview ? "review" : "") + '">' + (item.needsReview ? "Review" : Math.round(item.confidence * 100) + "% match") + "</span></div>"
  ).join("") + (plan.length > 150 ? '<div class="plan-row">Showing first 150 of ' + plan.length + " files. All planned files are included.</div>" : "");
}
async function chooseFolder() {
  if (window.showDirectoryPicker) {
    try {
      directoryHandle = await window.showDirectoryPicker({ mode: "readwrite" });
      $("organizerStatus").textContent = "Scanning " + directoryHandle.name + "...";
      const files = await scanDirectoryHandle(directoryHandle);
      currentPlan = buildOrganizationPlan(files);
      renderPlan(currentPlan);
      $("applyPlanButton").disabled = !currentPlan.some(item => item.action === "move");
      $("downloadPlanButton").classList.add("hidden");
      $("organizerStatus").textContent = directoryHandle.name + " is ready. Review the proposed structure before applying.";
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
      if (error?.name !== "NotAllowedError" && error?.name !== "SecurityError") {
        $("organizerStatus").textContent = error.message || "Could not scan this folder.";
        return;
      }
    }
  }
  $("folderPicker").click();
}
async function applyPlan() {
  if (!directoryHandle || !currentPlan.length) return;
  if (!confirm("Apply " + currentPlan.filter(item => item.action === "move").length + " proposed moves? Originals are removed only after the new copies are verified.")) return;
  $("applyPlanButton").disabled = true;
  try {
    const result = await applyOrganizationPlan(directoryHandle, currentPlan, {
      onProgress: progress => { $("organizerStatus").textContent = "Organizing " + progress.completed + " of " + progress.total + ": " + progress.current; }
    });
    $("organizerStatus").textContent = result.moved + " moved, " + result.retained + " copied with original retained, " + result.failed + " failed, " + result.unchanged + " unchanged.";
    status("Folder organization finished. " + result.moved + " file(s) moved.");
    $("applyPlanButton").disabled = true;
  } catch (error) {
    $("organizerStatus").textContent = error.message || "Organization did not finish.";
    $("applyPlanButton").disabled = false;
  }
}
async function downloadPlan() {
  if (!currentPlan.length) return;
  try {
    $("downloadPlanButton").disabled = true;
    const blob = await exportOrganizedZip(currentPlan, JSZip);
    downloadBlob(blob, "filekit-organized-folder.zip");
    $("organizerStatus").textContent = "Organized ZIP created. Your original folder has not been changed.";
  } catch (error) {
    $("organizerStatus").textContent = error.message || "Could not create the organized ZIP.";
  } finally {
    $("downloadPlanButton").disabled = false;
  }
}
function showArchiveReview() {
  const days = Number($("archiveAge").value);
  archiveSelection = archiveCandidates(allEntries, { days });
  renderArchiveReview(true);
}
function renderArchiveReview(open = false) {
  $("archiveSummary").textContent = archiveSelection.length
    ? archiveSelection.length + " files · " + formatBytes(archiveSelection.reduce((sum, entry) => sum + entry.size, 0)) + " · Favorites are excluded."
    : "No files meet this age rule. New files and favorites are kept out of the archive.";
  $("archiveList").innerHTML = archiveSelection.slice(0, 40).map(entry =>
    '<div class="plan-row"><div><span class="plan-path">' + escapeHtml(entry.name) + '</span><span class="plan-folder">' + escapeHtml(entry.purpose) + '</span></div><span class="plan-arrow">·</span><div><span class="plan-path">' + escapeHtml(entry.category) + '</span><span class="plan-folder">Last opened ' + formatDate(entry.lastOpenedAt || entry.addedAt) + "</span></div><span class=\"confidence\"> " + formatBytes(entry.size) + "</span></div>"
  ).join("") + (archiveSelection.length > 40 ? '<div class="plan-row">Showing first 40 of ' + archiveSelection.length + " files.</div>" : "");
  $("archiveConfirmButton").disabled = archiveSelection.length === 0;
  if (open) if (!$("archiveDialog").open) $("archiveDialog").showModal();
}
async function confirmArchive() {
  $("archiveConfirmButton").disabled = true;
  let count = 0;
  for (const entry of archiveSelection) {
    await library.updateEntry(entry.id, { archived: true });
    count++;
  }
  $("archiveDialog").close();
  await reload();
  status("Archived " + count + " older file(s). You can restore any of them from Archives.");
}
function wireEvents() {
  $("addButton").addEventListener("click", () => $("filePicker").click());
  $("createRuleButton").addEventListener("click", async () => { const name = prompt("Rule name"); if (!name) return; const extension = prompt("Match file extension (for example pdf, xlsx)"); const nameContains = prompt("Optional filename text to match", "") || ""; const category = prompt("Set category (optional)", "") || ""; const purpose = prompt("Set purpose (optional)", "") || ""; const tags = (prompt("Add tags separated by commas (optional)", "") || "").split(",").map(value => value.trim()).filter(Boolean); try { const rule = normalizeFileRule({ id: crypto.randomUUID(), name, match: { extension, nameContains }, set: { category, purpose, tags } }); await library.saveRule(rule); await reload(); status("Rule saved. It will apply to future imports."); } catch (error) { status(error.message, true); } });
  $("integrityButton").addEventListener("click", async () => { try { status("Checking local library records..."); const report = await library.inspectIntegrity(); if (report.missingBlobs.length) { status("Storage warning: " + report.missingBlobs.length + " file record(s) have missing content. Export diagnostics and restore from backup if available.", true); return; } if (report.orphanBlobs.length) { if (confirm("Found " + report.orphanBlobs.length + " orphaned content record(s). Remove only these records?")) { await library.cleanupOrphanBlobs(); status("Removed orphaned content records. All file entries were preserved."); } else status("Found " + report.orphanBlobs.length + " orphaned content records. No changes made."); return; } status("Library integrity check passed for " + report.totalEntries + " file(s)."); } catch (error) { status(error.message, true); } });
  $("backupExportButton").addEventListener("click", async () => { try { status("Preparing local library backup..."); const blob = await library.exportBackup(); downloadBlob(blob, "filekit-library-backup.json"); status("Backup exported. Store it somewhere safe."); } catch (error) { status(error.message, true); } });
  $("backupImportButton").addEventListener("click", () => $("backupPicker").click());
  $("backupPicker").addEventListener("change", async event => { const file = event.target.files?.[0]; if (!file) return; if (!confirm("Restore this backup into the current library? Matching IDs will be replaced.")) { event.target.value = ""; return; } try { const result = await library.importBackup(file); await reload(); status("Restored " + result.imported + " files and " + result.collections + " collections."); } catch (error) { status(error.message, true); } event.target.value = ""; });
  $("createCollectionButton").addEventListener("click", async () => { const name = prompt("Collection name"); if (!name) return; try { await library.createCollection(name); await reload(); status("Collection created."); } catch (error) { status(error.message, true); } });
  $("storageReportButton").addEventListener("click", async () => { try { const report = await library.getStorageReport(); const byType = report.byType.slice(0, 8).map(item => item.type + ": " + formatBytes(item.bytes) + " (" + item.count + ")").join("\\n"); alert("Files: " + report.files + "\\nStored: " + formatBytes(report.storedBytes) + "\\nOriginal: " + formatBytes(report.originalBytes) + "\\nCompression saved: " + formatBytes(report.compressionSavings) + "\\nExact duplicate savings: " + formatBytes(report.duplicateBytes) + "\\n\\nLargest files:\\n" + report.largest.slice(0, 5).map(item => item.name + " — " + formatBytes(item.size)).join("\\n") + "\\n\\nBy type:\\n" + byType); } catch (error) { status(error.message, true); } });
  $("duplicateScanButton").addEventListener("click", async () => { try { status("Checking file fingerprints..."); const groups = await library.findDuplicates(); if (!groups.length) { status("No exact duplicates found. Files without a supported SHA-256 fingerprint are excluded."); return; } const bytes = groups.reduce((sum, group) => sum + group.reclaimableBytes, 0); const summary = groups.map(group => group.entries.map(entry => entry.name).join(" = ")).join("\n"); status("Found " + groups.length + " exact duplicate group(s). Up to " + formatBytes(bytes) + " could be reclaimed after review. No files were changed.\n" + summary); } catch (error) { status(error.message, true); } });
  $("addAnotherButton").addEventListener("click", () => $("filePicker").click());
  $("browseButton").addEventListener("click", () => $("filePicker").click());
  $("emptyAddButton").addEventListener("click", () => $("filePicker").click());
  $("filePicker").addEventListener("change", async event => { await addFiles([...event.target.files]); event.target.value = ""; });
  $("organizeButton").addEventListener("click", showOrganizer);
  $("emptyOrganizeButton").addEventListener("click", showOrganizer);
  $("chooseFolderButton").addEventListener("click", chooseFolder);
  $("applyPlanButton").addEventListener("click", applyPlan);
  $("downloadPlanButton").addEventListener("click", downloadPlan);
  $("archiveReviewButton").addEventListener("click", showArchiveReview);
  $("archiveAge").addEventListener("change", () => { archiveSelection = archiveCandidates(allEntries, { days: Number($("archiveAge").value) }); renderArchiveReview(); });
  $("archiveConfirmButton").addEventListener("click", confirmArchive);
  $("searchInput").addEventListener("input", () => { visibleCount = 100; render(); });
  $("sortSelect").addEventListener("change", render);
  $("gridView").addEventListener("click", () => { gridMode = "grid"; render(); });
  $("listView").addEventListener("click", () => { gridMode = "list"; render(); });
  $("clearSearch").addEventListener("click", () => { $("searchInput").value = ""; categoryFilter = ""; tagFilter = ""; visibleCount = 100; render(); });
  $("loadMoreButton").addEventListener("click", () => { visibleCount += 100; render(); });
  $("persistButton").addEventListener("click", async () => {
    const saved = await library.requestPersistentStorage();
    status(saved ? "The browser granted persistent storage for this site." : "Persistent storage was not granted. Export important files elsewhere as a backup.");
  });
  document.querySelectorAll("[data-view]").forEach(button => button.addEventListener("click", () => {
    view = button.dataset.view; categoryFilter = ""; tagFilter = ""; collectionFilter = ""; visibleCount = 100; selectedId = null; renderDetails(null); render();
  }));
  document.querySelectorAll("[data-category]").forEach(button => button.addEventListener("click", () => {
    categoryFilter = categoryFilter === button.dataset.category ? "" : button.dataset.category;
    view = "library"; tagFilter = ""; visibleCount = 100; render();
  }));
  const drop = $("dropZone");
  ["dragenter", "dragover"].forEach(name => drop.addEventListener(name, event => { event.preventDefault(); drop.classList.add("dragging"); }));
  ["dragleave", "drop"].forEach(name => drop.addEventListener(name, event => { event.preventDefault(); drop.classList.remove("dragging"); }));
  drop.addEventListener("drop", event => addFiles([...event.dataTransfer.files]));
  document.addEventListener("keydown", event => {
    if (event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
      event.preventDefault(); $("searchInput").focus();
    }
  });
  $("folderPicker").addEventListener("change", event => {
    const files = [...event.target.files];
    if (!files.length) return;
    directoryHandle = null;
    currentPlan = buildOrganizationPlan(files.map(file => ({ file, name: file.name, path: file.webkitRelativePath || file.name, size: file.size, type: file.type, lastModified: file.lastModified })));
    renderPlan(currentPlan);
    $("applyPlanButton").classList.add("hidden");
    $("applyPlanButton").disabled = true;
    $("downloadPlanButton").classList.remove("hidden");
    $("organizerStatus").textContent = "This browser cannot write directly to the selected folder. Download an organized ZIP instead; your originals remain untouched.";
    if (!$("organizerDialog").open) $("organizerDialog").showModal();
    event.target.value = "";
  });
}
async function boot() {
  wireEvents();
  try {
    await reload();
    await library.requestPersistentStorage().catch(() => false);
    status("Your library is ready. Files stay in this browser profile unless you download or export them.");
  } catch (error) {
    status(error.message || "The local library could not be opened.", true);
    $("emptyState").classList.add("visible");
  }
}
boot();
