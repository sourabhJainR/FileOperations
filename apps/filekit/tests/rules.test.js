import test from "node:test";
import assert from "node:assert/strict";
import { applyFileRules, normalizeFileRule } from "../rules.js";

test("file rules apply deterministic metadata and merge tags", () => {
  const rules = [
    normalizeFileRule({ id: "pdf", name: "PDFs", match: { extension: ".pdf" }, set: { category: "Documents", tags: ["document"] } }),
    normalizeFileRule({ id: "invoice", name: "Invoices", match: { nameContains: "invoice" }, set: { purpose: "Invoice", folder: "Finance", tags: ["finance"] } })
  ];
  const result = applyFileRules({ name: "Acme-Invoice.pdf" }, { category: "General", tags: ["imported"] }, rules);
  assert.equal(result.metadata.category, "Documents");
  assert.equal(result.metadata.purpose, "Invoice");
  assert.equal(result.metadata.folder, "Finance");
  assert.deepEqual(result.metadata.tags, ["imported", "document", "finance"]);
  assert.deepEqual(result.applied, ["pdf", "invoice"]);
});

test("disabled rules are ignored and empty match rules are rejected", () => {
  const rule = normalizeFileRule({ id: "off", name: "Disabled", enabled: false, match: { extension: "pdf" }, set: { category: "Work" } });
  assert.equal(applyFileRules({ name: "a.pdf" }, { category: "General" }, [rule]).metadata.category, "General");
  assert.throws(() => normalizeFileRule({ name: "Empty", match: {}, set: {} }), error => error.code === "INVALID_RULE");
});
