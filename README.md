# FileOperations

FileOperations hosts FileKit, a browser-based file utility suite. Selected files are processed on the user's device; the application does not require a FileKit file-upload backend.

## Quick start

1. Open the hosted FileKit app over HTTPS.
2. Choose a tool or select a tool tile from Overview.
3. Add files by browsing or drag and drop.
4. Review the operation and its fidelity notes before processing.
5. Download the generated result and verify it before using it in a critical workflow.

Use **Install FileKit** in the app header when the browser offers installation. On supported desktop browsers, accept the install prompt. On iPhone/iPad, use Share → Add to Home Screen. If installation is unavailable, FileKit remains usable in the browser. Installation and offline support require a secure HTTPS deployment (localhost is suitable for development).

## Current capabilities

| Area | Available operations | Important limits |
|---|---|---|
| PDF | Merge, split/extract pages, rotate, raster-based compression, text extraction, page images, text comparison | No OCR; raster compression loses selectable text and vector content; visual comparison is not semantic comparison |
| Images | Resize, format conversion, images to PDF, side-by-side comparison and pixel difference | Browser codecs determine format support; animation and metadata preservation are not guaranteed |
| Spreadsheets | CSV/XLSX import, multi-sheet export/comparison, workbook consolidation, CSV duplicate-row removal and split-by-column | Formula recalculation, macros and formatting fidelity are not guaranteed |
| Documents | DOCX text extraction | Not a full DOCX-to-PDF or DOCX-to-ODT layout-preserving converter |
| Archives | ZIP creation and extraction foundations | Do not process untrusted archives until path traversal, entry-count and expanded-size limits are enforced in the UI flow |
| General | File information, drag/drop, local processing | Batch progress, cancellation and all resource limits are not yet integrated into every legacy operation |
| Encoding | Base64 to file and file to Base64, including MIME-aware Data URLs | 64 MiB per-operation limit; large payloads should use a dedicated streaming workflow |

See [FileKit implementation notes](apps/filekit/README.md) for build, privacy and fidelity details.

## File library and smart organization

Open the **File Library** from the FileKit header or visit `/library.html`. It provides a persistent, searchable local library with favorites, recent files, editable purpose labels, automatic tags, category views, file previews, and a reviewable archive for older items.

The library stores file metadata separately from file content in IndexedDB. It indexes supported text, PDF selectable text, DOCX and XLSX content locally, groups exact duplicates by SHA-256 for review, supports custom collections, a recoverable Trash and user-defined import rules, and provides JSON backup/restore plus storage integrity checks. It requests persistent browser storage where supported, but the browser and user profile control quota and eviction. Important files should still be backed up outside the browser. Selected files are never sent to a FileKit processing backend.

Storage compression is adaptive and conservative: eligible text-like formats (such as TXT, CSV, JSON, XML, Markdown and source files) are gzip-compressed only when the result saves at least 8%. PDFs, Office documents, images, archives and other formats that are already compressed or fidelity-sensitive are stored unchanged.

**Smart Organizer** scans a selected folder and previews a proposed category/year structure before any change. It uses file names, types and existing folder context to label files, routes uncertain items to a Review folder, skips common generated/system folders, and avoids overwriting collisions. On browsers with directory write support, it copies and size-verifies each file before removing the original. Other browsers can download the proposed structure as a ZIP without changing the source folder.

The browser-local library and the physical-folder organizer are separate: adding files creates a managed copy in the library; organizing a folder changes the selected folder only after the preview is approved. Archiving is a logical state inside the browser library, not a separate cold-storage tier; it retains the file for restore and does not itself reduce storage use.

## Install and offline use

FileKit is a Progressive Web App shell. On supported browsers, install it from the in-app **Install FileKit** action or the browser's install menu. The app must be served from HTTPS (or localhost). The service worker caches the app shell after a successful first visit; this is not an air-gapped first-run installer. Browser storage can be cleared or evicted by the browser, so do not treat cached files as permanent.

## Releases

There is no production release published yet. The merged foundation PR is not a release declaration. Use the [GitHub Releases page](https://github.com/sourabhJainR/FileOperations/releases) for tagged, validated versions.

### Release readiness checklist

- [ ] Version and release notes updated
- [ ] CI tests and production build pass on the exact release commit
- [ ] Browser smoke tests pass on Chromium, Firefox and WebKit
- [ ] Representative PDF, image, XLSX, DOCX and ZIP fixtures pass
- [ ] ZIP traversal and decompression-bomb protections verified
- [ ] Batch progress, cancellation and resource limits verified
- [ ] Install prompt and offline reload tested on HTTPS
- [ ] Privacy, accessibility and dependency review completed
- [ ] Known fidelity limitations documented

## Comparison with common file tools

This is a capability-positioning review, not a claim that FileKit has been benchmarked against the hosted services or desktop applications. Feature sets and plan limits change; re-check vendors before making procurement decisions.

| Tool | Typical strength | FileKit position | Gap to close |
|---|---|---|---|
| Adobe Acrobat | PDF editing, OCR, forms, signatures and enterprise workflows | Local PDF merge/split/rotate/text and visual comparison foundations | OCR, editing, forms, signatures, redaction, accessibility and document QA |
| Smallpdf / iLovePDF | Fast guided PDF conversion and common PDF workflows | Local-first PDF basics and comparison | More conversion formats, OCR, compression quality controls, batch UX and polished previews |
| PDF24 | Broad PDF utilities, including desktop/offline options | Browser-local utility direction | Comparable breadth, robust offline packaging and PDF metadata/security tools |
| CloudConvert | Large format-conversion catalogue and configurable jobs | A smaller set of local browser conversions | Format coverage, conversion profiles, queues and fidelity test corpus |
| 7-Zip | Reliable archive handling and broad archive formats | ZIP create/extract foundation | More archive formats, streaming, safe extraction and large-archive tests |
| LibreOffice | Rich office document and spreadsheet editing/conversion | Spreadsheet data export/comparison and DOCX text extraction | Layout-preserving Office conversion, formulas, charts, styles and round-trip tests |
| ImageMagick | Advanced image conversion and manipulation | Common browser image resize/convert/compare | Advanced formats, color profiles, metadata, animation and batch pipelines |

### Product priorities

1. **Trust and safety:** enforce ZIP path validation and decompressed-size/entry limits before extraction; add MIME/signature checks, safe filenames, cancellation and bounded memory use.
2. **Core parity:** multi-sheet XLSX export and comparison in the UI; PDF visual compare UI; batch queue with progress, retry and cancel.
3. **High-value additions:** OCR for scanned PDFs, PDF page reorder/delete, watermark, metadata inspection/removal, image crop/rotate, CSV/XLSX merge, and DOCX-to-PDF through an optional local conversion engine.
4. **Quality:** browser regression tests, golden fixtures, conversion-fidelity reports, accessibility checks and dependency vulnerability scanning.
5. **Differentiation:** privacy-first local processing, no account requirement, transparent fidelity warnings, repeatable batch jobs and offline-capable deployment.

## Development

Requires Node.js 20 or newer.

```sh
cd apps/filekit
npm install
npm test
npm run build
npm run serve
```

Deploy the contents of `apps/filekit/dist/` to a static HTTPS host. For local development, Vite serves the app on localhost.

## Privacy

File content is processed in the browser. The static host serves application assets; selected files are not sent to a FileKit processing backend. This is not a security certification. Browser extensions, compromised devices, browser storage and downloaded outputs remain outside the application's privacy boundary.
