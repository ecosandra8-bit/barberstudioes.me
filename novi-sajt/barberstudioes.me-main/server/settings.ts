import { db, settings } from "../db/index.ts";

export type DayHours = { closed: boolean; open: string; close: string; breakStart: string; breakEnd: string };
export type Hours = Record<string, DayHours>;
export type Shop = {
  name: string;
  tagline: string;
  about: string;
  address: string;
  city: string;
  phone: string;
  email: string;
  instagram: string;
  mapQuery: string;
  currency: string;
};
export type Booking = { slotStep: number; maxDaysAhead: number; minNoticeMin: number };
export type AllSettings = { hours: Hours; shop: Shop; booking: Booking };

const DEFAULT_DAY: DayHours = { closed: false, open: "09:00", close: "20:00", breakStart: "", breakEnd: "" };

export const DEFAULTS: AllSettings = {
  hours: Object.fromEntries(
    ["0", "1", "2", "3", "4", "5", "6"].map((d) => [d, { ...DEFAULT_DAY, closed: d === "0" }]),
  ),
  shop: {
    name: "BARBER STUDIO ES",
    tagline: "Preciznost. Stil. Karakter.",
    about: "",
    address: "",
    city: "",
    phone: "",
    email: "",
    instagram: "",
    mapQuery: "",
    currency: "€",
  },
  booking: { slotStep: 15, maxDaysAhead: 30, minNoticeMin: 60 },
};

export async function getSettings(executor: { select: typeof db.select } = db): Promise<AllSettings> {
  const rows = await executor.select().from(settings);
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value])) as Partial<AllSettings>;
  return {
    hours: { ...DEFAULTS.hours, ...(map.hours ?? {}) },
    shop: { ...DEFAULTS.shop, ...(map.shop ?? {}) },
    booking: { ...DEFAULTS.booking, ...(map.booking ?? {}) },
  };
}
