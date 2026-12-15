# Running the existing site on Vercel

The original deployment only published `public/`. The browser pages call `/api/*`,
but the server and scheduled functions were only registered with Netlify. Vercel
now uses the root Hono entry point and `vercel.json`; Netlify keeps its existing
entry point and configuration. Static page routes are mapped to their HTML files.

## Required configuration before going live

Set these in the Vercel project's Environment Variables for the environments you
intend to use. Do not commit values or send them in chat.

- `DATABASE_URL`: PostgreSQL connection string for the **existing** database,
  including its required SSL options. `NETLIFY_DB_URL` is also accepted. Existing
  appointments, services, prices, accounts and settings stay in that database.
- `ADMIN_PASSWORD`: the administrator's password; use the existing value to keep
  the same login, or choose a new strong password. Never hard-code a default.
- `NETLIFY_SITE_URL`: stable HTTPS origin of the original Netlify site with Identity
  enabled (not the new Vercel domain). The Identity endpoint must be publicly
  reachable; team-only hosting access is not an application login. The Vercel
  adapter proxies only `/.netlify/identity/*`, preserving existing customer logins.
  Ensure the Identity site's confirmation/recovery URL configuration points to the
  customer-facing site. Identity remains hosted by Netlify; this is not a user migration.
- `CRON_SECRET`: a random value of at least 16 characters. Vercel sends it when
  invoking the maintenance endpoint every five minutes. Without it the endpoint
  fails closed. It finishes ended appointments and retries queued notifications.
- `URL`: the public customer-facing HTTPS site origin, used in notification links.

If email/WhatsApp notifications are in use, copy their configuration to Vercel too:
`RESEND_API_KEY`, `BOOKING_NOTIFY_EMAIL`, `RESEND_FROM_EMAIL`,
`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_NOTIFY_TO`,
`WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANG`, `WHATSAPP_API_VERSION`.
Only configure the channels you actually use.

Connect the existing database first. Do **not** run seed scripts, recreate tables,
or reset migrations against it. For an empty database, have its owner apply the
reviewed migrations in `netlify/database/migrations` in timestamp order before use.
No migrations or customer-data changes are run automatically by a deployment.

Deploy after setting the variables. Verify the home-page prices, admin login,
customer login and a booking/cancellation using a designated test account before
calling the migration complete. For previews, prefer a separate test database and
Identity site; do not create test bookings in the live database.

## Local checks

```sh
npm ci
npx tsc --noEmit
```

Without configuration, API routes return an explicit setup error (503), not a
missing-route error (404). `/api/admin/session` still describes whether the admin
password is configured. This does not mean bookings work without the database and
Identity service.
