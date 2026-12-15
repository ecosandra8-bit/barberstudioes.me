import { Hono } from "hono";
import type { Context as HonoContext } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { getContext, type Config } from "@netlify/server";
import { ipAddress, waitUntil } from "@vercel/functions";
import { DatabaseConfigurationError, isDatabaseConfigured } from "../../db/index.ts";
import { and, asc, desc, eq, gte, lte, sql, ilike, or, count } from "drizzle-orm";
import {
  db,
  services,
  settings,
  customers,
  appointments,
  blockedPeriods,
  earnings,
  loginAttempts,
  customerAccounts,
} from "../../db/index.ts";
import { currentAccount, sameOrigin, type AccountUser } from "../../server/account.ts";
import { getSettings, type AllSettings, type DayHours } from "../../server/settings.ts";
import { computeDay, checkSlot, loadRange, INACTIVE_STATUSES } from "../../server/availability.ts";
import {
  COOKIE,
  SESSION_TTL_SEC,
  bookingCode,
  checkPassword,
  createSession,
  isConfigured,
  verifySession,
} from "../../server/auth.ts";
import {
  addDays,
  daysBetween,
  endOfMonth,
  fromMin,
  isValidDate,
  shopNow,
  startOfMonth,
  startOfWeek,
  TIME_RE,
  toMin,
} from "../../server/time.ts";
import {
  CHANNELS,
  enqueueBookingNotifications,
  notificationConfigStatus,
  notificationsFor,
  processAppointmentNotifications,
  recentNotifications,
  retryAppointmentNotifications,
  sendCancellationEmail,
  sendTestNotification,
  type Channel,
} from "../../server/notify.ts";
import { finishEndedSafely, hasEnded } from "../../server/autocomplete.ts";

export const config: Config = { path: "/api/*" };

class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = "error") {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const fail = (status: number, message: string, code?: string): never => {
  throw new HttpError(status, message, code);
};

const STATUSES = ["pending", "confirmed", "completed", "cancelled", "no_show"] as const;
const METHODS = ["cash", "card", "transfer", "other"] as const;

/* ------------------------------ helpers ------------------------------ */

async function body(c: HonoContext): Promise<Record<string, any>> {
  try {
    const b = await c.req.json();
    return b && typeof b === "object" ? b : {};
  } catch {
    return {};
  }
}

function str(v: unknown, max = 200): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function normalizePhone(v: unknown): string {
  const raw = str(v, 40).replace(/[\s\-().\/]/g, "");
  const p = raw.startsWith("00") ? "+" + raw.slice(2) : raw;
  if (!/^\+?\d{6,15}$/.test(p)) fail(400, "Unesite ispravan broj telefona.", "phone");
  return p;
}

function requireName(v: unknown): string {
  const n = str(v, 80).replace(/\s+/g, " ");
  if (n.length < 3 || !/\s/.test(n)) fail(400, "Unesite ime i prezime.", "name");
  return n;
}

function cents(v: unknown, field = "Iznos"): number {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) fail(400, `${field} nije ispravan.`, "amount");
  return Math.round(n * 100);
}

function intIn(v: unknown, min: number, max: number, field: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) fail(400, `${field} nije ispravno (${min}–${max}).`);
  return n;
}

function dateParam(v: unknown, field = "Datum"): string {
  if (!isValidDate(v)) fail(400, `${field} nije ispravan.`, "date");
  return v as string;
}

function timeParam(v: unknown): number {
  if (typeof v !== "string" || !TIME_RE.test(v)) fail(400, "Vrijeme nije ispravno.", "time");
  return toMin(v as string);
}

function isUniqueViolation(e: any): boolean {
  return e?.code === "23505" || e?.cause?.code === "23505";
}

function clientIp(c: HonoContext): string {
  if (process.env.VERCEL) return ipAddress(c.req.raw) || "unknown";
  try {
    return getContext().ip || "unknown";
  } catch {
    return "unknown";
  }
}

/** Posao nakon odgovora: Netlify drži instancu aktivnom dok se ne završi. */
function dispatchInBackground(p: Promise<unknown>) {
  const guarded = p.catch((e) => console.error("[obavještenja] pozadinsko slanje nije uspjelo", e));
  try {
    if (process.env.VERCEL) waitUntil(guarded);
    else getContext().waitUntil(guarded);
  } catch {
    // Van Netlify konteksta promise se i dalje izvršava; neuspjeh hvata zakazana funkcija.
  }
}

/** Zarada se ne računa za termine koji su otkazani ili na koje mušterija nije došla. */
const countableEarning = sql`not exists (select 1 from ${appointments} where ${appointments.id} = ${earnings.appointmentId} and ${appointments.status} in ('cancelled','no_show'))`;

const apptView = (a: typeof appointments.$inferSelect) => ({
  ...a,
  time: fromMin(a.startMin),
  endTime: fromMin(a.endMin),
});

/* --------------------------- appointment core --------------------------- */

type ApptInput = {
  serviceId: number;
  date: string;
  startMin: number;
  name: string;
  phone: string;
  note?: string;
  status?: string;
  source: "online" | "admin";
  priceCents?: number;
  durationMin?: number;
  /** Upiši email/WhatsApp obavještenje u istoj transakciji (samo nove online rezervacije). */
  notify?: boolean;
  /** Nalog mušterije (Netlify Identity) preko kojeg je termin zakazan. */
  accountId?: string;
  accountEmail?: string;
};

async function loadService(executor: any, id: number, requireActive: boolean) {
  const [svc] = await executor.select().from(services).where(eq(services.id, id));
  if (!svc || (requireActive && !svc.active)) fail(400, "Izabrana usluga ne postoji.", "service");
  return svc as typeof services.$inferSelect;
}

