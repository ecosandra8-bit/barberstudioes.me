-- Set the salon's Instagram handle to "ecosasa_". Only the "instagram" field of the shop
-- settings changes; every other saved setting (name, phone, address, ...) stays as it is.
-- It can still be changed later in the admin panel (Podešavanja).
INSERT INTO "settings" ("key", "value") VALUES ('shop', '{"instagram": "ecosasa_"}'::jsonb)
ON CONFLICT ("key") DO UPDATE
  SET "value" = "settings"."value" || '{"instagram": "ecosasa_"}'::jsonb,
      "updated_at" = now();
