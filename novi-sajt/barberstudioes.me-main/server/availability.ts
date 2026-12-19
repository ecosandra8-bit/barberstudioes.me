import { and, gte, lte, notInArray, ne } from "drizzle-orm";
import { appointments, blockedPeriods } from "../db/index.ts";
import type { AllSettings } from "./settings.ts";
import { addDays, daysBetween, fromMin, shopNow, toMin, weekday } from "./time.ts";

export const INACTIVE_STATUSES = ["cancelled", "no_show"];

type Interval = { start: number; end: number };
type Appt = { id: number; date: string; startMin: number; endMin: number };
type Block = { startDate: string; endDate: string; startMin: number | null; endMin: number | null; reason: string };

export type DayAvailability = {
  date: string;
  status: "open" | "closed" | "blocked" | "full" | "past" | "out_of_range";
  reason?: string;
  open?: string;
  close?: string;
  slots: { time: string; available: boolean }[];
};

/** Učitava termine i blokade za raspon datuma (jednim upitom). */
export async function loadRange(executor: any, from: string, to: string, excludeAppointmentId?: number) {
  const apptConds = [
    gte(appointments.date, from),
    lte(appointments.date, to),
    notInArray(appointments.status, INACTIVE_STATUSES),
  ];
  if (excludeAppointmentId) apptConds.push(ne(appointments.id, excludeAppointmentId));
  const [appts, blocks] = await Promise.all([
    executor
      .select({ id: appointments.id, date: appointments.date, startMin: appointments.startMin, endMin: appointments.endMin })
      .from(appointments)
      .where(and(...apptConds)) as Promise<Appt[]>,
    executor
      .select()
      .from(blockedPeriods)
      .where(and(lte(blockedPeriods.startDate, to), gte(blockedPeriods.endDate, from))) as Promise<Block[]>,
  ]);
  return { appts, blocks };
}

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

export function computeDay(
  date: string,
  durationMin: number,
  s: AllSettings,
  data: { appts: Appt[]; blocks: Block[] },
  opts: { admin?: boolean } = {},
): DayAvailability {
  const now = shopNow();
  const base: DayAvailability = { date, status: "open", slots: [] };
  const diff = daysBetween(now.date, date);
  if (!opts.admin) {
    if (diff < 0) return { ...base, status: "past" };
    if (diff > s.booking.maxDaysAhead) return { ...base, status: "out_of_range" };
  }
  const day = s.hours[String(weekday(date))];
  if (!day || day.closed) return { ...base, status: "closed", reason: "Neradni dan" };

  const dayBlocks = data.blocks.filter((b) => b.startDate <= date && b.endDate >= date);
  const fullBlock = dayBlocks.find((b) => b.startMin == null || b.endMin == null);
  if (fullBlock) return { ...base, status: "blocked", reason: fullBlock.reason || "Ne radimo ovaj dan" };

  const busy: Interval[] = [
    ...data.appts.filter((a) => a.date === date).map((a) => ({ start: a.startMin, end: a.endMin })),
    ...dayBlocks.map((b) => ({ start: b.startMin as number, end: b.endMin as number })),
  ];
  if (day.breakStart && day.breakEnd) busy.push({ start: toMin(day.breakStart), end: toMin(day.breakEnd) });

  const open = toMin(day.open);
  const close = toMin(day.close);
  const step = Math.max(5, s.booking.slotStep || 15);
  const earliest = diff === 0 && !opts.admin ? now.minutes + (s.booking.minNoticeMin || 0) : -1;

  const slots: DayAvailability["slots"] = [];
  for (let t = open; t + durationMin <= close; t += step) {
    if (t < earliest) continue;
    const slot = { start: t, end: t + durationMin };
    slots.push({ time: fromMin(t), available: !busy.some((b) => overlaps(slot, b)) });
  }
  const status = slots.some((x) => x.available) ? "open" : slots.length === 0 && diff === 0 ? "past" : "full";
  return { ...base, status, open: day.open, close: day.close, slots };
}

/**
 * Provjera da li je termin [startMin, startMin+duration) moguć.
 * Za admina: preklapanje sa drugim terminima je uvijek zabranjeno, a radno vrijeme/blokade se mogu zaobići (force).
 */
export function checkSlot(
  date: string,
  startMin: number,
  durationMin: number,
  s: AllSettings,
  data: { appts: Appt[]; blocks: Block[] },
  opts: { admin?: boolean; force?: boolean } = {},
): { ok: true } | { ok: false; code: string; message: string } {
  const slot = { start: startMin, end: startMin + durationMin };
  if (slot.end > 24 * 60) return { ok: false, code: "invalid", message: "Termin prelazi ponoć." };
  const clash = data.appts.some((a) => a.date === date && overlaps(slot, { start: a.startMin, end: a.endMin }));
  if (clash) return { ok: false, code: "taken", message: "Ovaj termin je upravo zauzet. Izaberite drugo vrijeme." };
  if (opts.admin && opts.force) return { ok: true };

  if (!opts.admin) {
    const day = computeDay(date, durationMin, s, data);
    const hit = day.slots.find((x) => x.time === fromMin(startMin));
    if (hit?.available) return { ok: true };
    return { ok: false, code: "unavailable", message: "Izabrani termin nije dostupan. Izaberite drugo vrijeme." };
  }

  // Admin: provjera radnog vremena, pauze i blokada (bez obzira na korak termina).
  const day = s.hours[String(weekday(date))];
  let reason = "";
  if (!day || day.closed) reason = "Taj dan je neradni";
  else if (slot.start < toMin(day.open) || slot.end > toMin(day.close)) reason = "Termin je van radnog vremena";
  else if (day.breakStart && day.breakEnd && overlaps(slot, { start: toMin(day.breakStart), end: toMin(day.breakEnd) }))
    reason = "Termin pada u pauzu";
  else {
    const b = data.blocks.find(
      (b) =>
        b.startDate <= date &&
        b.endDate >= date &&
        (b.startMin == null || b.endMin == null || overlaps(slot, { start: b.startMin, end: b.endMin })),
    );
    if (b) reason = "Termin je u blokiranom periodu" + (b.reason ? ` (${b.reason})` : "");
  }
  if (!reason) return { ok: true };
  return { ok: false, code: "outside_hours", message: `${reason}. Želite li ipak sačuvati termin?` };
}

export { addDays };