/**
 * Kreira ili mijenja termin unutar transakcije sa zaključavanjem po datumu,
 * tako da dvije osobe nikada ne mogu dobiti isti (ili preklapajući) termin.
 */
async function saveAppointment(input: ApptInput, opts: { admin: boolean; force?: boolean; id?: number }) {
  try {
    return await db.transaction(async (tx: any) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"appt:" + input.date}))`);
      const svc = await loadService(tx, input.serviceId, !opts.admin);
      const duration = input.durationMin ?? svc.durationMin;
      const s = await getSettings(tx);
      const data = await loadRange(tx, input.date, input.date, opts.id);
      const check = checkSlot(input.date, input.startMin, duration, s, data, { admin: opts.admin, force: opts.force });
      if (!check.ok) fail(409, check.message, check.code);

      const [cust] = await tx
        .insert(customers)
        .values({ name: input.name, phone: input.phone })
        .onConflictDoUpdate({ target: customers.phone, set: { name: input.name } })
        .returning();

      const values = {
        customerId: cust.id,
        customerName: input.name,
        customerPhone: input.phone,
        serviceId: svc.id,
        serviceName: svc.name,
        priceCents: input.priceCents ?? svc.priceCents,
        date: input.date,
        startMin: input.startMin,
        endMin: input.startMin + duration,
        note: input.note ?? "",
        updatedAt: new Date(),
      };

      if (opts.id) {
        let [row] = await tx.update(appointments).set(values).where(eq(appointments.id, opts.id)).returning();
        if (!row) fail(404, "Termin ne postoji.");
        if (row.status === "completed" && !hasEnded(row)) {
          // Završen termin pomjeren u budućnost: ponovo je zakazan, zarada se briše.
          [row] = await tx.update(appointments).set({ status: "confirmed" }).where(eq(appointments.id, row.id)).returning();
          await tx.delete(earnings).where(eq(earnings.appointmentId, row.id));
          return row;
        }
        // Ako je termin već naplaćen, uskladi datum zarade.
        await tx.update(earnings).set({ date: row.date }).where(eq(earnings.appointmentId, row.id));
        return row;
      }
      const [row] = await tx
        .insert(appointments)
        .values({
          ...values,
          code: bookingCode(),
          status: input.status ?? "confirmed",
          source: input.source,
          accountId: input.accountId ?? null,
          accountEmail: input.accountEmail ?? null,
        })
        .returning();
      if (input.notify) await enqueueBookingNotifications(tx, row.id);
      if (row.status === "completed") {
        await tx
          .insert(earnings)
          .values({ appointmentId: row.id, date: row.date, amountCents: row.priceCents, method: "cash", description: row.serviceName })
          .onConflictDoNothing();
      }
      return row;
    });
  } catch (e) {
    if (isUniqueViolation(e)) fail(409, "Ovaj termin je upravo zauzet. Izaberite drugo vrijeme.", "taken");
    throw e;
  }
}

/* -------------------------------- app -------------------------------- */

const app = new Hono().basePath("/api");

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message, code: err.code }, err.status as any);
  if (err instanceof DatabaseConfigurationError) {
    return c.json({ error: "Baza podataka još nije povezana. Obratite se administratoru.", code: "not_configured" }, 503);
  }
  console.error(err);
  return c.json({ error: "Došlo je do greške na serveru. Pokušajte ponovo." }, 500);
});

app.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
});

// Stop before concurrent queries are created if configuration is absent. The
// session/logout endpoints remain available so the admin page can explain setup.
app.use("*", async (c, next) => {
  const withoutDatabase = ["/api/admin/session", "/api/admin/login", "/api/admin/logout"];
  if (!isDatabaseConfigured() && !withoutDatabase.includes(c.req.path)) {
    throw new DatabaseConfigurationError("Database is not configured");
  }
  await next();
});

/* ------------------------------ public ------------------------------ */

app.get("/public/info", async (c) => {
  const [s, svc] = await Promise.all([
    getSettings(),
    db.select().from(services).where(eq(services.active, true)).orderBy(asc(services.sortOrder), asc(services.id)),
  ]);
  return c.json({
    shop: s.shop,
    hours: s.hours,
    booking: { maxDaysAhead: s.booking.maxDaysAhead },
    services: svc.map(({ id, name, description, priceCents, durationMin }) => ({ id, name, description, priceCents, durationMin })),
    today: shopNow().date,
  });
});

/** Status svakog dana u mjesecu (za kalendar). */
app.get("/public/calendar", async (c) => {
  const serviceId = intIn(c.req.query("serviceId"), 1, 1e9, "Usluga");
  const month = c.req.query("month") ?? "";
  if (!/^\d{4}-\d{2}$/.test(month)) fail(400, "Mjesec nije ispravan.");
  const from = month + "-01";
  const to = endOfMonth(from);
  const [svc, s, data] = await Promise.all([loadService(db, serviceId, true), getSettings(), loadRange(db, from, to)]);
  const days: Record<string, string> = {};
  for (let d = from; d <= to; d = addDays(d, 1)) days[d] = computeDay(d, svc.durationMin, s, data).status;
  return c.json({ days });
});

app.get("/public/availability", async (c) => {
  const serviceId = intIn(c.req.query("serviceId"), 1, 1e9, "Usluga");
  const date = dateParam(c.req.query("date"));
  const [svc, s, data] = await Promise.all([loadService(db, serviceId, true), getSettings(), loadRange(db, date, date)]);
  return c.json(computeDay(date, svc.durationMin, s, data));
});

app.post("/public/bookings", async (c) => {
  if (!sameOrigin(c)) fail(403, "Zahtjev odbijen.");
  const account = await requireAccount(c);
  const b = await body(c);
  if (str(b.website)) fail(400, "Zahtjev odbijen."); // honeypot
  const input: ApptInput = {
    serviceId: intIn(b.serviceId, 1, 1e9, "Usluga"),
    date: dateParam(b.date),
    startMin: timeParam(b.time),
    name: requireName(b.name),
    phone: normalizePhone(b.phone),
    note: str(b.note, 300),
    // Online rezervacija je odmah potvrđena — nije potrebna potvrda salona.
    status: "confirmed",
    source: "online",
    notify: true,
    accountId: account.id,
    accountEmail: account.email,
  };
  // Ograničenje: najviše 3 buduća aktivna termina po nalogu / broju telefona.
  const today = shopNow().date;
  const [{ n } = { n: 0 }] = await db
    .select({ n: count() })
    .from(appointments)
    .where(
      and(
        or(eq(appointments.customerPhone, input.phone), eq(appointments.accountId, account.id)),
        gte(appointments.date, today),
        sql`${appointments.status} not in ('cancelled','no_show','completed')`,
      ),
    );
  if (Number(n) >= 3) fail(429, "Već imate više zakazanih termina. Za dodatne termine nas pozovite.", "limit");

  const row = await saveAppointment(input, { admin: false });
  // Zapamti ime i telefon na nalogu za sljedeće zakazivanje.
  await saveProfile(account, { name: input.name, phone: input.phone, customerId: row.customerId });
  // Rezervacija je sačuvana. Obavještenja se šalju u pozadini — greška pri slanju
  // ne utiče na rezervaciju (zakazana funkcija pokušava ponovo).
  dispatchInBackground(processAppointmentNotifications(row.id));
  return c.json(
    {
      code: row.code,
      serviceName: row.serviceName,
      priceCents: row.priceCents,
      date: row.date,
      time: fromMin(row.startMin),
      endTime: fromMin(row.endMin),
      name: row.customerName,
      phone: row.customerPhone,
    },
    201,
  );
});

/* ------------------------- public: otkazivanje termina ------------------------- */

/** Mušterija može sama otkazati termin najkasnije ovoliko minuta prije početka. */
const CANCEL_MIN_NOTICE_MIN = 120;
const CANCEL_MAX_FAILS = 10; // neuspješnih pokušaja po IP adresi u 15 minuta

/** Poređenje brojeva bez obzira na zapis (068…, +382 68…, 00382…): posljednjih 8 cifara. */
const phoneKey = (p: string) => p.replace(/\D/g, "").replace(/^0+/, "").slice(-8);

async function findCustomerBooking(c: HonoContext) {
  const ip = "cancel:" + clientIp(c);
  const since = new Date(Date.now() - 15 * 60 * 1000);
  const [{ n } = { n: 0 }] = await db
    .select({ n: count() })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.ip, ip), eq(loginAttempts.success, false), gte(loginAttempts.createdAt, since)));
  if (Number(n) >= CANCEL_MAX_FAILS) fail(429, "Previše neuspješnih pokušaja. Pokušajte ponovo za 15 minuta ili nas pozovite.", "rate_limited");

  const b = await body(c);
  let k = str(b.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (k.length === 8 && k.startsWith("ES")) k = k.slice(2);
  const code = "ES-" + k;
  const phone = phoneKey(str(b.phone, 40));
  if (!/^ES-[A-Z0-9]{6}$/.test(code)) fail(400, "Unesite broj rezervacije (npr. ES-AB12CD).", "code");
  if (phone.length < 6) fail(400, "Unesite broj telefona sa kojim ste zakazali.", "phone");

  const [a] = await db.select().from(appointments).where(eq(appointments.code, code));
  if (!a || phoneKey(a.customerPhone) !== phone) {
    await db.insert(loginAttempts).values({ ip, success: false });
    fail(404, "Rezervacija nije pronađena. Provjerite broj rezervacije i broj telefona.", "not_found");
  }
  return a!;
}

function cancelState(a: typeof appointments.$inferSelect) {
  if (a.status === "cancelled") return { cancellable: false, reason: "Ovaj termin je već otkazan." };
  if (a.status === "completed" || a.status === "no_show") return { cancellable: false, reason: "Ovaj termin je završen." };
  const now = shopNow();
  const minutesLeft = daysBetween(now.date, a.date) * 1440 + a.startMin - now.minutes;
  if (minutesLeft < CANCEL_MIN_NOTICE_MIN)
    return {
      cancellable: false,
      reason: minutesLeft <= 0
        ? "Ovaj termin je već prošao."
        : "Termin se može otkazati online najkasnije 2 sata prije početka. Molimo vas da nas pozovete.",
    };
  return { cancellable: true, reason: "" };
}

const customerView = (a: typeof appointments.$inferSelect) => ({
  code: a.code,
  name: a.customerName,
  serviceName: a.serviceName,
  priceCents: a.priceCents,
  date: a.date,
  time: fromMin(a.startMin),
  endTime: fromMin(a.endMin),
  status: a.status,
  ...cancelState(a),
});

app.post("/public/bookings/lookup", async (c) => {
  await finishEndedSafely();
  const a = await findCustomerBooking(c);
  return c.json(customerView(a));
});

async function cancelByCustomer(found: typeof appointments.$inferSelect) {
  const row = await db.transaction(async (tx: any) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"appt:" + found.date}))`);
    const [cur] = await tx.select().from(appointments).where(eq(appointments.id, found.id)).for("update");
    if (!cur) fail(404, "Rezervacija nije pronađena.", "not_found");
    const st = cancelState(cur);
    if (!st.cancellable) fail(409, st.reason, "not_cancellable");
    const mark = "Otkazala mušterija online";
    const [updated] = await tx
      .update(appointments)
      .set({ status: "cancelled", note: cur.note ? `${cur.note} · ${mark}` : mark, updatedAt: new Date() })
      .where(eq(appointments.id, cur.id))
      .returning();
    await tx.delete(earnings).where(eq(earnings.appointmentId, cur.id));
    return updated as typeof appointments.$inferSelect;
  });
  // Obavijesti vlasnika emailom (u pozadini — otkazivanje je već sačuvano).
  dispatchInBackground(sendCancellationEmail(row.id));
  return row;
}

