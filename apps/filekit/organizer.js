import { FileKitError, safeOutputName } from "./core.js";

const IGNORED_DIRECTORIES = new Set([
  ".git", ".svn", ".hg", "node_modules", ".venv", "venv", "__pycache__",
  ".cache", ".next", ".nuxt", "dist", "build", "coverage", "target", "obj", "bin",
  "system volume information", "$recycle.bin"
]);
const CODE_EXTENSIONS = new Set(["js", "jsx", "ts", "tsx", "py", "cs", "java", "rs", "go", "rb", "php", "cpp", "c", "h", "html", "css", "sql", "sh", "ps1"]);
const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff", "heic", "svg"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "mkv", "avi", "webm", "m4v"]);
const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "aac", "flac", "m4a", "ogg"]);
const SHEET_EXTENSIONS = new Set(["xlsx", "xls", "ods", "numbers"]);
const DOC_EXTENSIONS = new Set(["pdf", "doc", "docx", "odt", "rtf", "txt", "md", "ppt", "pptx", "odp"]);

const RULES = [
  { pattern: /\b(invoice|receipt|bill|payment|expense|reimbursement)\b/i, area: "Documents", section: "Finance / Invoices", purpose: "Invoice or receipt", tags: ["finance", "invoice"], reason: "The name contains a billing or payment term." },
  { pattern: /\b(tax|itr|form.?16|gst|tds)\b/i, area: "Documents", section: "Finance / Tax", purpose: "Tax document", tags: ["finance", "tax"], reason: "The name contains a tax-related term." },
  { pattern: /\b(bank|statement|account.?summary)\b/i, area: "Documents", section: "Finance / Statements", purpose: "Financial statement", tags: ["finance", "statement"], reason: "The name contains a financial-statement term." },
  { pattern: /\b(contract|agreement|nda|lease|deed|legal)\b/i, area: "Documents", section: "Legal / Contracts", purpose: "Legal document", tags: ["legal", "contract"], reason: "The name contains a legal-document term." },
  { pattern: /\b(resume|résumé|curriculum.?vitae|\bcv\b)\b/i, area: "Personal", section: "Career", purpose: "Resume or career document", tags: ["career", "resume"], reason: "The name looks like a career document." },
  { pattern: /\b(payslip|salary|pay.?slip|compensation)\b/i, area: "Personal", section: "Finance", purpose: "Salary document", tags: ["personal", "finance"], reason: "The name contains a salary-related term." },
  { pattern: /\b(proposal|roadmap|specification|architecture|design|project.?plan)\b/i, area: "Work", section: "Projects", purpose: "Project document", tags: ["work", "project"], reason: "The name contains a project or planning term." },
  { pattern: /\b(report|analysis|quarterly|annual|review|summary)\b/i, area: "Work", section: "Reports", purpose: "Report or analysis", tags: ["work", "report"], reason: "The name contains a reporting term." },
  { pattern: /\b(meeting|minutes|agenda|workshop|notes)\b/i, area: "Work", section: "Meetings", purpose: "Meeting notes", tags: ["work", "meeting"], reason: "The name contains a meeting-related term." },
  { pattern: /\b(invoice|receipt|bill)\b/i, area: "Documents", section: "Finance / Invoices", purpose: "Invoice or receipt", tags: ["finance", "invoice"], reason: "The name contains a billing term." }
];

function extensionOf(name) {
  const match = String(name || "").match(/\.([^.]+)$/);
  return match ? match[1].toLowerCase() : "";
}
function normalized(value) {
  return String(value || "").normalize("NFKC").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}
