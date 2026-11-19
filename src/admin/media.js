// Media library helpers for the admin UI (spec M12): browser-side compression and upload.
// The API checks everything again (WebP / JPEG header, ≤ 2MB, alt); these checks only give early, clear errors.
import { api } from "./api.js";

export const ORIGINAL_MAX_BYTES = 15 * 1024 * 1024;
export const UPLOAD_MAX_BYTES = 2 * 1024 * 1024;
export const MAX_SIDE = 2400;
const QUALITIES = [0.82, 0.72, 0.6];
export const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif";
const ACCEPTED = /\.(jpe?g|png|webp|heic|heif)$/i;

export const formatBytes = (bytes) => {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

export const formatDate = (ms) =>
  ms == null ? "" : new Date(ms).toLocaleString("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

/** Thumbnail URL: public URL while active, the admin preview while in the trash (public URL is 404 then). */
export const previewUrl = (item) => (item.trashedAt ? `/api/admin/media/${item.id}/file` : item.url);

async function decode(file) {
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      // fall through to <img> (e.g. HEIC on Safari)
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const toBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

// Some browsers (iPhone Safari) cannot encode WebP: toBlob then silently returns PNG. Checked once on a 1×1 canvas.
let webpSupport = null;
function canEncodeWebp() {
  if (!webpSupport) {
    const probe = document.createElement("canvas");
    probe.width = probe.height = 1;
    webpSupport = toBlob(probe, "image/webp", 0.8).then((blob) => blob?.type === "image/webp");
  }
  return webpSupport;
}

/**
 * Resizes (longest side ≤ 2400px) and converts to WebP (quality ≈ 0.82, lower only if still over 2MB).
 * Browsers that cannot encode WebP get JPEG instead, with the same size rules (transparent areas become white).
 * @returns {Promise<{ blob: Blob, width: number, height: number, filename: string }>}
 * @throws Error with a message for the user
 */
export async function compressImage(file) {
  if (!ACCEPTED.test(file.name) && !/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)) {
    throw new Error("只能上傳 JPG、PNG、WebP 或 HEIC 圖片。");
  }
  if (file.size > ORIGINAL_MAX_BYTES) throw new Error(`原始檔案 ${formatBytes(file.size)}，超過 15MB 上限，請換一張較小的圖片。`);

  let source;
  try {
    source = await decode(file);
  } catch {
    throw new Error("這個瀏覽器無法讀取這張圖片。若是 iPhone 的 HEIC 照片，請先轉成 JPG 再上傳。");
  }
  const srcWidth = source.width || source.naturalWidth;
  const srcHeight = source.height || source.naturalHeight;
  if (!srcWidth || !srcHeight) throw new Error("無法讀取圖片尺寸，請換一張圖片。");
  const scale = Math.min(1, MAX_SIDE / Math.max(srcWidth, srcHeight));
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const type = (await canEncodeWebp()) ? "image/webp" : "image/jpeg";
  if (type === "image/jpeg") {
    ctx.fillStyle = "#fff"; // JPEG has no transparency
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, width, height);
  source.close?.();

  let blob = null;
  for (const quality of QUALITIES) {
    blob = await toBlob(canvas, type, quality);
    if (!blob || blob.type !== type) throw new Error("這個瀏覽器無法壓縮圖片，請改用電腦版 Chrome 或 Edge 上傳。");
    if (blob.size <= UPLOAD_MAX_BYTES) break;
  }
  if (blob.size > UPLOAD_MAX_BYTES) throw new Error(`壓縮後仍有 ${formatBytes(blob.size)}，超過 2MB，請換一張細節較少或較小的圖片。`);

  const base = file.name.replace(/\.[^.]*$/, "").trim() || "image";
  return { blob, width, height, filename: `${base}.${type === "image/webp" ? "webp" : "jpg"}` };
}

/** POST /api/admin/media (multipart). Same result shape as api(). */
export async function uploadMedia(blob, { alt, filename }) {
  const form = new FormData();
  form.set("file", blob, filename);
  form.set("alt", alt);
  form.set("filename", filename);
  try {
    const response = await fetch("/api/admin/media", { method: "POST", credentials: "same-origin", headers: { Accept: "application/json" }, body: form });
    const data = await response.json().catch(() => null);
    return { ok: response.ok && data?.ok === true, status: response.status, data: data || { message: "上傳失敗，請稍後再試" } };
  } catch {
    return { ok: false, status: 0, data: { message: "連線發生問題，請稍後再試" } };
  }
}

export const listMedia = ({ q = "", page = 1, trashed = false } = {}) => {
  const params = new URLSearchParams({ page: String(page) });
  if (q.trim()) params.set("q", q.trim());
  if (trashed) params.set("trashed", "1");
  return api(`/media?${params}`);
};