app.post("/public/bookings/cancel", async (c) => {
  const found = await findCustomerBooking(c);
  return c.json(customerView(await cancelByCustomer(found)));
});

/* ------------------------- nalog mušterije (Netlify Identity) ------------------------- */

async function requireAccount(c: HonoContext): Promise<AccountUser> {
  const a = await currentAccount(c);
  if (!a) fail(401, "Za zakazivanje termina prijavite se na svoj nalog.", "auth");
  return a!;
}

async function loadProfile(account: AccountUser) {
  const [p] = await db.select().from(customerAccounts).where(eq(customerAccounts.identityId, account.id));
  return p;
}

async function saveProfile(account: AccountUser, v: { name?: string; phone?: string; customerId?: number | null }) {
  const set: Record<string, unknown> = { email: account.email, updatedAt: new Date() };
  if (v.name !== undefined) set.name = v.name;
  if (v.phone !== undefined) set.phone = v.phone;
  if (v.customerId) set.customerId = v.customerId;
  const [p] = await db
    .insert(customerAccounts)
    .values({ identityId: account.id, email: account.email, name: v.name ?? account.name, phone: v.phone ?? account.phone, customerId: v.customerId ?? null })
    .onConflictDoUpdate({ target: customerAccounts.identityId, set })
    .returning();
  return p;
}

