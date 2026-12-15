export const MAX_BASE64_FILE_BYTES = 64 * 1024 * 1024;

export async function encodeFileToBase64(file, options = {}) {
  if (!file || typeof file.arrayBuffer !== "function") throw new TypeError("A File or Blob is required.");
  const maxBytes = options.maxBytes ?? MAX_BASE64_FILE_BYTES;
  if (file.size > maxBytes) throw new RangeError("File exceeds the configured size limit.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  const encoded = btoa(binary);
  if (!options.dataUrl) return encoded;
  const mime = options.mimeType || file.type || "application/octet-stream";
  return `data:${mime};base64,${encoded}`;
}

export function decodeBase64ToBlob(value, options = {}) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError("Base64 input is required.");
  const maxBytes = options.maxBytes ?? MAX_BASE64_FILE_BYTES;
  let input = value.trim();
  let mimeType = options.mimeType || "";
  const dataUrl = input.match(/^data:([^;,]+)?;base64,/i);
  if (dataUrl) {
    if (!mimeType && dataUrl[1]) mimeType = dataUrl[1];
    input = input.slice(dataUrl[0].length);
  }
  input = input.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(input) || input.length % 4 === 1) {
    throw new TypeError("Invalid Base64 characters or padding.");
  }
  if (input.length > Math.ceil(maxBytes * 4 / 3) + 4) throw new RangeError("Decoded content may exceed the configured size limit.");
  const padded = input + "=".repeat((4 - input.length % 4) % 4);
  let binary;
  try { binary = atob(padded); } catch { throw new TypeError("Invalid Base64 input."); }
  if (binary.length > maxBytes) throw new RangeError("Decoded file exceeds the configured size limit.");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { blob: new Blob([bytes], { type: mimeType || "application/octet-stream" }), mimeType: mimeType || "application/octet-stream", byteLength: bytes.length };
}

export function safeDownloadName(value) {
  const name = String(value || "decoded-file.bin").trim();
  if (!name || /[\\/\0-\x1f]/.test(name) || name === "." || name === "..") {
    throw new TypeError("Use a safe filename without path separators or control characters.");
  }
  return name.slice(0, 180);
}
