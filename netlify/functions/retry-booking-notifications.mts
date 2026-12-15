/**
 * Zakazana funkcija: svakih 5 minuta ponovo šalje email/WhatsApp obavještenja
 * koja nisu uspjela (ili su prekinuta) odmah nakon rezervacije.
 * Svaki red se atomski zaključava prije slanja, pa nema duplih poruka.
 */
import { processDueNotifications } from "../../server/notify.ts";

export default async () => {
  const r = await processDueNotifications(25);
  if (r.due) console.log(`[obavještenja] dospjelo ${r.due}, obrađeno ${r.processed}`);
};

export const config = {
  schedule: "*/5 * * * *",
};