const profileView = (account: AccountUser, p?: typeof customerAccounts.$inferSelect) => ({
  email: account.email,
  name: p?.name || account.name,
  phone: p?.phone || account.phone,
});

app.get("/account/me", async (c) => {
  const account = await requireAccount(c);
  return c.json(profileView(account, await loadProfile(account)));
});

app.put("/account/profile", async (c) => {
  if (!sameOrigin(c)) fail(403, "Zahtjev odbijen.");
  const account = await requireAccount(c);
  const b = await body(c);
  const name = requireName(b.name);
  const phone = normalizePhone(b.phone);
  return c.json(profileView(account, await saveProfile(account, { name, phone })));
});

app.get("/account/bookings", async (c) => {
  const account = await requireAccount(c);
  await finishEndedSafely();
  const rows = await db
    .select()
    .from(appointments)
    .where(eq(appointments.accountId, account.id))
    .orderBy(desc(appointments.date), desc(appointments.startMin))
    .limit(100);
  const today = shopNow().date;
  const upcoming = rows
    .filter((a) => a.date >= today && (a.status === "pending" || a.status === "confirmed"))
    .reverse();
  const past = rows.filter((a) => !upcoming.includes(a)).slice(0, 30);
  return c.json({ upcoming: upcoming.map(customerView), past: past.map(customerView) });
});

app.post("/account/bookings/cancel", async (c) => {
  if (!sameOrigin(c)) fail(403, "Zahtjev odbijen.");
  const account = await requireAccount(c);
  const b = await body(c);
  const code = str(b.code, 20).toUpperCase();
  const [a] = await db
    .select()
    .from(appointments)
    .where(and(eq(appointments.code, code), eq(appointments.accountId, account.id)));
  if (!a) fail(404, "Termin nije pronađen na vašem nalogu.", "not_found");
  return c.json(customerView(await cancelByCustomer(a!)));
});

/* ------------------------------- auth ------------------------------- */

app.get("/admin/session", (c) =>
  c.json({ configured: isConfigured(), authenticated: verifySession(getCookie(c, COOKIE)) }),
);

app.post("/admin/login", async (c) => {
  if (!isConfigured()) fail(503, "Administratorska lozinka još nije podešena.", "not_configured");
  const ip = clientIp(c);
  const since = new Date(Date.now() - 15 * 60 * 1000);
  const [{ n } = { n: 0 }] = await db
    .select({ n: count() })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.ip, ip), eq(loginAttempts.success, false), gte(loginAttempts.createdAt, since)));
  if (Number(n) >= 8) fail(429, "Previše neuspješnih pokušaja. Pokušajte ponovo za 15 minuta.", "rate_limited");

  const b = await body(c);
  const ok = checkPassword(typeof b.password === "string" ? b.password : "");
  await db.insert(loginAttempts).values({ ip, success: ok });
  if (!ok) fail(401, "Pogrešan kod.", "invalid");

  setCookie(c, COOKIE, createSession(), {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Strict",
    path: "/api",
    // Bez maxAge: kolačić važi samo dok je administracija otvorena u pregledaču.
  });
  return c.json({ ok: true });
});

app.post("/admin/logout", (c) => {
  deleteCookie(c, COOKIE, { path: "/api" });
  return c.json({ ok: true });
});

app.use("/admin/*", async (c, next) => {
  if (!verifySession(getCookie(c, COOKIE))) fail(401, "Niste prijavljeni.", "unauthorized");
  // CSRF zaštita: izmjene samo kao JSON (uz SameSite=Strict kolačić).
  if (c.req.method !== "GET" && !(c.req.header("content-type") ?? "").includes("application/json")) {
    fail(415, "Neispravan zahtjev.");
  }
  // Termini kojima je prošao kraj automatski postaju završeni (uz evidenciju zarade).
  await finishEndedSafely();
  await next();
});

/* ------------------------------ admin: stats ------------------------------ */

async function earningsTotal(from: string, to: string) {
  const [r] = await db
    .select({ total: sql<string>`coalesce(sum(${earnings.amountCents}),0)`, n: count() })
    .from(earnings)
    .where(and(gte(earnings.date, from), lte(earnings.date, to), countableEarning));
  return { revenueCents: Number(r.total), customers: Number(r.n) };
}

