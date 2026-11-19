// Password hashing with PBKDF2-SHA256 via Web Crypto (works in Workers and Node >= 20).
// Workers caps PBKDF2 at 100,000 iterations, which is also the spec minimum.
export const PBKDF2_ITERATIONS = 100_000;
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 200;
const HASH_PREFIX = "pbkdf2_sha256";

const encoder = new TextEncoder();

export const toBase64 = (bytes) => {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
};
export const fromBase64 = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}

/** @returns {Promise<{ hash: string, salt: string }>} hash = "pbkdf2_sha256$<iterations>$<base64>" */
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await derive(password, salt, PBKDF2_ITERATIONS);
  return { hash: `${HASH_PREFIX}$${PBKDF2_ITERATIONS}$${toBase64(bits)}`, salt: toBase64(salt) };
}

export function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function verifyPassword(password, storedHash, storedSalt) {
  const [prefix, iterationsText, expected] = String(storedHash).split("$");
  const iterations = Number(iterationsText);
  if (prefix !== HASH_PREFIX || !Number.isInteger(iterations) || !expected) return false;
  const bits = await derive(password, fromBase64(storedSalt), iterations);
  return timingSafeEqual(new Uint8Array(bits), fromBase64(expected));
}

/** Same cost as a real verification; used for unknown e-mails to keep timing flat. */
export async function dummyVerify(password) {
  await derive(password, crypto.getRandomValues(new Uint8Array(16)), PBKDF2_ITERATIONS);
  return false;
}

/** Returns a Chinese error message, or "" when the password is acceptable. */
export function checkPasswordPolicy(password) {
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH) return `密碼至少需要 ${PASSWORD_MIN_LENGTH} 個字元`;
  if (password.length > PASSWORD_MAX_LENGTH) return `密碼最多 ${PASSWORD_MAX_LENGTH} 個字元`;
  return "";
}

export function randomToken(bytes = 32) {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return toBase64(raw).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
