/**
 * Zakazana funkcija: svakih 5 minuta termine kojima je prošao kraj označava kao
 * završene i evidentira zaradu — i kada administracija nije otvorena.
 */
import { finishEndedAppointments } from "../../server/autocomplete.ts";

export default async () => {
  const n = await finishEndedAppointments({ force: true });
  if (n) console.log(`[termini] automatski završeno: ${n}`);
};

export const config = {
  schedule: "*/5 * * * *",
};