async function bookedCount(from: string, to: string) {
  const [r] = await db
    .select({ n: count() })
    .from(appointments)
    .where(and(gte(appointments.date, from), lte(appointments.date, to), sql`${appointments.status} not in ('cancelled','no_show')`));
  return Number(r.n);
}

app.get("/admin/stats", async (c) => {
  const today = shopNow().date;
  const wFrom = startOfWeek(today);
  const wTo = addDays(wFrom, 6);
  const mFrom = startOfMonth(today);
  const mTo = endOfMonth(today);
  const qFrom = c.req.query("from");
  const qTo = c.req.query("to");
  const from = isValidDate(qFrom) ? qFrom : addDays(today, -29);
  const to = isValidDate(qTo) ? qTo : today;
  if (from > to || daysBetween(from, to) > 800) fail(400, "Period nije ispravan.");
  const yearFrom = startOfMonth(addDays(mFrom, -335));

  const [t, w, m, r, bt, bw, bm, daily, monthly, methods, pending] = await Promise.all([
    earningsTotal(today, today),
    earningsTotal(wFrom, wTo),
    earningsTotal(mFrom, mTo),
    earningsTotal(from, to),
    bookedCount(today, today),
    bookedCount(wFrom, wTo),
    bookedCount(mFrom, mTo),
    db
      .select({ date: earnings.date, total: sql<string>`sum(${earnings.amountCents})`, n: count() })
      .from(earnings)
      .where(and(gte(earnings.date, from), lte(earnings.date, to), countableEarning))
      .groupBy(earnings.date),
    db
      .select({ month: sql<string>`to_char(${earnings.date}, 'YYYY-MM')`, total: sql<string>`sum(${earnings.amountCents})`, n: count() })
      .from(earnings)
      .where(and(gte(earnings.date, yearFrom), lte(earnings.date, mTo), countableEarning))
      .groupBy(sql`to_char(${earnings.date}, 'YYYY-MM')`),
    db
      .select({ method: earnings.method, total: sql<string>`sum(${earnings.amountCents})`, n: count() })
      .from(earnings)
      .where(and(gte(earnings.date, from), lte(earnings.date, to), countableEarning))
      .groupBy(earnings.method),
    db
      .select({ n: count() })
      .from(appointments)
      .where(and(gte(appointments.date, today), eq(appointments.status, "pending"))),
  ]);

  const dailyMap = new Map(daily.map((d) => [d.date, d]));
  const dailySeries = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const x = dailyMap.get(d);
    dailySeries.push({ date: d, revenueCents: Number(x?.total ?? 0), customers: Number(x?.n ?? 0) });
  }
  const monthMap = new Map(monthly.map((x) => [x.month, x]));
  const monthlySeries = [];
  for (let d = yearFrom; d <= mTo; d = addDays(endOfMonth(d), 1)) {
    const k = d.slice(0, 7);
    const x = monthMap.get(k);
    monthlySeries.push({ month: k, revenueCents: Number(x?.total ?? 0), customers: Number(x?.n ?? 0) });
  }

  return c.json({
    today: { ...t, booked: bt, from: today, to: today },
    week: { ...w, booked: bw, from: wFrom, to: wTo },
    month: { ...m, booked: bm, from: mFrom, to: mTo },
    range: { ...r, from, to },
    daily: dailySeries,
    monthly: monthlySeries,
    methods: methods.map((x) => ({ method: x.method, revenueCents: Number(x.total), count: Number(x.n) })),
    pendingUpcoming: Number(pending[0].n),
    todayDate: today,
  });
});

/* --------------------------- admin: appointments --------------------------- */

app.get("/admin/appointments", async (c) => {
  const from = dateParam(c.req.query("from"), "Početni datum");
  const to = dateParam(c.req.query("to"), "Krajnji datum");
  if (daysBetween(from, to) > 400) fail(400, "Period je predug.");
  const rows = await db
    .select()
    .from(appointments)
    .where(and(gte(appointments.date, from), lte(appointments.date, to)))
    .orderBy(asc(appointments.date), asc(appointments.startMin));
  const notes = await notificationsFor(rows.filter((r) => r.source === "online").map((r) => r.id));
  return c.json({ appointments: rows.map((r) => ({ ...apptView(r), notifications: notes.get(r.id) ?? [] })) });
});

app.get("/admin/slots", async (c) => {
  const serviceId = intIn(c.req.query("serviceId"), 1, 1e9, "Usluga");
  const date = dateParam(c.req.query("date"));
  const exclude = Number(c.req.query("excludeId")) || undefined;
  const [svc, s, data] = await Promise.all([loadService(db, serviceId, false), getSettings(), loadRange(db, date, date, exclude)]);
  return c.json(computeDay(date, svc.durationMin, s, data, { admin: true }));
});

function parseAdminAppt(b: Record<string, any>): ApptInput {
  return {
    serviceId: intIn(b.serviceId, 1, 1e9, "Usluga"),
    date: dateParam(b.date),
    startMin: timeParam(b.time),
    name: (() => {
      const n = str(b.name, 80).replace(/\s+/g, " ");
      if (n.length < 2) fail(400, "Unesite ime mušterije.", "name");
      return n;
    })(),
    phone: normalizePhone(b.phone),
    note: str(b.note, 500),
    source: "admin",
    priceCents: b.price !== undefined && b.price !== "" && b.price !== null ? cents(b.price, "Cijena") : undefined,
    durationMin: b.durationMin ? intIn(b.durationMin, 5, 600, "Trajanje") : undefined,
    // "Na čekanju" se više ne koristi — termin je odmah potvrđen.
    status: STATUSES.includes(b.status) && b.status !== "pending" ? b.status : "confirmed",
  };
}

