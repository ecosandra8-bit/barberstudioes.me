import type { Context as HonoContext } from "hono";
import { getCookie } from "hono/cookie";

/** Prijavljena mušterija (Netlify Identity). */
export type AccountUser = { id: string; email: string; name: string; phone: string };

const CACHE_MS = 60_000;
const cache = new Map<string, { user: AccountUser; exp: number }>();

function decodeExp(jwt: string): number {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8"));
    return typeof payload.exp === "number" ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

function toAccount(u: any): AccountUser | null {
  if (!u?.id || !u?.email) return null;
  const meta = u.user_metadata ?? u.userMetadata ?? {};
  const name = String(u.name ?? meta.full_name ?? meta.name ?? "").trim();
  const phone = String(meta.phone ?? "").trim().slice(0, 40);
  return { id: String(u.id), email: String(u.email).toLowerCase(), name, phone };
}

/**
 * Vraća prijavljenu mušteriju ili null. Token (nf_jwt kolačić ili Bearer zaglavlje)
 * se uvijek provjerava kod Netlify Identity servisa — nikad se ne vjeruje samom sadržaju tokena.
 */
export async function currentAccount(c: HonoContext): Promise<AccountUser | null> {
  const header = c.req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : getCookie(c, "nf_jwt") ?? "";
  if (!token) return null;

  const now = Date.now();
  const hit = cache.get(token);
  if (hit && hit.exp > now) return hit.user;

  let user: AccountUser | null = null;
  // Provjera tokena kod Identity servisa ovog sajta (po zahtjevu, bez dijeljenog stanja).
  {
    // Do not fetch our own protected Vercel preview to validate an application
    // token: deployment protection is unrelated to the customer's Identity login.
    const candidates = process.env.VERCEL
      ? [process.env.NETLIFY_SITE_URL]
      : [new URL(c.req.url).origin, process.env.URL];
    const origins = candidates.filter((o, i, a): o is string => !!o && a.indexOf(o) === i);
    for (const origin of origins) {
      try {
        const res = await fetch(`${origin}/.netlify/identity/user`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) user = toAccount(await res.json());
        if (res.status !== 404) break; // 401 = neispravan/istekao token
      } catch (e) {
        console.error("[nalog] provjera prijave nije uspjela", e);
      }
    }
  }
  if (!user) return null;

  const tokenExp = decodeExp(token) || now + CACHE_MS;
  cache.set(token, { user, exp: Math.min(now + CACHE_MS, tokenExp) });
  if (cache.size > 500) {
    for (const [k, v] of cache) if (v.exp <= now) cache.delete(k);
  }
  return user;
}

/** Zaštita od CSRF: izmjene preko naloga smiju doći samo sa ovog sajta. */
export function sameOrigin(c: HonoContext): boolean {
  const origin = c.req.header("origin");
  if (!origin) return c.req.header("sec-fetch-site") !== "cross-site";
  try {
    return new URL(origin).host === new URL(c.req.url).host || origin === process.env.URL;
  } catch {
    return false;
  }
}
