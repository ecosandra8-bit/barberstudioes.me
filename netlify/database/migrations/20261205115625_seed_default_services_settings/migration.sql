-- Početne usluge i podešavanja za BARBER STUDIO ES (sve se može mijenjati u admin panelu).
INSERT INTO "services" ("name", "description", "price_cents", "duration_min", "sort_order") VALUES
  ('Muško šišanje', 'Klasično ili moderno šišanje makazama i mašinicom, pranje i stilizovanje.', 1000, 30, 1),
  ('Fade / Skin fade', 'Precizan prelaz od kože do željene dužine, oštre linije i završno oblikovanje.', 1200, 40, 2),
  ('Šišanje + brada', 'Kompletan tretman: šišanje, oblikovanje brade i konture britvom.', 1500, 50, 3),
  ('Uređivanje brade', 'Oblikovanje i skraćivanje brade, konture britvom, ulje za bradu.', 700, 20, 4),
  ('Brijanje britvom', 'Tradicionalno brijanje uz topli peškir i njegu kože poslije brijanja.', 1000, 30, 5),
  ('Dječje šišanje', 'Šišanje za dječake do 12 godina.', 800, 25, 6),
  ('Dizajn / linije', 'Crtanje linija i dizajna mašinicom kao dodatak šišanju.', 300, 15, 7);
--> statement-breakpoint
INSERT INTO "settings" ("key", "value") VALUES
  ('hours', '{
    "1": {"closed": false, "open": "09:00", "close": "20:00", "breakStart": "", "breakEnd": ""},
    "2": {"closed": false, "open": "09:00", "close": "20:00", "breakStart": "", "breakEnd": ""},
    "3": {"closed": false, "open": "09:00", "close": "20:00", "breakStart": "", "breakEnd": ""},
    "4": {"closed": false, "open": "09:00", "close": "20:00", "breakStart": "", "breakEnd": ""},
    "5": {"closed": false, "open": "09:00", "close": "20:00", "breakStart": "", "breakEnd": ""},
    "6": {"closed": false, "open": "09:00", "close": "16:00", "breakStart": "", "breakEnd": ""},
    "0": {"closed": true,  "open": "09:00", "close": "14:00", "breakStart": "", "breakEnd": ""}
  }'::jsonb),
  ('shop', '{
    "name": "BARBER STUDIO ES",
    "tagline": "Preciznost. Stil. Karakter.",
    "about": "BARBER STUDIO ES je mjesto gdje se tradicija berberskog zanata spaja sa modernim stilom. Svaki rez radimo s pažnjom, preciznošću i bez žurbe — od klasičnog šišanja i oštrih fade prelaza do njege brade i brijanja britvom uz topli peškir. Kod nas ne dolazite samo na šišanje, već na iskustvo.",
    "address": "Ulica i broj",
    "city": "Grad",
    "phone": "+382 00 000 000",
    "email": "",
    "instagram": "",
    "mapQuery": "",
    "currency": "€"
  }'::jsonb),
  ('booking', '{"slotStep": 15, "maxDaysAhead": 30, "minNoticeMin": 60}'::jsonb);
