# BARBER STUDIO ES — Vercel setup

Ovaj projekat je pripremljen za Vercel Node.js funkcije i PostgreSQL. Statički sajt ostaje u `public/`; API je u `api/[[...route]].ts`.

## Obavezne Vercel Environment Variables

- `DATABASE_URL` — PostgreSQL connection string (Vercel Postgres/Neon).
- `ADMIN_PASSWORD` — lozinka za administraciju (postavi je u Vercel Settings → Environment Variables; nemoj je stavljati u kod).
- `RESEND_API_KEY` — Resend API key.
- `BOOKING_NOTIFY_EMAIL` — email adresa na koju stižu nove rezervacije (može biti `info@barberstudioes.me` ako je sanduče aktivno).
- `RESEND_FROM_EMAIL` — verifikovana adresa pošiljaoca u Resend-u, npr. `BARBER STUDIO ES <rezervacije@barberstudioes.me>`.

## Baza

SQL migracije su u `db/migrations`. U Vercel projektu mora biti podešen `DATABASE_URL` sa Neon PostgreSQL konekcijom. Migracije se pokreću jednom iz terminala komandom `npm run db:migrate` uz podešen `DATABASE_URL`. Prva migracija kreira tabele i početne usluge/podešavanja. Ne pokreći migracije nad produkcionom bazom dok `DATABASE_URL` nije provjeren.

## Zakazivanje

Mušterije ne prave nalog; Netlify Identity nije potreban. Rezervacija se pravi unosom imena i prezimena i broja telefona. Na stranici `/zakazi/` unose ime i prezime, broj telefona, uslugu, datum i vrijeme. Administracija ostaje zaštićena lozinkom iz `ADMIN_PASSWORD`.

## Važno

Email slanje je već implementirano kroz Resend. Bez `RESEND_API_KEY`, `BOOKING_NOTIFY_EMAIL` i verifikovanog `RESEND_FROM_EMAIL` rezervacija će biti sačuvana, ali email neće biti poslat. Vercel ne može automatski pristupiti staroj Netlify bazi; potrebno je napraviti/ povezati PostgreSQL bazu i prenijeti podatke.
