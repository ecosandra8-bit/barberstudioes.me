/**
 * Automatska obavještenja o novim rezervacijama (Resend email + WhatsApp Business Cloud API).
 *
 * Kako radi:
 *  - Pri online rezervaciji, u ISTOJ transakciji kao i termin, upisuje se po jedan red
 *    u `booking_notifications` za svaki kanal (unique: termin + kanal → nikad duplo).
 *  - Nakon odgovora mušteriji, server šalje obavještenja u pozadini (waitUntil).
 *    Ako slanje ne uspije, rezervacija je već sačuvana; red ostaje "failed" i
 *    zakazana funkcija (svakih 5 min) pokušava ponovo sa pauzama.
 *  - Prije slanja red se atomski "zaključava" (status=sending), tako da ga dvije
 *    instance servera ne mogu poslati istovremeno. Email koristi i Resend
 *    Idempotency-Key, pa ni ponovljeni pokušaj ne šalje duplikat.
 *
 * Svi ključevi se čitaju isključivo iz Netlify Environment Variables (server-side).
 */
import { and, desc, eq, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import { db, appointments, bookingNotifications } from "../db/index.ts";
import { getSettings } from "./settings.ts";

export const CHANNELS = ["email", "whatsapp"] as const;
export type Channel = (typeof CHANNELS)[number];

const MAX_ATTEMPTS = 6;
/** Pauza prije sljedećeg pokušaja (minuta), po broju dosadašnjih pokušaja. */
const BACKOFF_MIN = [1, 5, 15, 60, 180];
const LOCK_SEC = 120;
const HTTP_TIMEOUT_MS = 15_000;
/** Stara obavještenja (npr. nakon dužeg kvara) se više ne šalju automatski. */
const MAX_AGE_HOURS = 48;

const env = (k: string) => (process.env[k] ?? "").trim();
function siteOrigin() {
  const raw = env("VERCEL_PROJECT_PRODUCTION_URL") || env("VERCEL_URL") || env("URL");
  if (!raw) return "";
  return /^https?:\/\//i.test(raw) ? raw.replace(/\/$/, "") : `https://${raw.replace(/\/$/, "")}`;
}

/* ------------------------------ konfiguracija ------------------------------ */

function emailCfg() {
  const apiKey = env("RESEND_API_KEY");
  const to = env("BOOKING_NOTIFY_EMAIL")
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
  const from = env("RESEND_FROM_EMAIL") || "BARBER STUDIO ES <onboarding@resend.dev>";
  return { apiKey, to, from, configured: Boolean(apiKey && to.length) };
}

/**
 * Broj za WhatsApp u međunarodnom formatu bez "+" (npr. 38268323305).
 * Prihvata i lokalni crnogorski zapis: "068 323 305", "+382 068 323 305", "00382 68 323 305".
 */
export function normalizeWaNumber(raw: string): string {
  // Ako je uneseno više brojeva (zarez/tačka-zarez), koristi se prvi.
  let n = raw.split(/[,;]/)[0].replace(/\D/g, "");
  if (n.startsWith("00")) n = n.slice(2);
  if (n.startsWith("3820")) n = "382" + n.slice(4); // +382 068… → 38268…
  else if (/^0[1-9]/.test(n)) n = "382" + n.slice(1); // 068… → 38268…
  return n;
}

function waCfg() {
  const token = env("WHATSAPP_ACCESS_TOKEN");
  const phoneNumberId = env("WHATSAPP_PHONE_NUMBER_ID").replace(/\D/g, "");
  const to = normalizeWaNumber(env("WHATSAPP_NOTIFY_TO"));
  const template = env("WHATSAPP_TEMPLATE_NAME");
  const lang = env("WHATSAPP_TEMPLATE_LANG") || "sr";
  const version = /^v\d+\.\d+$/.test(env("WHATSAPP_API_VERSION")) ? env("WHATSAPP_API_VERSION") : "v23.0";
  return { token, phoneNumberId, to, template, lang, version, configured: Boolean(token && phoneNumberId && to.length >= 8) };
}

const maskEmail = (e: string) => e.replace(/^(.{2})[^@]*(@.*)$/, "$1•••$2");
const maskPhone = (p: string) => (p.length > 5 ? "+" + p.slice(0, 3) + "•••" + p.slice(-3) : p ? "•••" : "");

/** Stanje podešavanja za admin panel — bez ikakvih tajnih vrijednosti. */
export function notificationConfigStatus() {
  const e = emailCfg();
  const w = waCfg();
  return {
    email: {
      configured: e.configured,
      hasApiKey: Boolean(e.apiKey),
      to: e.to.map(maskEmail),
      from: e.from,
      testSender: /@resend\.dev>?$/i.test(e.from),
    },
    whatsapp: {
      configured: w.configured,
      hasToken: Boolean(w.token),
      hasPhoneNumberId: Boolean(w.phoneNumberId),
      to: maskPhone(w.to),
      mode: w.template ? "template" : "text",
      template: w.template || null,
      lang: w.lang,
    },
  };
}

/* ------------------------------ sadržaj poruke ------------------------------ */

const DAYS = ["nedjelja", "ponedjeljak", "utorak", "srijeda", "četvrtak", "petak", "subota"];
const MONTHS_GEN = ["januara", "februara", "marta", "aprila", "maja", "juna", "jula", "avgusta", "septembra", "oktobra", "novembra", "decembra"];
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function fmtDate(d: string) {
  const [y, m, dd] = d.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
  return `${DAYS[wd]}, ${dd}. ${MONTHS_GEN[m - 1]} ${y}.`;
}

function fmtMoney(cents: number, cur: string) {
  const v = cents / 100;
  const s = v.toLocaleString("de-DE", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
  return cur === "€" ? `${s} €` : `${s} ${cur}`;
}

const escHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export type BookingDetails = {
  appointmentId: number;
  shopName: string;
  code: string;
  name: string;
  phone: string;
  service: string;
  price: string;
  date: string;
  dateLabel: string;
  time: string;
  endTime: string;
  note: string;
  adminUrl: string | null;
};

async function loadDetails(appointmentId: number): Promise<{ d: BookingDetails; status: string } | null> {
  const [a] = await db.select().from(appointments).where(eq(appointments.id, appointmentId));
  if (!a) return null;
  const s = await getSettings();
  const site = siteOrigin();
  return {
    status: a.status,
    d: {
      appointmentId: a.id,
      shopName: s.shop.name || "BARBER STUDIO ES",
      code: a.code,
      name: a.customerName,
      phone: a.customerPhone,
      service: a.serviceName,
      price: fmtMoney(a.priceCents, s.shop.currency || "€"),
      date: a.date,
      dateLabel: fmtDate(a.date),
      time: hhmm(a.startMin),
      endTime: hhmm(a.endMin),
      note: a.note,
      adminUrl: site ? `${site}/admin/#appointments` : null,
    },
  };
}

function emailContent(d: BookingDetails, test = false, cancelled = false) {
  const subject = `${test ? "[TEST] " : ""}${cancelled ? "Otkazan termin" : "Nova rezervacija"}: ${d.name} — ${d.dateLabel.replace(/^\S+ /, "")} u ${d.time}`;
  const rows: [string, string][] = [
    ["Mušterija", d.name],
    ["Telefon", d.phone],
    ["Usluga", `${d.service} · ${d.price}`],
    ["Datum", d.dateLabel],
    ["Vrijeme", `${d.time} – ${d.endTime}`],
    ["Broj rezervacije", d.code],
  ];
  if (d.note) rows.push(["Napomena", d.note]);
  const tel = d.phone.replace(/[^\d+]/g, "");
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#0b0b0b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0b0b;padding:24px 12px;font-family:Helvetica,Arial,sans-serif">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#141414;border:1px solid #3a3020">
<tr><td style="padding:26px 28px 10px;text-align:center;border-bottom:1px solid #3a3020">
<div style="color:#c9a24a;font-size:12px;letter-spacing:4px;text-transform:uppercase">${escHtml(d.shopName)}</div>
<div style="color:#ffffff;font-size:22px;margin:10px 0 14px;font-family:Georgia,serif">${test ? "Test obavještenja" : cancelled ? "Mušterija je otkazala termin" : "Nova online rezervacija"}</div>
</td></tr>
<tr><td style="padding:18px 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${rows
  .map(
    ([k, v]) =>
      `<tr><td style="padding:9px 0;color:#9a8f7a;font-size:13px;width:40%;vertical-align:top;border-bottom:1px solid #222">${escHtml(k)}</td><td style="padding:9px 0;color:#f2f2f2;font-size:15px;border-bottom:1px solid #222">${escHtml(v)}</td></tr>`,
  )
  .join("\n")}
</table>
</td></tr>
<tr><td style="padding:6px 28px 28px;text-align:center">
<a href="tel:${escHtml(tel)}" style="display:inline-block;margin:6px;padding:11px 20px;border:1px solid #c9a24a;color:#c9a24a;text-decoration:none;font-size:13px;letter-spacing:1px">POZOVI MUŠTERIJU</a>
${d.adminUrl ? `<a href="${escHtml(d.adminUrl)}" style="display:inline-block;margin:6px;padding:11px 20px;background:#c9a24a;color:#0b0b0b;text-decoration:none;font-size:13px;letter-spacing:1px">OTVORI ADMIN PANEL</a>` : ""}
</td></tr>
</table>
<div style="color:#5c5446;font-size:11px;margin-top:14px">Automatsko obavještenje sa sajta ${escHtml(d.shopName)}</div>
</td></tr></table></body></html>`;
  const text =
    `${test ? "[TEST] " : ""}${cancelled ? "Mušterija je otkazala termin" : "Nova online rezervacija"} — ${d.shopName}\n\n` +
    rows.map(([k, v]) => `${k}: ${v}`).join("\n") +
    (d.adminUrl ? `\n\nAdmin panel: ${d.adminUrl}` : "");
  return { subject, html, text };
}

/** WhatsApp parametri šablona ne smiju imati nove redove, tabove ni >4 razmaka zaredom. */
const waParam = (s: string) => (s.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim() || "-").slice(0, 200);

/** Redoslijed varijabli {{1}}…{{7}} u WhatsApp šablonu. */
export function waTemplateParams(d: BookingDetails): string[] {
  return [d.name, d.phone, `${d.service} (${d.price})`, d.dateLabel, `${d.time} – ${d.endTime}`, d.code, d.note || "-"].map(waParam);
}

function waText(d: BookingDetails, test = false) {
  return (
    `${test ? "[TEST] " : ""}✂️ *Nova rezervacija — ${d.shopName}*\n\n` +
    `👤 *Ime:* ${d.name}\n` +
    `📞 *Telefon:* ${d.phone}\n` +
    `💈 *Usluga:* ${d.service} (${d.price})\n` +
    `📅 *Datum:* ${d.dateLabel}\n` +
    `🕐 *Vrijeme:* ${d.time} – ${d.endTime}\n` +
    `🔖 *Broj:* ${d.code}` +
    (d.note ? `\n📝 *Napomena:* ${d.note}` : "") +
    (d.adminUrl ? `\n\n${d.adminUrl}` : "")
  );
}

/* ------------------------------ slanje ------------------------------ */

type SendResult = { ok: true; providerId: string | null } | { ok: false; error: string; retry: boolean };

const short = (s: string) => s.replace(/\s+/g, " ").slice(0, 500);

async function sendEmail(d: BookingDetails, opts: { test?: boolean; cancelled?: boolean } = {}): Promise<SendResult> {
  const cfg = emailCfg();
  if (!cfg.configured) return { ok: false, error: "Email nije podešen (RESEND_API_KEY / BOOKING_NOTIFY_EMAIL).", retry: false };
  const { subject, html, text } = emailContent(d, opts.test, opts.cancelled);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${cfg.apiKey}`,
    "Content-Type": "application/json",
  };
  // Resend odbacuje ponovljeni zahtjev sa istim ključem (24h) → nema duplih emailova.
  if (!opts.test) headers["Idempotency-Key"] = `booking-${d.appointmentId}-${opts.cancelled ? "cancel" : "email"}`;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers,
      body: JSON.stringify({ from: cfg.from, to: cfg.to, subject, html, text }),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    const data: any = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, providerId: data?.id ?? null };
    const name = String(data?.name ?? "");
    // Isti ključ, drugačiji sadržaj = email je ranije već poslat za ovaj termin.
    if (res.status === 409 && name === "invalid_idempotent_request") return { ok: true, providerId: null };
    return {
      ok: false,
      error: short(`Resend ${res.status}: ${data?.message || name || res.statusText}`),
      retry: res.status === 429 || res.status >= 500 || res.status === 409 || res.status === 401 || res.status === 403,
    };
  } catch (e: any) {
    return { ok: false, error: short(`Resend: ${e?.name === "TimeoutError" ? "isteklo vrijeme" : e?.message || e}`), retry: true };
  }
}

