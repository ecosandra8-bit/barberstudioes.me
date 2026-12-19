(function () {
  const { api, money, esc, DAYS } = ES;
  ES.nav();
  ES.reveal();
  document.getElementById("year").textContent = new Date().getFullYear();

  const mbar = document.getElementById("mbar");
  window.addEventListener("scroll", () => mbar.classList.toggle("show", window.scrollY > window.innerHeight * 0.7), { passive: true });

  const ICON = {
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="5" width="18" height="14" rx="1"/><path d="m3 7 9 6 9-6"/></svg>',
    ig: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".8" fill="currentColor"/></svg>',
  };

  function nowLocal() {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Podgorica", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
    return { wd, min: Number(p.hour) * 60 + Number(p.minute) };
  }
  const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

  api("/public/info").then((info) => {
    ES.currency = info.shop.currency || "€";
    const shop = info.shop;
    document.querySelectorAll('[data-shop]').forEach((el) => { const v = shop[el.dataset.shop]; if (v) el.textContent = v; });

    // Price list
    const pr = document.getElementById("prices");
    pr.innerHTML = info.services.length
      ? info.services.map((s, i) => `
        <article class="price reveal" style="--d:${i % 2}">
          <h3>${esc(s.name)}</h3>
          <span class="amt">${money(s.priceCents)}</span>
          <p>${esc(s.description)}</p>
          <span class="dur">${s.durationMin} min</span>
        </article>`).join("")
      : '<p style="color:var(--muted)">Cjenovnik će uskoro biti objavljen.</p>';
    ES.reveal(pr);

    // Hours (Mon..Sun)
    const now = nowLocal();
    const order = [1, 2, 3, 4, 5, 6, 0];
    document.getElementById("hours").innerHTML = order.map((d) => {
      const h = info.hours[d];
      const val = !h || h.closed ? '<span class="closed">Zatvoreno</span>'
        : `<span>${h.open} – ${h.close}${h.breakStart ? ` <small style="color:var(--dim)">(pauza ${h.breakStart}–${h.breakEnd})</small>` : ""}</span>`;
      return `<li class="${d === now.wd ? "today" : ""}"><span>${DAYS[d]}</span>${val}</li>`;
    }).join("");

    const th = info.hours[now.wd];
    const openNow = th && !th.closed && now.min >= toMin(th.open) && now.min < toMin(th.close) && !(th.breakStart && now.min >= toMin(th.breakStart) && now.min < toMin(th.breakEnd));
    document.getElementById("openNow").innerHTML = `<span class="status-dot ${openNow ? "on" : ""}"></span>${openNow ? "Otvoreno" : "Zatvoreno"}`;
    document.getElementById("openNowSub").textContent = th && !th.closed ? `Danas ${th.open} – ${th.close}` : "Danas ne radimo";

    // Contact
    const items = [];
    const addr = [shop.address, shop.city].filter(Boolean).join(", ");
    if (addr) items.push(`<li><span class="ic">${ICON.pin}</span><div><small>Adresa</small><b>${esc(addr)}</b></div></li>`);
    if (shop.phone) {
      const tel = shop.phone.replace(/[^\d+]/g, "");
      items.push(`<li><span class="ic">${ICON.phone}</span><div><small>Telefon</small><a href="tel:${esc(tel)}">${esc(shop.phone)}</a></div></li>`);
      document.getElementById("mbarCall").href = "tel:" + tel;
    }
    if (shop.email) items.push(`<li><span class="ic">${ICON.mail}</span><div><small>Email</small><a href="mailto:${esc(shop.email)}">${esc(shop.email)}</a></div></li>`);
    if (shop.instagram) items.push(`<li><span class="ic">${ICON.ig}</span><div><small>Instagram</small><a href="https://instagram.com/${encodeURIComponent(shop.instagram)}" target="_blank" rel="noopener">@${esc(shop.instagram)}</a></div></li>`);
    document.getElementById("contact").innerHTML = items.join("");

    // Social icons (hero + footer) — only the channels that are filled in under Settings.
    const SOC = {
      ig: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.4" cy="6.6" r="1" fill="currentColor" stroke="none"/></svg>',
      wa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4.5 19.5 5.6 16A8.5 8.5 0 1 1 8.4 18.6z" stroke-linejoin="round"/><path d="M9.2 8.6c.2-.5.5-.5.8-.5h.5c.2 0 .4.1.5.4l.6 1.4c.1.3 0 .5-.1.7l-.4.5c-.1.1-.2.3 0 .5a6 6 0 0 0 2.6 2.4c.2.1.4.1.5-.1l.6-.7c.2-.2.4-.2.6-.1l1.4.7c.3.1.4.3.3.6-.1.9-.9 1.6-1.8 1.7-1 .1-2.4-.3-4-1.6a9 9 0 0 1-2.4-3c-.6-1.2-.4-2.3.3-2.9z" fill="currentColor" stroke="none"/></svg>',
      tel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>',
    };
    const soc = [];
    if (shop.instagram) soc.push(`<li><a href="https://instagram.com/${encodeURIComponent(shop.instagram)}" target="_blank" rel="noopener" aria-label="Instagram">${SOC.ig}</a></li>`);
    if (shop.phone) {
      const digits = shop.phone.replace(/\D/g, "").replace(/^00/, "");
      const intl = digits.startsWith("0") ? "382" + digits.slice(1) : digits;
      soc.push(`<li><a href="https://wa.me/${intl}" target="_blank" rel="noopener" aria-label="WhatsApp">${SOC.wa}</a></li>`);
      soc.push(`<li><a href="tel:${esc(shop.phone.replace(/[^\d+]/g, ""))}" aria-label="Pozovite nas">${SOC.tel}</a></li>`);
    }
    ["heroSocial", "footSocial"].forEach((id) => { const el = document.getElementById(id); if (el) el.innerHTML = soc.join(""); });

    if (shop.mapQuery) {
      const m = document.getElementById("map");
      m.hidden = false;
      m.innerHTML = `<iframe title="Mapa — BARBER STUDIO ES" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://www.google.com/maps?q=${encodeURIComponent(shop.mapQuery)}&output=embed"></iframe>`;
    }
  }).catch(() => {
    document.getElementById("prices").innerHTML = '<p style="color:var(--muted)">Cjenovnik trenutno nije moguće učitati. Osvježite stranicu.</p>';
    document.getElementById("hours").innerHTML = "";
  });
})();