app.post("/admin/appointments", async (c) => {
  const b = await body(c);
  const row = await saveAppointment(parseAdminAppt(b), { admin: true, force: b.force === true });
  return c.json({ appointment: apptView(row) }, 201);
});

app.patch("/admin/appointments/:id", async (c) => {
  const id = intIn(c.req.param("id"), 1, 1e9, "ID");
  const b = await body(c);
  const input = parseAdminAppt(b);
  const row = await saveAppointment(input, { admin: true, force: b.force === true, id });
  return c.json({ appointment: apptView(row) });
});

app.post("/admin/appointments/:id/status", async (c) => {
  const id = intIn(c.req.param("id"), 1, 1e9, "ID");
  const b = await body(c);
  const status = b.status === "pending" ? "confirmed" : b.status;
  if (!STATUSES.includes(status)) fail(400, "Status nije ispravan.");
  try {
    const row = await db.transaction(async (tx: any) => {
      const [cur] = await tx.select().from(appointments).where(eq(appointments.id, id));
      if (!cur) fail(404, "Termin ne postoji.");
      if (INACTIVE_STATUSES.includes(cur.status) && !INACTIVE_STATUSES.includes(status)) {
        // Vraćanje otkazanog termina: provjeri da li je vrijeme i dalje slobodno.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"appt:" + cur.date}))`);
        const s = await getSettings(tx);
        const data = await loadRange(tx, cur.date, cur.date, cur.id);
        const check = checkSlot(cur.date, cur.startMin, cur.endMin - cur.startMin, s, data, { admin: true, force: true });
        if (!check.ok) fail(409, check.message, check.code);
      }
      const [row] = await tx
        .update(appointments)
        .set({ status, updatedAt: new Date() })
        .where(eq(appointments.id, id))
        .returning();
      if (status === "completed") {
        const amountCents = b.amount !== undefined && b.amount !== "" ? cents(b.amount) : row.priceCents;
        const method = METHODS.includes(b.method) ? b.method : "cash";
        await tx
          .insert(earnings)
          .values({ appointmentId: row.id, date: row.date, amountCents, method, description: row.serviceName })
          .onConflictDoUpdate({ target: earnings.appointmentId, set: { amountCents, method, date: row.date } });
      } else {
        await tx.delete(earnings).where(eq(earnings.appointmentId, row.id));
      }
      return row;
    });
    return c.json({ appointment: apptView(row) });
  } catch (e) {
    if (isUniqueViolation(e)) fail(409, "To vrijeme je u međuvremenu zauzeto drugim terminom.", "taken");
    throw e;
  }
});

app.delete("/admin/appointments/:id", async (c) => {
  const id = intIn(c.req.param("id"), 1, 1e9, "ID");
  await db.transaction(async (tx: any) => {
    await tx.delete(earnings).where(eq(earnings.appointmentId, id));
    await tx.delete(appointments).where(eq(appointments.id, id));
  });
  return c.json({ ok: true });
});

/* ------------------------------ admin: earnings ------------------------------ */

app.get("/admin/earnings", async (c) => {
  const today = shopNow().date;
  const from = isValidDate(c.req.query("from")) ? (c.req.query("from") as string) : startOfMonth(today);
  const to = isValidDate(c.req.query("to")) ? (c.req.query("to") as string) : today;
  const rows = await db
    .select({
      id: earnings.id,
      appointmentId: earnings.appointmentId,
      date: earnings.date,
      amountCents: earnings.amountCents,
      method: earnings.method,
      description: earnings.description,
      createdAt: earnings.createdAt,
      customerName: appointments.customerName,
      startMin: appointments.startMin,
    })
    .from(earnings)
    .leftJoin(appointments, eq(earnings.appointmentId, appointments.id))
    .where(and(gte(earnings.date, from), lte(earnings.date, to), countableEarning))
    .orderBy(desc(earnings.date), desc(earnings.id))
    .limit(2000);
  const total = rows.reduce((a, r) => a + r.amountCents, 0);
  return c.json({
    from,
    to,
    totalCents: total,
    earnings: rows.map((r) => ({ ...r, time: r.startMin != null ? fromMin(r.startMin) : null })),
  });
});

function parseEarning(b: Record<string, any>) {
  return {
    date: dateParam(b.date),
    amountCents: cents(b.amount),
    method: METHODS.includes(b.method) ? b.method : "cash",
    description: str(b.description, 200),
  };
}

app.post("/admin/earnings", async (c) => {
  const v = parseEarning(await body(c));
  if (v.amountCents <= 0) fail(400, "Iznos mora biti veći od nule.");
  const [row] = await db.insert(earnings).values(v).returning();
  return c.json({ earning: row }, 201);
});

app.patch("/admin/earnings/:id", async (c) => {
  const id = intIn(c.req.param("id"), 1, 1e9, "ID");
  const v = parseEarning(await body(c));
  const [row] = await db.update(earnings).set(v).where(eq(earnings.id, id)).returning();
  if (!row) fail(404, "Zapis ne postoji.");
  return c.json({ earning: row });
});

app.delete("/admin/earnings/:id", async (c) => {
  const id = intIn(c.req.param("id"), 1, 1e9, "ID");
  await db.transaction(async (tx: any) => {
    const [row] = await tx.delete(earnings).where(eq(earnings.id, id)).returning();
    // Ako je zarada vezana za termin koji još nije prošao, termin se vraća u status "potvrđen".
    // Termin koji je već prošao ostaje završen (inače bi se odmah ponovo automatski završio).
    if (row?.appointmentId) {
      const [a] = await tx.select().from(appointments).where(eq(appointments.id, row.appointmentId));
      if (a && a.status === "completed" && !hasEnded(a)) {
        await tx.update(appointments).set({ status: "confirmed", updatedAt: new Date() }).where(eq(appointments.id, a.id));
      }
    }
  });
  return c.json({ ok: true });
});

