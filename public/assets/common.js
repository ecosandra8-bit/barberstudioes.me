/* Shared helpers — BARBER STUDIO ES */
(function () {
  const DAYS = ["Nedjelja", "Ponedjeljak", "Utorak", "Srijeda", "Četvrtak", "Petak", "Subota"];
  const DAYS_SHORT = ["Ned", "Pon", "Uto", "Sri", "Čet", "Pet", "Sub"];
  const MONTHS = ["januar", "februar", "mart", "april", "maj", "jun", "jul", "avgust", "septembar", "oktobar", "novembar", "decembar"];
  const MONTHS_GEN = ["januara", "februara", "marta", "aprila", "maja", "juna", "jula", "avgusta", "septembra", "oktobra", "novembra", "decembra"];

  const ES = {
    DAYS, DAYS_SHORT, MONTHS, MONTHS_GEN,
    currency: "€",
    async api(path, opts = {}) {
      // Prijava mušterije: osvježi token (nf_jwt kolačić) prije poziva.
      if (opts.auth && window.ESAuth) { try { await window.ESAuth.ensureSession(); } catch {} }
      const init = { method: opts.method || "GET", headers: {}, credentials: "same-origin" };
      if (opts.body !== undefined) {
        init.headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(opts.body);
      }
      let res;
      try {
        res = await fetch("/api" + path, init);
      } catch {
        const e = new Error("Nema veze sa serverom. Provjerite internet i pokušajte ponovo.");
        e.status = 0;
        throw e;
      }
      let data = {};
      try { data = await res.json(); } catch {}
      if (!res.ok) {
        const e = new Error(data.error || "Greška (" + res.status + ")");
        e.status = res.status;
        e.code = data.code;
        throw e;
      }
      return data;
    },
    money(cents, cur) {
      const v = (cents || 0) / 100;
      const s = v.toLocaleString("de-DE", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
      const c = cur || ES.currency;
      return c === "€" ? s + " €" : s + " " + c;
    },
    esc(s) {
      return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    },
    parse(d) { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd)); },
    iso(dt) { return dt.toISOString().slice(0, 10); },
    addDays(d, n) { const x = ES.parse(d); x.setUTCDate(x.getUTCDate() + n); return ES.iso(x); },
    weekday(d) { return ES.parse(d).getUTCDay(); },
    fmtDate(d, withDay = true) {
      const x = ES.parse(d);
      const s = x.getUTCDate() + ". " + MONTHS_GEN[x.getUTCMonth()] + " " + x.getUTCFullYear() + ".";
      return withDay ? DAYS[x.getUTCDay()] + ", " + s : s;
    },
    fmtShort(d) { const x = ES.parse(d); return x.getUTCDate() + "." + (x.getUTCMonth() + 1) + "."; },
    reveal(root = document) {
      const els = root.querySelectorAll(".reveal:not(.in)");
      if (!("IntersectionObserver" in window)) { els.forEach((e) => e.classList.add("in")); return; }
      const io = new IntersectionObserver((entries) => {
        entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); } });
      }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
      els.forEach((e) => io.observe(e));
    },
    nav() {
      const nav = document.getElementById("nav");
      if (!nav) return;
      const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 30);
      onScroll();
      window.addEventListener("scroll", onScroll, { passive: true });
      const t = document.getElementById("navToggle");
      if (t) {
        t.addEventListener("click", () => {
          const open = nav.classList.toggle("open");
          t.setAttribute("aria-expanded", String(open));
        });
        nav.querySelectorAll(".nav__links a").forEach((a) => a.addEventListener("click", () => nav.classList.remove("open")));
      }
    },
  };
  window.ES = ES;
})();
