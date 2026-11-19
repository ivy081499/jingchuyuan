// Minimal WebP header check (spec M12: the API checks the real file header, not the extension).
// Pure function on bytes, shared by the upload API and the legacy import script.

const ascii = (bytes, start, length) => String.fromCharCode(...bytes.subarray(start, start + length));

/**
 * @param {Uint8Array} bytes
 * @returns {{ width: number, height: number } | null} null when the bytes are not a well-formed WebP image
 */
export function parseWebp(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 30) return null;
  if (ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") return null;
  const riffSize = bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24);
  if (riffSize < 22 || riffSize + 8 > bytes.length) return null;

  const chunk = ascii(bytes, 12, 4);
  let width = 0;
  let height = 0;
  if (chunk === "VP8X") {
    width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
  } else if (chunk === "VP8 ") {
    // Lossy: key frame start code 9d 01 2a, then 14-bit width / height.
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
    height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
  } else if (chunk === "VP8L") {
    // Lossless: signature 0x2f, then 14-bit (width - 1) and (height - 1).
    if (bytes[20] !== 0x2f) return null;
    width = 1 + (bytes[21] | ((bytes[22] & 0x3f) << 8));
    height = 1 + ((bytes[22] >> 6) | (bytes[23] << 2) | ((bytes[24] & 0x0f) << 10));
  } else {
    return null;
  }
  return width > 0 && height > 0 ? { width, height } : null;
}
