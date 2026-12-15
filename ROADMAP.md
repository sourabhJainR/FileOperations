# FileKit Product Roadmap

This roadmap turns FileKit into a dependable, local-first file workspace. Features must preserve the product's core promise: file contents stay on the user's device, risky operations are previewed, and fidelity or storage limits are visible before execution.

## Product principles

- Local-first by default. No account or file-upload backend is required.
- Safe by default: bounded memory, validated paths and names, explicit destructive actions, and recovery paths.
- Honest fidelity: tell users when conversion is lossy, incomplete, or format-dependent.
- Modular tools: processing engines are reusable by the UI, batch runner, tests and future integrations.
- Accessible and responsive: keyboard support, clear progress, usable mobile layouts and screen-reader status.

## Phase 0 — Trust, correctness and release gates (P0)

- Apply file-count, byte, page, pixel and archive expansion budgets to every legacy and advanced operation.
- Standardize MIME sniffing, extension validation, safe output names and archive path validation.
- Add cooperative cancellation, cleanup of object URLs/workers/canvases, bounded concurrency and per-file failure isolation.
- Verify IndexedDB consistency, recover interrupted imports, detect missing/corrupt blobs, and provide metadata export plus backup/restore.
- Add security regression fixtures for ZIP traversal, nested archives, decompression bombs, malformed documents and oversized inputs.
- Run unit tests and production builds plus Chromium, Firefox and WebKit browser smoke tests on the exact release commit.

Acceptance: no operation can bypass configured resource limits; invalid or dangerous inputs fail closed; cancelled jobs leave no partial library records; users can export and restore library metadata and content.

## Phase 1 — Unified file library (P0)

- Provide grid, list and compact views with sorting, filters, multi-select and bulk actions.
- Add a details/preview panel with metadata, tags, purpose, related files, version history and activity.
- Add full-text indexing for supported local formats: PDF selectable text, DOCX, XLSX/CSV, TXT, Markdown and common source files.
- Support saved searches, custom collections, pinned items and keyboard navigation.
- Add trash with restore and explicit permanent deletion.

Acceptance: users can find a file by name, content, purpose or tag; filters and selections remain stable while navigating; destructive actions have confirmation and undo/restore.

## Phase 2 — Smart organization and storage intelligence (P0/P1)

- Add editable automatic tags, purpose and category suggestions with confidence and a Review queue.
- Add rules and smart collections (file type, age, size, tag, source folder and activity).
- Detect exact duplicates by content hash and likely duplicates by metadata/name; show storage savings before removal.
- Add version grouping and compare/restore for imported revisions.
- Add storage dashboard for file-type mix, largest/oldest items, duplicate bytes, compression savings and quota warnings.
- Improve organizer preview, collision handling, copy verification and recovery after interrupted moves.

Acceptance: suggestions never silently move or delete files; duplicate removal is explicit; version restore is verified; quota warnings explain what is consuming space.

## Phase 3 — Batch workbench (P0)

- Unify batch queues across PDF, image, spreadsheet, document, archive and encoding tools.
- Add aggregate and per-file progress, pause where safe, cancel, retry failed items, bounded concurrency and downloadable error reports.
- Add bulk rename, convert, compress, tag, move, archive and export.
- Persist job history without retaining file content beyond user-selected library storage.

Acceptance: one failed file does not stop unrelated files; retry only reprocesses failed items; cancellation cleans up temporary resources; progress is announced accessibly.

## Phase 4 — Processing breadth and fidelity (P1)