function yearFor(file, name, now) {
  const inName = String(name).match(/\b(19|20)\d{2}\b/);
  if (inName) return inName[0];
  const modified = Number(file.lastModified || 0);
  return String(new Date(modified > 0 ? modified : now).getFullYear());
}
function cleanPath(path) {
  return String(path || "").replace(/\\/g, "/").split("/").filter(Boolean).map(part => safeOutputName(part, "file")).join("/");
}
export function shouldIgnorePath(path) {
  const segments = String(path || "").replace(/\\/g, "/").split("/").filter(Boolean);
  if (!segments.length) return true;
  if (segments.some(segment => IGNORED_DIRECTORIES.has(segment.toLowerCase()))) return true;
  const name = segments[segments.length - 1];
  return name.startsWith(".") || ["thumbs.db", "desktop.ini", ".ds_store"].includes(name.toLowerCase());
}

export function classifyFile(file, { now = Date.now() } = {}) {
  const name = normalized(file.name || "untitled");
  const path = normalized(file.path || file.webkitRelativePath || "");
  const context = (path + " " + name).toLowerCase();
  const ext = extensionOf(file.name);
  const rule = RULES.find(item => item.pattern.test(context));
  let area, section, purpose, tags, confidence, reason;

  if (rule) {
    ({ area, section, purpose, tags, reason } = rule);
    confidence = 0.96;
  } else {
    const folderRules = [
      { match: /\b(finance|financial|accounts|tax|banking)\b/i, area: "Documents", section: "Finance", purpose: "Financial document", tags: ["finance"], reason: "The existing folder is finance-related." },
      { match: /\b(legal|contracts|agreements)\b/i, area: "Documents", section: "Legal", purpose: "Legal reference", tags: ["legal"], reason: "The existing folder is legal-related." },
      { match: /\b(projects|engineering|product)\b/i, area: "Work", section: "Projects", purpose: "Project file", tags: ["work", "project"], reason: "The existing folder is project-related." },
      { match: /\b(photos|pictures|images|camera)\b/i, area: "Media", section: "Images", purpose: "Photo or image", tags: ["media", "image"], reason: "The existing folder is image-related." }
    ];
    const folderRule = folderRules.find(item => item.match.test(path));
    if (folderRule) {
      ({ area, section, purpose, tags, reason } = folderRule);
      confidence = 0.86;
    } else if (IMAGE_EXTENSIONS.has(ext)) {
      area = "Media"; section = "Images"; purpose = "Photo or image"; tags = ["media", "image"]; confidence = 0.82; reason = "The file extension identifies an image.";
    } else if (VIDEO_EXTENSIONS.has(ext)) {
      area = "Media"; section = "Video"; purpose = "Video"; tags = ["media", "video"]; confidence = 0.84; reason = "The file extension identifies a video.";
    } else if (AUDIO_EXTENSIONS.has(ext)) {
      area = "Media"; section = "Audio"; purpose = "Audio"; tags = ["media", "audio"]; confidence = 0.84; reason = "The file extension identifies audio.";
    } else if (SHEET_EXTENSIONS.has(ext)) {
      area = "Data"; section = "Spreadsheets"; purpose = "Spreadsheet"; tags = ["data", "spreadsheet"]; confidence = 0.82; reason = "The file extension identifies a spreadsheet.";
    } else if (["csv", "json", "xml", "parquet", "db", "sqlite"].includes(ext)) {
      area = "Data"; section = "Data files"; purpose = "Structured data"; tags = ["data", ext]; confidence = 0.80; reason = "The file extension identifies structured data.";
    } else if (CODE_EXTENSIONS.has(ext)) {
      area = "Development"; section = "Source"; purpose = "Source code"; tags = ["development", "code", ext]; confidence = 0.82; reason = "The file extension identifies source code.";
    } else if (["zip", "7z", "rar", "tar", "gz", "bz2"].includes(ext)) {
      area = "Archives"; section = "Packages"; purpose = "Archive"; tags = ["archive", "package"]; confidence = 0.88; reason = "The file extension identifies an archive.";
    } else if (DOC_EXTENSIONS.has(ext)) {
      area = "Documents"; section = "Reference"; purpose = "Document"; tags = ["documents", ext]; confidence = 0.74; reason = "The file extension identifies a document.";
    } else {
      area = "Review"; section = "Unsorted"; purpose = "Needs a label"; tags = ["review", "unclassified"]; confidence = 0.35; reason = "There is not enough name or folder context to classify this file safely.";
    }
  }

  const year = yearFor(file, name, now);
  const pathParts = cleanPath(file.path || file.webkitRelativePath || "").split("/");
  const inherited = pathParts.slice(0, -1).filter(Boolean).slice(-2).map(part => part.toLowerCase().replace(/[^a-z0-9]+/g, "-")).filter(Boolean);
  const allTags = [...new Set([...(tags || []), ext || "no-extension", ...inherited])].slice(0, 12);
  const targetFolder = [area, section, year].filter(Boolean).join("/");
  return { area, section, purpose, tags: allTags, confidence, reason, year, targetFolder, needsReview: confidence < 0.6 };
}

