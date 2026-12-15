/**
 * Automatsko vođenje statusa termina:
 *  - termini "na čekanju" (stari zapisi) postaju potvrđeni — potvrda više nije potrebna;
 *  - potvrđen termin čim prođe vrijeme njegovog kraja postaje "završen" i za njega
 *    se evidentira zarada (puna cijena usluge, gotovina).
 * Poziva se prije čitanja podataka u administraciji / nalogu i iz zakazane funkcije.
 */
import { and, eq, lt, lte, or } from "drizzle-orm";
import { db, appointments, earnings } from "../db/index.ts";
import { shopNow } from "./time.ts";

/** Uslov: kraj termina je prošao (vrijeme salona). */
export function endedCondition(now = shopNow()) {
  return or(
    lt(appointments.date, now.date),
    and(eq(appointments.date, now.date), lte(appointments.endMin, now.minutes)),
  );
}

/** Da li je kraj termina već prošao. */
export function hasEnded(a: { date: string; endMin: number }, now = shopNow()): boolean {
  return a.date < now.date || (a.date === now.date && a.endMin <= now.minutes);
}

let lastRun = 0;
let running: Promise<number> | null = null;

/** Završava sve termine kojima je prošao kraj. Vraća broj završenih termina. */
export async function finishEndedAppointments(opts: { force?: boolean } = {}): Promise<number> {
  if (running) return running;
  if (!opts.force && Date.now() - lastRun < 20_000) return 0;
  running = (async () => {
    try {
      return await db.transaction(async (tx: any) => {
        await tx
          .update(appointments)
          .set({ status: "confirmed", updatedAt: new Date() })
          .where(eq(appointments.status, "pending"));
        const done = await tx
          .update(appointments)
          .set({ status: "completed", updatedAt: new Date() })
          .where(and(eq(appointments.status, "confirmed"), endedCondition()))
          .returning();
        if (done.length) {
          await tx
            .insert(earnings)
            .values(
              done.map((a: typeof appointments.$inferSelect) => ({
                appointmentId: a.id,
                date: a.date,
                amountCents: a.priceCents,
                method: "cash",
                description: a.serviceName,
              })),
            )
            .onConflictDoNothing();
        }
        return done.length as number;
      });
    } finally {
      lastRun = Date.now();
      running = null;
    }
  })();
  return running;
}

/** Ista provjera, ali greška ne smije srušiti zahtjev u kojem se poziva. */
export async function finishEndedSafely(): Promise<void> {
  try {
    await finishEndedAppointments();
  } catch (e) {
    console.error("[termini] automatsko završavanje nije uspjelo", e);
  }
}