async function sendWhatsApp(d: BookingDetails, opts: { test?: boolean } = {}): Promise<SendResult> {
  const cfg = waCfg();
  if (!cfg.configured)
    return { ok: false, error: "WhatsApp nije podešen (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_NOTIFY_TO).", retry: false };
  const payload: Record<string, unknown> = { messaging_product: "whatsapp", recipient_type: "individual", to: cfg.to };
  if (cfg.template) {
    payload.type = "template";
    payload.template = {
      name: cfg.template,
      language: { code: cfg.template === "hello_world" ? "en_US" : cfg.lang },
      // "hello_world" (Meta-in testni šablon) nema varijable.
      ...(cfg.template === "hello_world"
        ? {}
        : { components: [{ type: "body", parameters: waTemplateParams(d).map((text) => ({ type: "text", text })) }] }),
    };
  } else {
    payload.type = "text";
    payload.text = { preview_url: false, body: waText(d, opts.test) };
  }
  try {
    const res = await fetch(`https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    const data: any = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, providerId: data?.messages?.[0]?.id ?? null };
    const err = data?.error ?? {};
    const detail = err?.error_data?.details ? ` — ${err.error_data.details}` : "";
    return {
      ok: false,
      error: short(`WhatsApp ${res.status}${err.code ? ` (#${err.code})` : ""}: ${err.message || res.statusText}${detail}`),
      retry: res.status === 429 || res.status >= 500 || res.status === 401 || res.status === 403 || err.code === 131000,
    };
  } catch (e: any) {
    return { ok: false, error: short(`WhatsApp: ${e?.name === "TimeoutError" ? "isteklo vrijeme" : e?.message || e}`), retry: true };
  }
}

const SENDERS: Record<Channel, (d: BookingDetails, o?: { test?: boolean }) => Promise<SendResult>> = {
  email: sendEmail,
  whatsapp: sendWhatsApp,
};

/* ------------------------------ red (outbox) ------------------------------ */

const N = bookingNotifications;

/** Redovi koje je dozvoljeno (ponovo) poslati sada. */
const claimable = () =>
  and(
    lt(N.attempts, MAX_ATTEMPTS),
    or(
      and(inArray(N.status, ["pending", "failed"]), lte(N.nextAttemptAt, sql`now()`)),
      // Zaglavljen pokušaj (npr. instanca ugašena usred slanja).
      and(eq(N.status, "sending"), lt(N.lockedUntil, sql`now()`)),
    ),
  );

/** Upisuje obavještenja u istoj transakciji kao i novi termin. */
export async function enqueueBookingNotifications(tx: any, appointmentId: number) {
  await tx
    .insert(N)
    .values(CHANNELS.map((channel) => ({ appointmentId, channel })))
    .onConflictDoNothing();
}

/** Atomski preuzima red i šalje ga. Vraća true ako je obrađen. */
async function processOne(id: number): Promise<boolean> {
  const [job] = await db
    .update(N)
    .set({
      status: "sending",
      attempts: sql`${N.attempts} + 1`,
      lockedUntil: sql`now() + make_interval(secs => ${LOCK_SEC}::int)`,
      updatedAt: new Date(),
    })
    .where(and(eq(N.id, id), claimable()))
    .returning();
  if (!job) return false; // već poslato ili ga obrađuje druga instanca

  const finish = (v: Partial<typeof N.$inferInsert>) =>
    db.update(N).set({ ...v, lockedUntil: null, updatedAt: new Date() }).where(and(eq(N.id, id), eq(N.status, "sending")));

  let result: SendResult;
  try {
    const loaded = await loadDetails(job.appointmentId);
    if (!loaded) {
      await finish({ status: "skipped", lastError: "Termin više ne postoji." });
      return true;
    }
    if (loaded.status === "cancelled") {
      await finish({ status: "skipped", lastError: "Termin je otkazan prije slanja obavještenja." });
      return true;
    }
    result = await SENDERS[job.channel as Channel](loaded.d);
  } catch (e: any) {
    result = { ok: false, error: short(String(e?.message || e)), retry: true };
  }

  if (result.ok) {
    await finish({ status: "sent", sentAt: new Date(), providerId: result.providerId, lastError: "" });
  } else if (!result.retry && /nije podešen/.test(result.error)) {
    await finish({ status: "skipped", lastError: result.error });
  } else {
    const delay = BACKOFF_MIN[Math.min(job.attempts - 1, BACKOFF_MIN.length - 1)];
    const giveUp = !result.retry ? job.attempts >= 2 : job.attempts >= MAX_ATTEMPTS;
    await finish({
      status: "failed",
      lastError: result.error,
      // Bez ponovnih pokušaja za trajne greške (npr. pogrešan šablon) nakon 2. pokušaja.
      attempts: giveUp ? MAX_ATTEMPTS : job.attempts,
      nextAttemptAt: sql`now() + make_interval(mins => ${delay}::int)` as any,
    });
    console.error(`[obavještenja] ${job.channel} za termin #${job.appointmentId} nije poslat (pokušaj ${job.attempts}): ${result.error}`);
  }
  return true;
}

async function safeProcess(id: number) {
  try {
    return await processOne(id);
  } catch (e) {
    // Greška u bazi tokom slanja nikad ne smije srušiti zahtjev — zakazana funkcija pokušava ponovo.
    console.error("[obavještenja] greška pri obradi", id, e);
    return false;
  }
}

/** Šalje obavještenja za jedan termin (poziva se odmah nakon rezervacije). */
export async function processAppointmentNotifications(appointmentId: number) {
  const rows = await db.select({ id: N.id }).from(N).where(eq(N.appointmentId, appointmentId));
  await Promise.all(rows.map((r) => safeProcess(r.id)));
}

/** Šalje sva dospjela obavještenja (zakazana funkcija svakih 5 minuta). */
export async function processDueNotifications(limit = 25) {
  const rows = await db
    .select({ id: N.id })
    .from(N)
    .where(and(claimable(), gte(N.createdAt, sql`now() - make_interval(hours => ${MAX_AGE_HOURS}::int)`)))
    .orderBy(N.id)
    .limit(limit);
  let processed = 0;
  for (const r of rows) if (await safeProcess(r.id)) processed++;
  return { due: rows.length, processed };
}

/** Ručno ponovno slanje iz admin panela (samo kanali koji nisu uspješno poslati). */
export async function retryAppointmentNotifications(appointmentId: number) {
  const reset = await db
    .update(N)
    .set({ status: "pending", attempts: 0, nextAttemptAt: new Date(), lockedUntil: null, lastError: "", updatedAt: new Date() })
    .where(and(eq(N.appointmentId, appointmentId), inArray(N.status, ["failed", "skipped", "pending"])))
    .returning({ id: N.id });
  await Promise.all(reset.map((r) => safeProcess(r.id)));
  return reset.length;
}

export async function notificationsFor(appointmentIds: number[]) {
  if (!appointmentIds.length) return new Map<number, any[]>();
  const rows = await db
    .select({
      appointmentId: N.appointmentId,
      channel: N.channel,
      status: N.status,
      attempts: N.attempts,
      lastError: N.lastError,
      sentAt: N.sentAt,
    })
    .from(N)
    .where(inArray(N.appointmentId, appointmentIds));
  const map = new Map<number, any[]>();
  for (const r of rows) map.set(r.appointmentId, [...(map.get(r.appointmentId) ?? []), r]);
  return map;
}

export async function recentNotifications(limit = 30) {
  return db
    .select({
      id: N.id,
      appointmentId: N.appointmentId,
      channel: N.channel,
      status: N.status,
      attempts: N.attempts,
      lastError: N.lastError,
      sentAt: N.sentAt,
      createdAt: N.createdAt,
      customerName: appointments.customerName,
      date: appointments.date,
      startMin: appointments.startMin,
    })
    .from(N)
    .innerJoin(appointments, eq(N.appointmentId, appointments.id))
    .orderBy(desc(N.id))
    .limit(limit);
}

/** Testna poruka iz admin panela (ne ide kroz red, ne mijenja podatke). */
export async function sendTestNotification(channel: Channel) {
  const s = await getSettings();
  const site = siteOrigin();
  const d: BookingDetails = {
    appointmentId: 0,
    shopName: s.shop.name || "BARBER STUDIO ES",
    code: "ES-TEST00",
    name: "Test Mušterija",
    phone: "+382 67 000 000",
    service: "Muško šišanje",
    price: fmtMoney(1000, s.shop.currency || "€"),
    date: "",
    dateLabel: fmtDate(new Date().toISOString().slice(0, 10)),
    time: "10:00",
    endTime: "10:30",
    note: "Ovo je testna poruka.",
    adminUrl: site ? `${site}/admin/#appointments` : null,
  };
  return SENDERS[channel](d, { test: true });
}

/** Email vlasniku kada mušterija sama otkaže termin (bez reda; greška ne utiče na otkazivanje). */
export async function sendCancellationEmail(appointmentId: number) {
  if (!emailCfg().configured) return;
  const loaded = await loadDetails(appointmentId);
  if (!loaded) return;
  const r = await sendEmail(loaded.d, { cancelled: true });
  if (!r.ok) console.error(`[obavještenja] email o otkazivanju termina #${appointmentId} nije poslat: ${r.error}`);
}