export function buildOrganizationPlan(files, { now = Date.now() } = {}) {
  const usedTargets = new Set();
  return files.map(file => {
    const sourcePath = cleanPath(file.path || file.webkitRelativePath || file.name);
    const fileName = safeOutputName(file.name || sourcePath.split("/").pop());
    const classification = classifyFile({ ...file, path: sourcePath }, { now });
    const targetFolder = classification.needsReview ? "Review/Unsorted" : classification.targetFolder;
    let targetName = fileName;
    let targetPath = targetFolder + "/" + targetName;
    let collision = 1;
    while (usedTargets.has(targetPath.toLowerCase())) {
      const dot = fileName.lastIndexOf(".");
      const base = dot > 0 ? fileName.slice(0, dot) : fileName;
      const ext = dot > 0 ? fileName.slice(dot) : "";
      targetName = base + " (" + (++collision) + ")" + ext;
      targetPath = targetFolder + "/" + targetName;
    }
    usedTargets.add(targetPath.toLowerCase());
    return {
      sourcePath,
      targetPath,
      targetFolder,
      targetName,
      fileName,
      size: Number(file.size || 0),
      file: file.file || (file instanceof Blob ? file : null),
      ...classification,
      action: sourcePath === targetPath ? "keep" : "move"
    };
  });
}

async function scanEntries(directoryHandle, prefix, output, state, options) {
  if (state.depth > options.maxDepth) return;
  for await (const [name, handle] of directoryHandle.entries()) {
    if (state.cancelled?.()) throw new FileKitError("CANCELLED", "Folder scan was cancelled.");
    const relative = prefix ? prefix + "/" + name : name;
    if (shouldIgnorePath(relative)) continue;
    if (handle.kind === "directory") {
      state.depth++;
      await scanEntries(handle, relative, output, state, options);
      state.depth--;
      continue;
    }
    if (handle.kind !== "file") continue;
    const file = await handle.getFile();
    output.push({ file, name: file.name || name, path: relative, size: file.size, type: file.type, lastModified: file.lastModified, sourceHandle: handle });
    if (output.length > options.maxFiles) throw new FileKitError("ORGANIZER_FILE_LIMIT", "This folder contains more than " + options.maxFiles + " files. Narrow the folder and try again.", { maxFiles: options.maxFiles });
  }
}

export async function scanDirectoryHandle(rootHandle, { maxFiles = 5000, maxDepth = 20, cancelled } = {}) {
  if (!rootHandle || rootHandle.kind !== "directory") throw new FileKitError("INVALID_DIRECTORY", "Choose a folder to organize.");
  const files = [];
  await scanEntries(rootHandle, "", files, { depth: 0, cancelled }, { maxFiles, maxDepth });
  return files;
}