/* ------------------------------ admin: services ------------------------------ */

app.get("/admin/services", async (c) => {
  const rows = await db.select().from(services).orderBy(asc(services.sortOrder), asc(services.id));
  return c.json({ services: rows });
});

function parseService(b: Record<string, any>) {
  const name = str(b.name, 80);
  if (name.length < 2) fail(400, "Unesite naziv usluge.");
  return {
    name,
    description: str(b.description, 300),
    priceCents: cents(b.price, "Cijena"),
    durationMin: intIn(b.durationMin, 5, 600, "Trajanje (min)"),
    sortOrder: b.sortOrder !== undefined ? intIn(b.sortOrder, 0, 9999, "Redoslijed") : 0,
    active: b.active !== false,
  };
}

app.post("/admin/services", async (c) => {
  const v = parseService(await body(c));
  if (!v.sortOrder) {
    const [{ m } = { m: 0 }] = await db.select({ m: sql<number>`coalesce(max(${services.sortOrder}),0)` }).from(services);
    v.sortOrder = Number(m) + 1;
  }
  const [row] = await db.insert(services).values(v).returning();
  return c.json({ service: row }, 201);
});

app.patch("/admin/services/:id", async (c) => {
  const id = intIn(c.req.param("id"), 1, 1e9, "ID");
  const v = parseService(await body(c));
  const [row] = await db.update(services).set(v).where(eq(services.id, id)).returning();
  if (!row) fail(404, "Usluga ne postoji.");
  return c.json({ service: row });
});

app.delete("/admin/services/:id", async (c) => {
  const id = intIn(c.req.param("id"), 1, 1e9, "ID");
  // Postojeći termini zadržavaju naziv i cijenu usluge (kopija u terminu).
  await db.delete(services).where(eq(services.id, id));
  return c.json({ ok: true });
});

/* ------------------------------ admin: settings ------------------------------ */

app.get("/admin/settings", async (c) => c.json(await getSettings()));

function validateHours(v: any): AllSettings["hours"] {
  const out: Record<string, DayHours> = {};
  for (const d of ["0", "1", "2", "3", "4", "5", "6"]) {
    const x = v?.[d] ?? {};
    const day: DayHours = {
      closed: x.closed === true,
      open: TIME_RE.test(x.open) ? x.open : "09:00",
      close: TIME_RE.test(x.close) ? x.close : "17:00",
      breakStart: TIME_RE.test(x.breakStart) ? x.breakStart : "",
      breakEnd: TIME_RE.test(x.breakEnd) ? x.breakEnd : "",
    };
    if (!day.closed && toMin(day.open) >= toMin(day.close)) fail(400, "Početak radnog vremena mora biti prije kraja.");
    if ((day.breakStart && !day.breakEnd) || (!day.breakStart && day.breakEnd)) fail(400, "Unesite početak i kraj pauze.");
    if (day.breakStart && toMin(day.breakStart) >= toMin(day.breakEnd)) fail(400, "Pauza nije ispravna.");
    out[d] = day;
  }
  return out;
}

app.put("/admin/settings/:key", async (c) => {
  const key = c.req.param("key");
  const b = await body(c);
  let value: unknown;
  if (key === "hours") value = validateHours(b);
  else if (key === "shop") {
    value = {
      name: str(b.name, 80) || "BARBER STUDIO ES",
      tagline: str(b.tagline, 120),
      about: str(b.about, 1500),
      address: str(b.address, 120),
      city: str(b.city, 80),
      phone: str(b.phone, 40),
      email: str(b.email, 120),
      instagram: str(b.instagram, 80).replace(/^@/, ""),
      mapQuery: str(b.mapQuery, 200),
      currency: str(b.currency, 5) || "€",
    };
  } else if (key === "booking") {
    value = {
      slotStep: intIn(b.slotStep, 5, 120, "Razmak između termina"),
      maxDaysAhead: intIn(b.maxDaysAhead, 1, 365, "Broj dana unaprijed"),
      minNoticeMin: intIn(b.minNoticeMin, 0, 2880, "Minimalno vrijeme prije termina"),
    };
  } else fail(404, "Nepoznato podešavanje.");
  await db
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  return c.json(await getSettings());
});

/* ------------------------------ admin: blocks ------------------------------ */

app.get("/admin/blocks", async (c) => {
  const today = shopNow().date;
  const all = c.req.query("all") === "1";
  const rows = await db
    .select()
    .from(blockedPeriods)
    .where(all ? undefined : gte(blockedPeriods.endDate, today))
    .orderBy(asc(blockedPeriods.startDate), asc(blockedPeriods.startMin));
  return c.json({
    blocks: rows.map((r) => ({
      ...r,
      startTime: r.startMin != null ? fromMin(r.startMin) : null,
      endTime: r.endMin != null ? fromMin(r.endMin) : null,
    })),
  });
});

app.post("/admin/blocks", async (c) => {
  const b = await body(c);
  const startDate = dateParam(b.startDate, "Datum od");
  const endDate = b.endDate ? dateParam(b.endDate, "Datum do") : startDate;
  if (endDate < startDate) fail(400, "Datum 'do' mora biti poslije datuma 'od'.");
  let startMin: number | null = null;
  let endMin: number | null = null;
  if (b.startTime || b.endTime) {
    startMin = timeParam(b.startTime);
    endMin = timeParam(b.endTime);
    if (startMin >= endMin) fail(400, "Vrijeme početka mora biti prije kraja.");
  }
  const [row] = await db
    .insert(blockedPeriods)
    .values({ startDate, endDate, startMin, endMin, reason: str(b.reason, 120) })
    .returning();
  return c.json({ block: row }, 201);
});

