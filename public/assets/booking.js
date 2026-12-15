(function () {
  const { api, money, esc, MONTHS, DAYS_SHORT } = ES;
  ES.nav();

  const state = { info: null, service: null, month: null, date: null, time: null, days: {}, step: 1, poll: null };
  const $ = (id) => document.getElementById(id);

  /* ---------- steps ---------- */
  function go(step) {
    state.step = step;
    document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", Number(p.dataset.step) === step));
    document.querySelectorAll("#steps li").forEach((li, i) => {
      li.classList.toggle("active", i + 1 === step);
      li.classList.toggle("done", i + 1 < step);
    });
    clearInterval(state.poll);
    if (step === 2) {
      state.poll = setInterval(() => { if (!document.hidden) { loadMonth(true); if (state.date) loadSlots(true); } }, 30000);
    }
    if (step === 3) setTimeout(() => $("fName").focus(), 300);
    const top = document.querySelector(".steps").getBoundingClientRect().top + window.scrollY - 110;
    if (window.scrollY > top) window.scrollTo({ top, behavior: "smooth" });
  }
  document.querySelectorAll("[data-back]").forEach((b) => b.addEventListener("click", () => go(Number(b.dataset.back))));

  function updateSummary() {
    const set = (id, v) => { const el = $(id); el.textContent = v || (id === "sumService" ? "Nije izabrana" : "—"); el.classList.toggle("empty", !v); };
    set("sumService", state.service && `${state.service.name} · ${state.service.durationMin} min`);
    set("sumDate", state.date && ES.fmtDate(state.date));
    set("sumTime", state.time && `${state.time} h`);
    $("sumPrice").textContent = state.service ? money(state.service.priceCents) : "—";
    $("toStep2").disabled = !state.service;
    $("toStep3").disabled = !(state.date && state.time);
  }

  /* ---------- step 1: services ---------- */
  function renderServices() {
    const list = $("svcList");
    if (!state.info.services.length) {
      list.innerHTML = '<div class="slots-empty">Trenutno nema dostupnih usluga za online zakazivanje.</div>';
      return;
    }
    list.innerHTML = state.info.services.map((s) => `
      <button type="button" class="svc" role="radio" aria-checked="false" data-id="${s.id}">
        <b>${esc(s.name)}</b><span class="p">${money(s.priceCents)}</span>
        ${s.description ? `<small>${esc(s.description)}</small>` : ""}
        <span class="d">${s.durationMin} min</span>
      </button>`).join("");
    list.querySelectorAll(".svc").forEach((btn) => btn.addEventListener("click", () => {
      state.service = state.info.services.find((s) => s.id === Number(btn.dataset.id));
      list.querySelectorAll(".svc").forEach((b) => { b.classList.toggle("sel", b === btn); b.setAttribute("aria-checked", String(b === btn)); });
      state.time = null;
      updateSummary();
    }));
    list.querySelectorAll(".svc").forEach((btn) => btn.addEventListener("dblclick", () => $("toStep2").click()));
  }
  $("toStep2").addEventListener("click", () => {
    if (!state.service) return;
    go(2);
    loadMonth();
    if (state.date) loadSlots();
  });

  /* ---------- step 2: calendar ---------- */
  const today = () => state.info.today;
  const maxDate = () => ES.addDays(today(), state.info.booking.maxDaysAhead);

  function renderCalendar(loading) {
    const [y, m] = state.month.split("-").map(Number);
    $("calTitle").textContent = `${MONTHS[m - 1]} ${y}`;
    const first = `${state.month}-01`;
    const lead = (ES.weekday(first) + 6) % 7; // Monday first
    const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let html = [1, 2, 3, 4, 5, 6, 0].map((d) => `<div class="cal__dow">${DAYS_SHORT[d]}</div>`).join("");
    html += "<div></div>".repeat(lead);
    for (let d = 1; d <= daysIn; d++) {
      const iso = `${state.month}-${String(d).padStart(2, "0")}`;
      const st = state.days[iso];
      let cls = "cal__day";
      if (loading && !st) cls += " loading";
      else if (st === "open") cls += " open";
      else if (st === "full") cls += " full";
      else cls += " off";
      if (iso === state.date) cls += " sel";
      if (iso === today()) cls += " today";
      const label = { open: "slobodni termini", full: "popunjeno", closed: "ne radimo", blocked: "ne radimo" }[st] || "nedostupno";
      html += `<button type="button" class="${cls}" data-date="${iso}" ${st === "open" ? "" : "disabled"} aria-label="${ES.fmtDate(iso)} — ${label}">${d}</button>`;
    }
    $("calGrid").innerHTML = html;
    $("calPrev").disabled = state.month <= today().slice(0, 7);
    $("calNext").disabled = state.month >= maxDate().slice(0, 7);
    $("calGrid").querySelectorAll(".cal__day.open").forEach((b) => b.addEventListener("click", () => {
      state.date = b.dataset.date;
      state.time = null;
      renderCalendar();
      updateSummary();
      loadSlots();
    }));
  }

  async function loadMonth(silent) {
    const month = state.month;
    if (!silent) renderCalendar(true);
    try {
      const r = await api(`/public/calendar?serviceId=${state.service.id}&month=${month}`);
      if (month !== state.month) return;
      Object.assign(state.days, r.days);
      renderCalendar();
      // Pick first available date automatically on first load
      if (!state.date && !silent) {
        const first = Object.keys(r.days).sort().find((d) => r.days[d] === "open");
        if (first) { state.date = first; renderCalendar(); updateSummary(); loadSlots(); }
        else if (month < maxDate().slice(0, 7) && month === today().slice(0, 7)) { /* nothing free this month */ }
      }
    } catch (e) {
      if (!silent) showAlert("alert2", e.message);
    }
  }
  function shiftMonth(n) {
    const [y, m] = state.month.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    state.month = d.toISOString().slice(0, 7);
    state.days = {};
    loadMonth();
  }
  $("calPrev").addEventListener("click", () => shiftMonth(-1));
  $("calNext").addEventListener("click", () => shiftMonth(1));

  async function loadSlots(silent) {
    const date = state.date;
    $("slotsTitle").innerHTML = `Slobodni termini — <b>${esc(ES.fmtDate(date))}</b>`;
    if (!silent) $("slots").innerHTML = Array.from({ length: 8 }, () => '<div class="skeleton" style="height:48px"></div>').join("");
    try {
      const r = await api(`/public/availability?serviceId=${state.service.id}&date=${date}`);
      if (date !== state.date) return;
      const free = r.slots.filter((s) => s.available);
      if (state.time && !free.some((s) => s.time === state.time)) {
        state.time = null;
        showAlert("alert2", "Termin koji ste izabrali je upravo zauzet. Izaberite drugo vrijeme.");
        updateSummary();
      }
      if (!free.length) {
        $("slots").innerHTML = `<div class="slots-empty" style="grid-column:1/-1">${r.reason ? esc(r.reason) + "." : "Za ovaj dan nema slobodnih termina."}<br/>Izaberite drugi datum.</div>`;
      } else {
        $("slots").innerHTML = r.slots.map((s, i) =>
          `<button type="button" class="slot ${s.time === state.time ? "sel" : ""}" style="--i:${silent ? 0 : i}" data-time="${s.time}" ${s.available ? "" : 'disabled aria-label="' + s.time + ' zauzeto"'}>${s.time}</button>`).join("");
        $("slots").querySelectorAll(".slot:not([disabled])").forEach((b) => b.addEventListener("click", () => {
          state.time = b.dataset.time;
          $("slots").querySelectorAll(".slot").forEach((x) => x.classList.toggle("sel", x === b));
          hideAlert("alert2");
          updateSummary();
          if (window.innerWidth < 960) $("toStep3").scrollIntoView({ behavior: "smooth", block: "center" });
        }));
      }
      $("live").hidden = false;
      state.days[date] = free.length ? "open" : "full";
    } catch (e) {
      if (!silent) $("slots").innerHTML = `<div class="slots-empty" style="grid-column:1/-1">${esc(e.message)}</div>`;
    }
  }
  $("toStep3").addEventListener("click", () => { if (state.date && state.time) { hideAlert("alert3"); go(3); } });

  /* ---------- step 3: details ---------- */
  function showAlert(id, msg) { const a = $(id); a.textContent = msg; a.hidden = false; }
  function hideAlert(id) { $(id).hidden = true; }

  function validate() {
    let ok = true;
    const name = $("fName").value.trim().replace(/\s+/g, " ");
    const phone = $("fPhone").value.replace(/[\s\-().\/]/g, "");
    const setErr = (input, el, msg) => { $(el).textContent = msg; $(input).classList.toggle("invalid", !!msg); if (msg) ok = false; };
    setErr("fName", "eName", name.length < 3 || !name.includes(" ") ? "Unesite ime i prezime." : "");
    setErr("fPhone", "ePhone", !/^(\+|00)?\d{6,15}$/.test(phone) ? "Unesite ispravan broj telefona." : "");
    return ok;
  }
  ["fName", "fPhone"].forEach((id) => $(id).addEventListener("blur", () => { if ($(id).value) validate(); }));
  $("form").addEventListener("submit", (e) => { e.preventDefault(); $("confirmBtn").click(); });

  $("confirmBtn").addEventListener("click", async () => {
    hideAlert("alert3");
    if (!validate()) return;
    const btn = $("confirmBtn");
    btn.disabled = true;
    btn.innerHTML = "Rezervišem…";
    try {
      const r = await api("/public/bookings", {
        method: "POST",
        auth: true,
        body: {
          serviceId: state.service.id,
          date: state.date,
          time: state.time,
          name: $("fName").value,
          phone: $("fPhone").value,
          note: $("fNote").value,
          website: $("fWebsite").value,
        },
      });
      showTicket(r);
    } catch (e) {
      if (e.status === 401) {
        gate(true);
      } else if (e.code === "taken" || e.code === "unavailable") {
        state.time = null;
        updateSummary();
        go(2);
        showAlert("alert2", e.message);
        loadMonth(true);
        loadSlots();
      } else if (e.code === "name") {
        $("eName").textContent = e.message; $("fName").classList.add("invalid");
      } else if (e.code === "phone") {
        $("ePhone").textContent = e.message; $("fPhone").classList.add("invalid");
      } else showAlert("alert3", e.message);
    } finally {
      btn.disabled = false;
      btn.innerHTML = 'Potvrdi rezervaciju <span class="arrow">→</span>';
    }
  });

  /* ---------- step 4: confirmation ---------- */
  function showTicket(r) {
    const shop = state.info.shop;
    const addr = [shop.address, shop.city].filter(Boolean).join(", ");
    $("ticket").innerHTML = `
      <div class="check"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.6"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
      <span class="eyebrow">Rezervacija primljena</span>
      <h2 style="margin-top:.8rem">Vidimo se, ${esc(r.name.split(" ")[0])}!</h2>
      <div class="code">${esc(r.code)}</div>
      <dl>
        <dt>Usluga</dt><dd>${esc(r.serviceName)}</dd>
        <dt>Datum</dt><dd>${esc(ES.fmtDate(r.date))}</dd>
        <dt>Vrijeme</dt><dd>${esc(r.time)} – ${esc(r.endTime)} h</dd>
        <dt>Cijena</dt><dd>${money(r.priceCents)}</dd>
        <dt>Telefon</dt><dd>${esc(r.phone)}</dd>
        ${addr ? `<dt>Adresa</dt><dd>${esc(addr)}</dd>` : ""}
      </dl>
      <p class="note">Termin je sačuvan na vašem nalogu. Ako ne možete doći, otkažite ga sami najkasnije 2 sata prije početka na stranici <a href="/nalog/" style="color:var(--gold-hi)">Moji termini</a>${shop.phone ? `, ili nas pozovite na <a href="tel:${esc(shop.phone.replace(/[^\d+]/g, ""))}" style="color:var(--gold-hi)">${esc(shop.phone)}</a>` : ""}.</p>`;
    const dt = (d, t) => d.replace(/-/g, "") + "T" + t.replace(":", "") + "00";
    const ics = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//BARBER STUDIO ES//Termin//SR", "BEGIN:VEVENT",
      `UID:${r.code}@barber-studio-es`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
      `DTSTART;TZID=Europe/Podgorica:${dt(r.date, r.time)}`, `DTEND;TZID=Europe/Podgorica:${dt(r.date, r.endTime)}`,
      `SUMMARY:BARBER STUDIO ES — ${r.serviceName}`, `DESCRIPTION:Broj rezervacije: ${r.code}. Moji termini i otkazivanje: ${location.origin}/nalog/`,
      addr ? `LOCATION:${addr}` : "", "END:VEVENT", "END:VCALENDAR",
    ].filter(Boolean).join("\r\n");
    $("icsBtn").href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
    go(4);
  }

  /* ---------- nalog mušterije ---------- */
  function gate(on) {
    $("bkMain").classList.toggle("is-gated", on);
    $("gate").hidden = !on;
    const next = encodeURIComponent(location.pathname + location.search);
    $("gate").querySelectorAll("a[href^='/nalog/']").forEach((a, i) => { a.href = `/nalog/?next=${next}${i ? "&registracija" : ""}`; });
    if (on) window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function loadAccount() {
    try {
      const p = await api("/account/me", { auth: true });
      $("who").innerHTML = `Zakazujete kao <b>${esc(p.name || p.email)}</b> <a href="/nalog/">Moj nalog</a>`;
      $("who").hidden = false;
      if (!$("fName").value && p.name) $("fName").value = p.name;
      if (!$("fPhone").value && p.phone) $("fPhone").value = p.phone;
      gate(false);
      return true;
    } catch (e) {
      if (e.status === 401) gate(true);
      return false;
    }
  }
  (async function () {
    const user = window.ESAuth ? await window.ESAuth.ensureSession().catch(() => null) : null;
    if (!user) { gate(true); return; }
    loadAccount();
  })();

  /* ---------- init ---------- */
  api("/public/info").then((info) => {
    state.info = info;
    ES.currency = info.shop.currency || "€";
    state.month = info.today.slice(0, 7);
    renderServices();
    const pre = Number(new URLSearchParams(location.search).get("usluga"));
    if (pre) $("svcList").querySelector(`[data-id="${pre}"]`)?.click();
  }).catch((e) => {
    $("svcList").innerHTML = `<div class="slots-empty">${esc(e.message)}</div>`;
  });
  updateSummary();
})();
