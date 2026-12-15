import { Hono } from "hono";
import api from "./netlify/server/index.ts";
import { finishEndedAppointments } from "./server/autocomplete.ts";
import { processDueNotifications } from "./server/notify.ts";

// Vercel discovers this entry point; Netlify continues to use its existing adapter.
const app = new Hono();

// Keep existing customer accounts. Only the Identity endpoint is proxied to the
// configured Netlify site; never proxy the whole application or arbitrary URLs.
app.all("/.netlify/identity/*", async (c) => {
  const site = process.env.NETLIFY_SITE_URL;
  if (!site) return c.json({ error: "Prijava još nije povezana.", code: "not_configured" }, 503);
  let upstream: URL;
  try {
    upstream = new URL(site);
    if (upstream.protocol !== "https:" || upstream.username || upstream.password || upstream.origin === new URL(c.req.url).origin) throw new Error();
  } catch {
    return c.json({ error: "Prijava nije ispravno podešena." }, 503);
  }
  const incoming = new URL(c.req.url);
  upstream.pathname = incoming.pathname;
  upstream.search = incoming.search;
  const headers = new Headers();
  for (const name of ["content-type", "authorization"]) {
    const value = c.req.header(name);
    if (value) headers.set(name, value);
  }
  try {
    const response = await fetch(upstream, {
      method: c.req.method,
      headers,
      body: ["GET", "HEAD"].includes(c.req.method) ? undefined : await c.req.arrayBuffer(),
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status >= 300 && response.status < 400) return c.json({ error: "Servis za prijavu nije dostupan." }, 502);
    return new Response(response.body, {
      status: response.status,
      headers: { "Content-Type": response.headers.get("content-type") || "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return c.json({ error: "Servis za prijavu nije dostupan." }, 502);
  }
});

app.get("/api/cron/maintenance", async (c) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || c.req.header("authorization") !== `Bearer ${secret}`) return c.json({ error: "Unauthorized" }, 401);
  const completed = await finishEndedAppointments({ force: true });
  const notifications = await processDueNotifications(25);
  return c.json({ completed, notifications });
});

app.route("/", api);
export default app;
