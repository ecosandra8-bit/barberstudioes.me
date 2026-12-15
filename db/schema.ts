import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  date,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** Usluge koje berbernica nudi. Cijena se čuva u centima. */
export const services = pgTable("services", {
  id: serial().primaryKey(),
  name: text().notNull(),
  description: text().notNull().default(""),
  priceCents: integer("price_cents").notNull(),
  durationMin: integer("duration_min").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean().notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Podešavanja (radno vrijeme, podaci o salonu, pravila zakazivanja). */
export const settings = pgTable("settings", {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const customers = pgTable(
  "customers",
  {
    id: serial().primaryKey(),
    name: text().notNull(),
    phone: text().notNull(),
    note: text().notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("customers_phone_uq").on(t.phone)],
);

/**
 * Nalozi mušterija. Prijava ide preko Netlify Identity (email + lozinka);
 * ovdje čuvamo ime i broj telefona za zakazivanje.
 */
export const customerAccounts = pgTable(
  "customer_accounts",
  {
    id: serial().primaryKey(),
    identityId: text("identity_id").notNull(),
    email: text().notNull(),
    name: text().notNull().default(""),
    phone: text().notNull().default(""),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("customer_accounts_identity_uq").on(t.identityId)],
);

/**
 * Termini. Vrijeme je u minutama od ponoći (lokalno vrijeme salona).
 * status: pending | confirmed | completed | cancelled | no_show
 */
export const appointments = pgTable(
  "appointments",
  {
    id: serial().primaryKey(),
    code: text().notNull(),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone").notNull(),
    serviceId: integer("service_id").references(() => services.id, { onDelete: "set null" }),
    serviceName: text("service_name").notNull(),
    priceCents: integer("price_cents").notNull(),
    date: date().notNull(),
    startMin: integer("start_min").notNull(),
    endMin: integer("end_min").notNull(),
    status: text().notNull().default("pending"),
    source: text().notNull().default("online"),
    /** Netlify Identity korisnik koji je zakazao termin preko svog naloga. */
    accountId: text("account_id"),
    accountEmail: text("account_email"),
    note: text().notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("appointments_date_idx").on(t.date),
    index("appointments_account_idx").on(t.accountId, t.date),
    uniqueIndex("appointments_code_uq").on(t.code),
    // Zaštita: dva aktivna termina ne mogu početi u isto vrijeme istog dana.
    uniqueIndex("appointments_active_slot_uq")
      .on(t.date, t.startMin)
      .where(sql`status not in ('cancelled', 'no_show')`),
  ],
);

/** Blokirani dani/termini (godišnji odmor, praznici, pauze). Bez vremena = cijeli dan. */
export const blockedPeriods = pgTable("blocked_periods", {
  id: serial().primaryKey(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  startMin: integer("start_min"),
  endMin: integer("end_min"),
  reason: text().notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Evidencija zarade. Završen termin automatski kreira zapis (appointment_id). */
export const earnings = pgTable(
  "earnings",
  {
    id: serial().primaryKey(),
    appointmentId: integer("appointment_id").references(() => appointments.id, { onDelete: "set null" }),
    date: date().notNull(),
    amountCents: integer("amount_cents").notNull(),
    method: text().notNull().default("cash"),
    description: text().notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("earnings_date_idx").on(t.date),
    uniqueIndex("earnings_appointment_uq").on(t.appointmentId),
  ],
);

/** Pokušaji prijave u admin panel (zaštita od pogađanja lozinke). */
export const loginAttempts = pgTable(
  "login_attempts",
  {
    id: serial().primaryKey(),
    ip: text().notNull(),
    success: boolean().notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("login_attempts_ip_idx").on(t.ip, t.createdAt)],
);

/**
 * Red za slanje obavještenja o novim rezervacijama (email, WhatsApp).
 * Jedan red po terminu i kanalu (unique) — sprečava duplo slanje.
 * status: pending | sending | sent | failed | skipped
 */
export const bookingNotifications = pgTable(
  "booking_notifications",
  {
    id: serial().primaryKey(),
    appointmentId: integer("appointment_id")
      .notNull()
      .references(() => appointments.id, { onDelete: "cascade" }),
    channel: text().notNull(),
    status: text().notNull().default("pending"),
    attempts: integer().notNull().default(0),
    lastError: text("last_error").notNull().default(""),
    providerId: text("provider_id"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("booking_notifications_appt_channel_uq").on(t.appointmentId, t.channel),
    index("booking_notifications_due_idx").on(t.status, t.nextAttemptAt),
  ],
);
