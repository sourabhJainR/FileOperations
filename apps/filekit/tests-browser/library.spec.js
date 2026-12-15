import { test, expect } from "@playwright/test";

const sampleText = "Planning notes, decisions and next steps. ".repeat(180);

test("library imports files locally and exposes purpose, tags and adaptive compression", async ({ page }) => {
  await page.goto("/library.html");
  await expect(page.getByRole("heading", { name: "Everything, in its place." })).toBeVisible();
  await page.locator("#filePicker").setInputFiles({
    name: "meeting-notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(sampleText)
  });

  const card = page.locator(".file-card").filter({ has: page.getByRole("heading", { name: "meeting-notes.txt" }) });
  await expect(card).toBeVisible();
  await expect(card.locator(".file-purpose")).toContainText("Meeting notes");
  await expect(card.locator(".file-tags")).toContainText("meeting");
  await expect(card.locator(".compression-note")).toContainText("smaller");

  await card.locator("[data-favorite]").click();
  await page.locator('[data-view="favorites"]').click();
  await expect(page.locator(".file-card")).toHaveCount(1);
  await expect(page.locator(".favorite-button.on")).toBeVisible();
});

test("library labels can be edited and an item can be archived and restored", async ({ page }) => {
  await page.goto("/library.html");
  await page.locator("#filePicker").setInputFiles({
    name: "project-notes.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Project notes\n\n" + sampleText)
  });

  const card = page.locator(".file-card").filter({ has: page.getByRole("heading", { name: "project-notes.md" }) });
  await expect(card).toBeVisible();
  await card.click();

  await page.locator("#editPurpose").fill("Architecture decisions");
  await page.locator("#editTags").fill("architecture, approved");
  await page.locator("#saveLabels").click();
  await expect(page.locator(".details-purpose")).toContainText("Architecture decisions");

  await page.locator("#archiveDetail").click();
  await page.locator('[data-view="archives"]').click();
  const archivedCard = page.locator(".file-card").filter({ has: page.getByRole("heading", { name: "project-notes.md" }) });
  await expect(archivedCard).toBeVisible();
  await archivedCard.click();
  await expect(page.locator("#archiveDetail")).toHaveText("Restore to library");
  await page.locator("#archiveDetail").click();

  await page.locator('[data-view="library"]').click();
  await expect(page.locator(".file-card").filter({ has: page.getByRole("heading", { name: "project-notes.md" }) })).toBeVisible();
});


test("library supports content search, collections, duplicate review, Trash and backup export", async ({ page }) => {
  await page.goto("/library.html");
  const body = "searchable private marker for filekit regression ".repeat(40);
  await page.locator("#filePicker").setInputFiles(["alpha-notes.txt", "alpha-copy.txt"].map(name => ({ name, mimeType: "text/plain", buffer: Buffer.from(body) })));
  await page.locator("#searchInput").fill("private marker");
  await expect(page.locator(".file-card")).toHaveCount(2);
  await page.locator("#clearSearch").click();

  page.once("dialog", dialog => dialog.accept("Regression collection"));
  await page.locator("#createCollectionButton").click();
  await expect(page.locator("#collectionNav")).toContainText("Regression collection");

  const first = page.locator(".file-card").filter({ has: page.getByRole("heading", { name: "alpha-notes.txt" }) });
  await first.click();
  await page.locator("#editCollections").selectOption({ label: "Regression collection" });
  await page.locator("#saveLabels").click();
  await page.locator('[data-collection]').click();
  await expect(page.locator(".file-card")).toHaveCount(1);

  await page.locator("#duplicateScanButton").click();
  await expect(page.locator("#statusMessage")).toContainText("exact duplicate group");

  await page.locator('[data-view="library"]').click();
  await page.locator(".file-card").filter({ has: page.getByRole("heading", { name: "alpha-notes.txt" }) }).click();
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#removeDetail").click();
  await page.locator('[data-view="trash"]').click();
  const trashed = page.locator(".file-card").filter({ has: page.getByRole("heading", { name: "alpha-notes.txt" }) });
  await expect(trashed).toBeVisible();
  await trashed.click();
  await page.locator("#restoreDetail").click();
  await page.locator('[data-view="library"]').click();
  await expect(page.locator(".file-card").filter({ has: page.getByRole("heading", { name: "alpha-notes.txt" }) })).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#backupExportButton").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("filekit-library-backup.json");
  const stream = await download.createReadStream();
  const chunks = []; for await (const chunk of stream) chunks.push(chunk);
  const backup = Buffer.concat(chunks);
  const corrupted = JSON.parse(backup.toString("utf8"));
  const original = corrupted.blobs[0].base64;
  corrupted.blobs[0].base64 = (original[0] === "A" ? "B" : "A") + original.slice(1);
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#backupPicker").setInputFiles({ name: "corrupt-backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(corrupted)) });
  await expect(page.locator("#statusMessage")).toContainText(/SHA-256|decompressed/);
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#backupPicker").setInputFiles({ name: "filekit-library-backup.json", mimeType: "application/json", buffer: backup });
  await expect(page.locator("#statusMessage")).toContainText("Restored");
  await page.locator("#integrityButton").click();
  await expect(page.locator("#statusMessage")).toContainText("integrity check passed");
});


test("saved local automation rules classify future imports", async ({ page }) => {
  await page.goto("/library.html");
  const answers = ["Invoice text files", "txt", "invoice", "Work", "Invoice from rule", "finance, reviewed"];
  page.on("dialog", dialog => dialog.accept(answers.shift() ?? ""));
  await page.locator("#createRuleButton").click();
  await expect(page.locator("#ruleNav")).toContainText("Invoice text files");
  await page.locator("#filePicker").setInputFiles({ name: "invoice-report.txt", mimeType: "text/plain", buffer: Buffer.from("Supplier invoice for April") });
  const card = page.locator(".file-card").filter({ has: page.getByRole("heading", { name: "invoice-report.txt" }) });
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.locator(".details-purpose")).toContainText("Invoice from rule");
  await expect(page.locator("#detailsPanel .eyebrow")).toHaveText("WORK");
  await expect(page.locator("#editTags")).toHaveValue(/finance/);
});
