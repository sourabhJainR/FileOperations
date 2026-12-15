import test from "node:test";
import assert from "node:assert/strict";
import { encodeFileToBase64, decodeBase64ToBlob, safeDownloadName } from "../base64.js";

test("Base64 file round-trip preserves arbitrary binary bytes", async () => {
  const source = new Uint8Array([0, 255, 1, 128, 13, 10, 42]);
  const encoded = await encodeFileToBase64(new Blob([source], { type: "application/octet-stream" }));
  const decoded = decodeBase64ToBlob(encoded);
  assert.deepEqual([...new Uint8Array(await decoded.blob.arrayBuffer())], [...source]);
});

test("encoding can include a MIME-aware Data URL", async () => {
  const encoded = await encodeFileToBase64(new Blob(["hello"], { type: "text/plain" }), { dataUrl: true });
  assert.equal(encoded, "data:text/plain;base64,aGVsbG8=");
  const decoded = decodeBase64ToBlob(encoded);
  assert.equal(decoded.mimeType, "text/plain");
  assert.equal(await decoded.blob.text(), "hello");
});

test("decoder accepts whitespace and unpadded Base64", () => {
  const decoded = decodeBase64ToBlob("aG Vs\nbG8");
  assert.equal(decoded.blob.size, 5);
});

test("decoder rejects malformed Base64 and oversized content", () => {
  assert.throws(() => decodeBase64ToBlob("%%%="), /Invalid Base64/);
  assert.throws(() => decodeBase64ToBlob("YWJj", { maxBytes: 2 }), /size limit/);
});

test("safe output names reject path traversal and control characters", () => {
  assert.equal(safeDownloadName("report.pdf"), "report.pdf");
  assert.throws(() => safeDownloadName("../report.pdf"), /safe filename/);
  assert.throws(() => safeDownloadName("bad\nname"), /safe filename/);
});
