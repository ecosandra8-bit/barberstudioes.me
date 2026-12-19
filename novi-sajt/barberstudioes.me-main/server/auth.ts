import { createHash, createHmac, timingSafeEqual, randomBytes } from "node:crypto";

export const COOKIE = "es_admin";
export const SESSION_TTL_SEC = 60 * 60 * 8; // najduže 8 sati; kod se traži pri svakom ulasku u administraciju

function password(): string | undefined {
  const p = process.env.ADMIN_PASSWORD;
  return p && p.length > 0 ? p : undefined;
}

export function isConfigured() {
  return Boolean(password());
}

function key(): Buffer {
  // Ključ za potpis sesije izveden iz lozinke: promjena lozinke poništava sve sesije.
  return createHash("sha256").update("barber-studio-es:session:" + password()).digest();
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function checkPassword(input: string): boolean {
  const p = password();
  if (!p || typeof input !== "string") return false;
  const a = createHash("sha256").update(input).digest();
  const b = createHash("sha256").update(p).digest();
  return timingSafeEqual(a, b);
}

export function createSession(): string {
  const payload = b64(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SEC, n: b64(randomBytes(8)) }));
  const sig = b64(createHmac("sha256", key()).update(payload).digest());
  return `${payload}.${sig}`;
}

export function verifySession(token: string | undefined): boolean {
  if (!token || !password()) return false;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return false;
  const expected = createHmac("sha256", key()).update(payload).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
    return typeof exp === "number" && exp > Date.now() / 1000;
  } catch {
    return false;
  }
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function bookingCode(): string {
  const bytes = randomBytes(6);
  return "ES-" + Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}