- PDF: reorder, extract, delete, rotate, watermark, metadata, OCR/searchable output, forms, annotations, compare, diagnostics and validated redaction/signature workflows.
- Images: crop, rotate/flip, batch resize, quality presets, format conversion, EXIF controls, contact sheets, OCR and animation-aware handling.
- Spreadsheets: multi-sheet UI, workbook consolidation, CSV delimiter/encoding detection, column mapping, data cleaning, duplicate-row removal, split/merge and comparison.
- Documents: DOCX preview, text-first conversions with clear warnings, optional local office conversion engine for layout-preserving export, metadata controls and comparison.
- Archives: safe selective extraction, nested archive support, integrity checks and additional formats only where security and memory budgets can be maintained.
- Encoding: Base64 to file and file to Base64, raw Base64 and Data URLs, MIME handling, safe filenames and round-trip tests.

Acceptance: each operation has representative fixtures, documented fidelity limits and bounded resource use. Redaction is not marked complete until content removal is verified, not merely covered visually.

## Phase 5 — Local intelligence (P1/P2)

- Optional local summaries, document Q&A, semantic search and related-file suggestions.
- Extract dates, entities and expiry information as editable suggestions, not authoritative metadata.
- Make model-based features opt-in, inspectable and removable; core library functions must work without a local or remote LLM.

Acceptance: no file content leaves the device unless the user explicitly selects an external provider workflow; users can inspect and correct extracted metadata.

## Phase 6 — Automation (P2)

- Watch folders where browser permissions support them, with explicit permission status and revocation.
- User-defined rules for import, tag, organize, rename, compress, archive and reminders.
- Reusable workflows with preview, dry run, audit history and rollback where possible.
- Optional scheduled cleanup that never permanently deletes without explicit policy and confirmation.

Acceptance: automations are visible, pausable and auditable; every destructive action follows a user-approved rule and has a recovery path.

## Phase 7 — Platform and extensibility (P2)

- Desktop packaging for reliable filesystem access and large-file workflows.
- Optional encrypted backup/sync with clear key ownership and conflict handling.
- Stable local API and plugin interface for additional processors and integrations.
- Import/export of library metadata and collections in documented formats.

Acceptance: desktop and sync remain optional; local-only use remains fully supported; plugins cannot bypass file safety budgets.

## Delivery order

1. Close safety gaps and apply budgets to every processing path.
2. Complete library search, multi-select, collections, trash and backup/restore.
3. Deliver duplicate/version intelligence and storage dashboard.
4. Unify batch jobs and retry/cancel behavior.
5. Close spreadsheet, PDF, image, document and archive UI parity gaps.
6. Add local intelligence as optional modules.
7. Add automation, desktop and optional encrypted sync.

## Current implementation status\n\nImplemented in [PR #16](https://github.com/sourabhJainR/FileOperations/pull/16): local text/PDF/DOCX/XLSX indexing, exact duplicate review, custom collections, Trash/restore/permanent deletion, JSON backup/restore with content integrity checks, integrity diagnostics, storage reporting, deterministic import rules, legacy file budgets and CSV deduplication/splitting. The remaining phases below are not complete until separate implementations and tests are merged.\n\n## GitHub implementation tracking

- [#10 Safety budgets and validation](https://github.com/sourabhJainR/FileOperations/issues/10)
- [#11 Library search, collections, trash and backup/restore](https://github.com/sourabhJainR/FileOperations/issues/11)
- [#12 Duplicate detection, versions and storage intelligence](https://github.com/sourabhJainR/FileOperations/issues/12)
- [#13 Batch workbench](https://github.com/sourabhJainR/FileOperations/issues/13)
- [#14 Processing parity](https://github.com/sourabhJainR/FileOperations/issues/14)
- [#15 Optional local intelligence and automation](https://github.com/sourabhJainR/FileOperations/issues/15)

## Definition of done for every feature

- Unit tests for normal, malformed, boundary and oversized inputs.
- Browser test for the complete user journey where UI is involved.
- Keyboard and screen-reader status coverage.
- Resource limits and cancellation behavior documented and tested.
- No unbounded memory growth or silent data loss.
- Privacy and fidelity notes updated.
- CI passes on the exact PR head; automated review summaries are informational and are not substitutes for test results or code inspection.
