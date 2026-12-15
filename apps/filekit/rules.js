import { FileKitError } from "./core.js";

export function normalizeFileRule(input = {}) {
  const name = String(input.name || "").trim().slice(0, 80);
  const extension = String(input.match?.extension || "").trim().replace(/^\./, "").toLowerCase().slice(0, 16);
  const nameContains = String(input.match?.nameContains || "").trim().toLowerCase().slice(0, 80);
  if (!name || (!extension && !nameContains)) throw new FileKitError("INVALID_RULE", "A rule needs a name and at least one file match condition.");
  const set = input.set || {};
  return {
    id: String(input.id || ""),
    name,
    enabled: input.enabled !== false,
    match: { extension, nameContains },
    set: {
      category: String(set.category || "").trim().slice(0, 40),
      purpose: String(set.purpose || "").trim().slice(0, 100),
      folder: String(set.folder || "").trim().slice(0, 100),
      tags: [...new Set((Array.isArray(set.tags) ? set.tags : []).map(tag => String(tag).trim().toLowerCase().replace(/[^a-z0-9 _-]/g, "").slice(0, 32)).filter(Boolean))].slice(0, 20)
    },
    createdAt: Number(input.createdAt || Date.now()),
    updatedAt: Date.now()
  };
}

export function applyFileRules(file, initial = {}, rules = []) {
  const name = String(file?.name || "").toLowerCase();
  const extension = name.includes(".") ? name.split(".").pop() : "";
  const result = { ...initial, tags: [...(initial.tags || [])] };
  const applied = [];
  for (const raw of [...rules].sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0))) {
    const rule = normalizeFileRule(raw);
    if (!rule.enabled) continue;
    if (rule.match.extension && extension !== rule.match.extension) continue;
    if (rule.match.nameContains && !name.includes(rule.match.nameContains)) continue;
    for (const key of ["category", "purpose", "folder"]) if (rule.set[key]) result[key] = rule.set[key];
    result.tags = [...new Set([...result.tags, ...rule.set.tags])].slice(0, 30);
    applied.push(rule.id || rule.name);
  }
  return { metadata: result, applied };
}