app.delete("/admin/blocks/:id", async (c) => {
  const id = intIn(c.req.param("id"), 1, 1e9, "ID");
  await db.delete(blockedPeriods).where(eq(blockedPeriods.id, id));
  return c.json({ ok: true });
});

/* --------------------------- admin: live updates --------------------------- */

/** Lagan "puls" za admin panel: mijenja se čim se doda ili izmijeni bilo koji termin. */
app.get("/admin/pulse", async (c) => {
  const today = shopNow().date;
  const [[v], [latest], [p], [cx]] = await Promise.all([
    db
      .select({ n: count(), changed: sql<string>`coalesce(max(${appointments.updatedAt}), 'epoch')::text`, maxId: sql<number>`coalesce(max(${appointments.id}),0)` })
      .from(appointments),
    db
      .select({ id: appointments.id, customerName: appointments.customerName, serviceName: appointments.serviceName, date: appointments.date, startMin: appointments.startMin })
      .from(appointments)
      .where(eq(appointments.source, "online"))
      .orderBy(desc(appointments.id))
      .limit(1),
    db.select({ n: count() }).from(appointments).where(and(gte(appointments.date, today), eq(appointments.status, "pending"))),
    db
      .select({ id: appointments.id, customerName: appointments.customerName, serviceName: appointments.serviceName, date: appointments.date, startMin: appointments.startMin, at: sql<string>`${appointments.updatedAt}::text` })
      .from(appointments)
      .where(and(eq(appointments.status, "cancelled"), ilike(appointments.note, "%Otkazala mušterija online%")))
      .orderBy(desc(appointments.updatedAt))
      .limit(1),
  ]);
  return c.json({
    version: `${v.n}:${v.maxId}:${v.changed}`,
    latestOnline: latest ? { ...latest, time: fromMin(latest.startMin) } : null,
    pendingUpcoming: Number(p.n),
    latestCustomerCancel: cx ? { ...cx, key: `${cx.id}:${cx.at}`, time: fromMin(cx.startMin) } : null,
  });
});

/* --------------------------- admin: notifications --------------------------- */

app.get("/admin/notifications", async (c) => {
  const rows = await recentNotifications(40);
  return c.json({
    config: notificationConfigStatus(),
    recent: rows.map((r) => ({ ...r, time: fromMin(r.startMin) })),
  });
});

app.post("/admin/notifications/test", async (c) => {
  const b = await body(c);
  const channel = b.channel as Channel;
  if (!CHANNELS.includes(channel)) fail(400, "Nepoznat kanal.");
  const r = await sendTestNotification(channel);
  if (!r.ok) fail(502, r.error, "send_failed");
  return c.json({ ok: true });
});

app.post("/admin/appointments/:id/notify", async (c) => {
  const id = intIn(c.req.param("id"), 1, 1e9, "ID");
  const n = await retryAppointmentNotifications(id);
  const notes = await notificationsFor([id]);
  return c.json({ retried: n, notifications: notes.get(id) ?? [] });
});

/* ------------------------------ admin: customers ------------------------------ */

app.get("/admin/customers", async (c) => {
  const q = str(c.req.query("q"), 60);
  const rows = await db
    .select({
      id: customers.id,
      name: customers.name,
      phone: customers.phone,
      createdAt: customers.createdAt,
      bookings: sql<number>`count(${appointments.id})`,
      completed: sql<number>`count(${appointments.id}) filter (where ${appointments.status} = 'completed')`,
      cancelled: sql<number>`count(${appointments.id}) filter (where ${appointments.status} in ('cancelled','no_show'))`,
      spentCents: sql<number>`coalesce(sum(${appointments.priceCents}) filter (where ${appointments.status} = 'completed'),0)`,
      lastVisit: sql<string | null>`max(${appointments.date}) filter (where ${appointments.status} = 'completed')`,
      nextVisit: sql<string | null>`min(${appointments.date}) filter (where ${appointments.status} in ('pending','confirmed') and ${appointments.date} >= ${shopNow().date})`,
    })
    .from(customers)
    .leftJoin(appointments, eq(appointments.customerId, customers.id))
    .where(q ? or(ilike(customers.name, `%${q}%`), ilike(customers.phone, `%${q.replace(/\s/g, "")}%`)) : undefined)
    .groupBy(customers.id)
    .orderBy(sql`max(${appointments.date}) desc nulls last`, asc(customers.name))
    .limit(500);
  return c.json({
    customers: rows.map((r) => ({
      ...r,
      bookings: Number(r.bookings),
      completed: Number(r.completed),
      cancelled: Number(r.cancelled),
      spentCents: Number(r.spentCents),
    })),
  });
});

app.get("/admin/customers/:id", async (c) => {
  const id = intIn(c.req.param("id"), 1, 1e9, "ID");
  const [cust] = await db.select().from(customers).where(eq(customers.id, id));
  if (!cust) fail(404, "Mušterija ne postoji.");
  const rows = await db
    .select()
    .from(appointments)
    .where(eq(appointments.customerId, id))
    .orderBy(desc(appointments.date), desc(appointments.startMin));
  return c.json({ customer: cust, appointments: rows.map(apptView) });
});

app.patch("/admin/customers/:id", async (c) => {
  const id = intIn(c.req.param("id"), 1, 1e9, "ID");
  const b = await body(c);
  const name = str(b.name, 80);
  if (name.length < 2) fail(400, "Unesite ime.");
  const [row] = await db.update(customers).set({ name, note: str(b.note, 1000) }).where(eq(customers.id, id)).returning();
  return c.json({ customer: row });
});

app.all("*", (c) => c.json({ error: "Nije pronađeno." }, 404));

export default app;
