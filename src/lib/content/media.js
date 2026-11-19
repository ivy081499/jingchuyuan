// Media references (spec M12). Shared by the content schema, the API and the admin UI.
// Content stores images as site paths: legacy files "/images/..." or library items "/media/<key>".

/** R2 object key of a library item: lowercase letters, digits and "-", ending in ".webp" (or ".jpg" when the
 * uploading browser cannot encode WebP, e.g. iPhone Safari). */
export const MEDIA_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}\.(webp|jpg)$/;

/** Content-Type of a library item, from its key's extension. */
export const mediaContentType = (key) => (String(key).endsWith(".jpg") ? "image/jpeg" : "image/webp");

export const mediaUrl = (key) => `/media/${key}`;

/** Key of a "/media/<key>" reference, or null for anything else (e.g. legacy "/images/..." paths). */
export function mediaKeyFromUrl(value) {
  if (typeof value !== "string" || !value.startsWith("/media/")) return null;
  const key = value.slice("/media/".length);
  return MEDIA_KEY_PATTERN.test(key) ? key : null;
}

/** Legacy static image path under public/images. */
export const isLegacyImagePath = (value) => typeof value === "string" && /^\/images\/[^\s?#]+$/.test(value) && !value.includes("..");

export const isImageReference = (value) => isLegacyImagePath(value) || mediaKeyFromUrl(value) !== null;