async function directoryAt(rootHandle, parts) {
  let current = rootHandle;
  for (const part of parts) current = await current.getDirectoryHandle(part, { create: true });
  return current;
}
async function sourceParentAt(rootHandle, sourcePath) {
  const parts = sourcePath.split("/");
  const name = parts.pop();
  return { parent: await directoryAt(rootHandle, parts), name };
}
async function freeName(directoryHandle, wantedName) {
  const dot = wantedName.lastIndexOf(".");
  const base = dot > 0 ? wantedName.slice(0, dot) : wantedName;
  const ext = dot > 0 ? wantedName.slice(dot) : "";
  for (let index = 1; index < 10000; index++) {
    const candidate = index === 1 ? wantedName : base + " (" + index + ")" + ext;
    try {
      await directoryHandle.getFileHandle(candidate);
    } catch (error) {
      if (error?.name === "NotFoundError") return candidate;
      if (error?.name === "TypeMismatchError") continue;
      throw error;
    }
  }
  throw new FileKitError("ORGANIZER_NAME_LIMIT", "Could not find a free name for " + wantedName + ".");
}

export async function applyOrganizationPlan(rootHandle, plan, { onProgress = () => {}, cancelled } = {}) {
  if (!rootHandle || rootHandle.kind !== "directory") throw new FileKitError("INVALID_DIRECTORY", "The original folder is no longer available.");
  const tasks = plan.filter(item => item.action === "move");
  const results = [];
  for (let index = 0; index < tasks.length; index++) {
    const item = tasks[index];
    if (cancelled?.()) throw new FileKitError("CANCELLED", "Folder organization was cancelled. Completed moves are kept.");
    let destinationDirectory;
    let destinationName;
    try {
      const source = await sourceParentAt(rootHandle, item.sourcePath);
      const sourceFile = await source.parent.getFileHandle(source.name);
      const file = await sourceFile.getFile();
      destinationDirectory = await directoryAt(rootHandle, item.targetFolder.split("/"));
      destinationName = await freeName(destinationDirectory, item.targetName);
      const destinationFile = await destinationDirectory.getFileHandle(destinationName, { create: true });
      const writable = await destinationFile.createWritable();
      await writable.write(file);
      await writable.close();
      const copied = await destinationFile.getFile();
      if (copied.size !== file.size) throw new FileKitError("ORGANIZER_COPY_MISMATCH", "The copied file size did not match the original.", { name: item.fileName });
      if (cancelled?.()) throw new FileKitError("CANCELLED", "A copy was created, but the original was kept because the operation was cancelled.");
      try {
        await source.parent.removeEntry(source.name);
        results.push({ sourcePath: item.sourcePath, targetPath: item.targetFolder + "/" + destinationName, status: "moved" });
      } catch (error) {
        results.push({ sourcePath: item.sourcePath, targetPath: item.targetFolder + "/" + destinationName, status: "copied-source-retained", message: error?.message || "Original could not be removed." });
      }
    } catch (error) {
      if (destinationDirectory && destinationName) {
        try { await destinationDirectory.removeEntry(destinationName); } catch {}
      }
      results.push({ sourcePath: item.sourcePath, targetPath: item.targetPath, status: "failed", message: error?.message || "Move failed." });
    }
    onProgress({ completed: index + 1, total: tasks.length, percent: tasks.length ? Math.round((index + 1) * 100 / tasks.length) : 100, current: item.fileName });
  }
  return { results, moved: results.filter(x => x.status === "moved").length, retained: results.filter(x => x.status === "copied-source-retained").length, failed: results.filter(x => x.status === "failed").length, unchanged: plan.length - tasks.length };
}

export async function exportOrganizedZip(plan, JSZip, { onProgress = () => {} } = {}) {
  const zip = new JSZip();
  const tasks = plan.filter(item => item.action !== "keep");
  let completed = 0;
  for (const item of tasks) {
    if (!item.file) throw new FileKitError("ORGANIZER_FILE_MISSING", "A source file is missing from the folder selection.", { path: item.sourcePath });
    zip.file(item.targetPath, item.file, { createFolders: true });
    completed++;
    onProgress({ completed, total: tasks.length, percent: tasks.length ? Math.round(completed * 100 / tasks.length) : 100, current: item.fileName });
  }
  return zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 5 }, streamFiles: true });
}
