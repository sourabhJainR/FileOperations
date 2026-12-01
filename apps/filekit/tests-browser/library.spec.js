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
