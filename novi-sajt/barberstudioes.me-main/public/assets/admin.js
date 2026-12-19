(function () {
  const { api, money, esc, DAYS, DAYS_SHORT, MONTHS } = ES;
  const $ = (id) => document.getElementById(id);
  const S = { settings: null, services: [], today: null, view: "overview" };

  const STATUS = { pending: "Na čekanju", confirmed: "Potvrđen", completed: "Završen", cancelled: "Otkazan", no_show: "Nije došao" };
  const METHOD = { cash: "Gotovina", card: "Kartica", transfer: "Prenos na račun", other: "Ostalo" };
  const chip = (s) => `<span class="chip ${s}">${STATUS[s] || s}</span>`;
  const tel = (p) => `<a href="tel:${esc(p)}" onclick="event.stopPropagation()">${esc(p)}</a>`;
  const startOfWeek = (d) => ES.addDays(d, -((ES.weekday(d) + 6) % 7));
  const endOfMonth = (d) => { const x = ES.parse(d.slice(0, 8) + "01"); x.setUTCMonth(x.getUTCMonth() + 1); x.setUTCDate(0); return ES.iso(x); };
  const localToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Podgorica" }).format(new Date());

  /* ------------------------------ api wrapper ------------------------------ */
  async function call(path, opts) {
    try {
      return await api(path, opts);
    } catch (e) {
      if (e.status === 401 && path !== "/admin/login") showLogin();
      throw e;
    }
  }

  /* ------------------------------ toast / modal ------------------------------ */
  function toast(msg, err, ms) {
    const t = document.createElement("div");
    t.className = "toast" + (err ? " err" : "");
    t.textContent = msg;
    $("toasts").appendChild(t);
    setTimeout(() => { t.style.transition = "opacity .4s"; t.style.opacity = "0"; setTimeout(() => t.remove(), 400); }, ms || (err ? 5000 : 2800));
  }
  function openModal(html) {
    $("modalBody").innerHTML = html;
    $("modal").hidden = false;
    document.body.style.overflow = "hidden";
    return $("modalBody");
  }
  function closeModal() { $("modal").hidden = true; document.body.style.overflow = ""; }
  $("modalX").addEventListener("click", closeModal);
  $("modal").addEventListener("click", (e) => { if (e.target === $("modal")) closeModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("modal").hidden) closeModal(); });

  async function busy(btn, fn) {
    const html = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = "…";
    try { return await fn(); } finally { btn.disabled = false; btn.innerHTML = html; }
  }

  /* ------------------------------ auth ------------------------------ */
  function showLogin() {
    $("app").hidden = true;
    $("login").hidden = false;
    closeModal();
    stopPulse();
    setTimeout(() => $("pw").focus(), 100);
  }
  // Admin kod se traži pri svakom ulasku u administraciju: stara prijava se uvijek briše.
  async function boot() {
    showLogin();
    $("loginBtn").disabled = true;
    try { await api("/admin/logout", { method: "POST", body: {} }); } catch {}
    $("loginBtn").disabled = false;
    let s;
    try { s = await api("/admin/session"); } catch (e) { $("loginErr").textContent = e.message; $("loginErr").hidden = false; return; }
    if (!s.configured) {
      $("loginErr").textContent = "Admin kod još nije podešen na serveru.";
      $("loginErr").hidden = false;
    }
  }
  // Ako je administracija otvorena a niko je ne koristi 30 minuta, ponovo se traži kod.
  const IDLE_MS = 30 * 60 * 1000;
  let lastActive = Date.now();
  ["pointerdown", "keydown", "scroll", "touchstart"].forEach((ev) => window.addEventListener(ev, () => { lastActive = Date.now(); }, { passive: true }));
  function checkIdle() {
    if ($("app").hidden || Date.now() - lastActive < IDLE_MS) return;
    logout();
    $("loginErr").textContent = "Zbog neaktivnosti ponovo unesite admin kod.";
    $("loginErr").hidden = false;
  }
  setInterval(checkIdle, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkIdle(); });
  // Povratak na stranicu dugmetom "nazad" (iz keša pregledača) takođe traži kod.
  window.addEventListener("pageshow", (e) => { if (e.persisted) boot(); });
  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("loginErr").hidden = true;
    await busy($("loginBtn"), async () => {
      try {
        await api("/admin/login", { method: "POST", body: { password: $("pw").value } });
        $("pw").value = "";
        await startApp();
      } catch (err) {
        $("loginErr").textContent = err.message;
        $("loginErr").hidden = false;
      }
    });
  });
  async function logout() {
    try { await api("/admin/logout", { method: "POST", body: {} }); } catch {}
    showLogin();
  }
  $("logoutBtn").addEventListener("click", logout);
  $("logoutBtn2").addEventListener("click", logout);

  async function loadBase() {
    const [st, sv] = await Promise.all([call("/admin/settings"), call("/admin/services")]);
    S.settings = st;
    S.services = sv.services;
    ES.currency = st.shop.currency || "€";
  }

  async function startApp() {
    $("login").hidden = true;
    $("loginErr").hidden = true;
    $("app").hidden = false;
    lastActive = Date.now();
    S.today = localToday();
    try { await loadBase(); } catch (e) { toast(e.message, true); }
    ap.date = S.today;
    showView(location.hash.slice(1) || "overview");
    startPulse();
  }

  /* ------------------------------ live updates ------------------------------ */
  // Nove rezervacije se pojavljuju odmah: panel provjerava promjene svakih 20 s
  // (i čim se kartica ponovo otvori) i osvježava pregled i kalendar.
  const pulse = { version: null, latestId: 0, cancelKey: null, timer: null };
  async function checkPulse() {
    if (document.hidden || $("app").hidden) return;
    let r;
    try { r = await api("/admin/pulse"); } catch (e) { if (e.status === 401) showLogin(); return; }
    const pc = $("pendingCount");
    pc.hidden = !r.pendingUpcoming; pc.textContent = r.pendingUpcoming;
    const lo = r.latestOnline;
    const cx = r.latestCustomerCancel;
    if (pulse.version === null) { pulse.version = r.version; pulse.latestId = lo?.id ?? 0; pulse.cancelKey = cx?.key ?? null; return; }
    if (cx && cx.key !== pulse.cancelKey) {
      toast(`Mušterija otkazala termin: ${cx.customerName} · ${ES.fmtShort(cx.date)} u ${cx.time} · ${cx.serviceName}`, true, 10000);
      pulse.cancelKey = cx.key;
    }
    if (lo && lo.id > pulse.latestId) {
      toast(`Nova rezervacija: ${lo.customerName} · ${ES.fmtShort(lo.date)} u ${lo.time} · ${lo.serviceName}`, false, 8000);
      pulse.latestId = lo.id;
    }
    if (r.version !== pulse.version) {
      pulse.version = r.version;
      if ($("modal").hidden && (S.view === "overview" || S.view === "appointments")) refreshCurrent();
    }
  }
  function startPulse() {
    if (pulse.timer) return;
    checkPulse();
    pulse.timer = setInterval(checkPulse, 20000);
  }
  function stopPulse() {
    clearInterval(pulse.timer);
    pulse.timer = null;
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && pulse.timer) checkPulse(); });

  const NTF_CH = { email: "Email", whatsapp: "WhatsApp" };
  const NTF_ST = { sent: "poslato", pending: "šalje se", sending: "šalje se", failed: "nije poslato", skipped: "preskočeno" };
  const ntfChip = (n) => `<span class="chip n-${esc(n.status)}" title="${esc(n.lastError || "")}">${NTF_CH[n.channel] || esc(n.channel)}: ${NTF_ST[n.status] || esc(n.status)}</span>`;

  /* ------------------------------ navigation ------------------------------ */
  const LOADERS = {};
  function showView(v) {
    if (!LOADERS[v]) v = "overview";
    S.view = v;
    document.querySelectorAll(".view").forEach((x) => x.classList.toggle("active", x.id === "v-" + v));
    document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x.dataset.view === v));
    history.replaceState(null, "", "#" + v);
    window.scrollTo({ top: 0 });
    LOADERS[v]();
  }
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => showView(t.dataset.view)));
  document.addEventListener("click", (e) => {
    const g = e.target.closest("[data-goto]");
    if (g) showView(g.dataset.goto);
    const n = e.target.closest("[data-new-appt]");
    if (n) apptForm(null, { date: S.view === "appointments" ? ap.date : S.today });
  });
  function refreshCurrent() { LOADERS[S.view](); }

  /* =============================== CHARTS =============================== */
  function niceStep(max, ticks = 4) {
    if (max <= 0) return 1;
    const raw = max / ticks;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }
  const compactMoney = (c) => { const v = c / 100; return v >= 10000 ? Math.round(v / 1000) + "K" : v.toLocaleString("de-DE", { maximumFractionDigits: 0 }); };

  function barChart(el, rows, opts) {
    const draw = () => {
      const W = Math.max(280, el.clientWidth);
      const H = opts.height || 220;
      const pad = { l: 44, r: 8, t: 22, b: 26 };
      const iw = W - pad.l - pad.r;
      const ih = H - pad.t - pad.b;
      const maxV = Math.max(0, ...rows.map((r) => r.value));
      const step = niceStep(maxV || 100);
      const top = Math.max(step, Math.ceil(maxV / step) * step);
      const band = iw / rows.length;
      const bw = Math.max(2, Math.min(24, band - 2));
      const y = (v) => pad.t + ih - (v / top) * ih;
      let svg = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(opts.title)}"><g class="grid">`;
      const ticks = [];
      for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
      ticks.forEach((v) => { svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}"/>`; });
      svg += `</g><g class="axis">`;
      ticks.forEach((v) => { svg += `<text x="${pad.l - 8}" y="${y(v) + 4}" text-anchor="end">${compactMoney(v)}</text>`; });
      const every = Math.ceil(rows.length / Math.max(1, Math.floor(iw / 58)));
      rows.forEach((r, i) => {
        if (i % every === 0 || i === rows.length - 1 && rows.length < 16) svg += `<text x="${pad.l + band * i + band / 2}" y="${H - 6}" text-anchor="middle">${esc(r.label)}</text>`;
      });
      svg += `</g><g>`;
      const maxIdx = maxV > 0 ? rows.findIndex((r) => r.value === maxV) : -1;
      rows.forEach((r, i) => {
        const x = pad.l + band * i + (band - bw) / 2;
        const base = pad.t + ih;
        if (r.value > 0) {
          const h = Math.max(2, base - y(r.value));
          const rad = Math.min(4, bw / 2, h);
          svg += `<path class="bar" data-i="${i}" d="M${x},${base} V${base - h + rad} Q${x},${base - h} ${x + rad},${base - h} H${x + bw - rad} Q${x + bw},${base - h} ${x + bw},${base - h + rad} V${base} Z"/>`;
        } else {
          svg += `<rect class="bar zero" data-i="${i}" x="${x}" y="${base - 1}" width="${bw}" height="1"/>`;
        }
        if (i === maxIdx) svg += `<text class="lbl" x="${x + bw / 2}" y="${y(r.value) - 7}" text-anchor="middle">${money(r.value)}</text>`;
      });
      svg += `</g><g>`;
      rows.forEach((r, i) => { svg += `<rect class="hit" data-i="${i}" x="${pad.l + band * i}" y="${pad.t}" width="${band}" height="${ih}"/>`; });
      svg += `</g></svg><div class="tip" hidden></div>`;
      el.innerHTML = svg;
      const tip = el.querySelector(".tip");
      const show = (i) => {
        const r = rows[i];
        el.classList.add("hovering");
        el.querySelectorAll(".bar").forEach((b) => b.classList.toggle("hot", Number(b.dataset.i) === i));
        tip.innerHTML = `<b>${money(r.value)}</b><span>${esc(r.tip)}</span>`;
        tip.hidden = false;
        const scale = el.clientWidth / W;
        let left = (pad.l + band * i + band / 2) * scale;
        left = Math.min(Math.max(left, 70), el.clientWidth - 70);
        tip.style.left = left + "px";
        tip.style.top = Math.max(y(r.value) * scale, 40) + "px";
      };
      const hide = () => { el.classList.remove("hovering"); tip.hidden = true; };
      el.querySelectorAll(".hit").forEach((h) => {
        h.addEventListener("mouseenter", () => show(Number(h.dataset.i)));
        h.addEventListener("click", () => show(Number(h.dataset.i)));
      });
      el.querySelector("svg").addEventListener("mouseleave", hide);
      // Table view (accessibility)
      const d = document.createElement("details");
      d.className = "tbl";
      d.innerHTML = `<summary>Prikaži kao tabelu</summary><div class="tbl-wrap"><table class="t"><thead><tr><th>${esc(opts.colLabel)}</th><th class="num">Zarada</th><th class="num">Usluga</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.tip.split(" · ")[0])}</td><td class="num">${money(r.value)}</td><td class="num">${r.count}</td></tr>`).join("")}</tbody></table></div>`;
      el.appendChild(d);
    };
    draw();
    el._draw = draw;
  }
  let rT;
  window.addEventListener("resize", () => { clearTimeout(rT); rT = setTimeout(() => document.querySelectorAll(".chart").forEach((c) => c._draw && c.offsetParent && c._draw()), 150); });

  /* =============================== OVERVIEW =============================== */
  const ov = { from: null, to: null, preset: "30" };
  function presetRange(p) {
    const t = S.today;
    if (p === "7") return [ES.addDays(t, -6), t];
    if (p === "30") return [ES.addDays(t, -29), t];
    if (p === "month") return [t.slice(0, 8) + "01", endOfMonth(t)];
    if (p === "prev") { const e = ES.addDays(t.slice(0, 8) + "01", -1); return [e.slice(0, 8) + "01", e]; }
    if (p === "year") return [t.slice(0, 5) + "01-01", t.slice(0, 5) + "12-31"];
    if (p === "today") return [t, t];
    if (p === "week") { const s = startOfWeek(t); return [s, ES.addDays(s, 6)]; }
    if (p === "all") return ["2000-01-01", ES.addDays(t, 366)];
    return [t, t];
  }
  document.querySelectorAll("#rangeSeg button").forEach((b) => b.addEventListener("click", () => {
    ov.preset = b.dataset.r;
    [ov.from, ov.to] = presetRange(ov.preset);
    loadOverview();
  }));
  ["rFrom", "rTo"].forEach((id) => $(id).addEventListener("change", () => {
    if (!$("rFrom").value || !$("rTo").value) return;
    ov.preset = null;
    ov.from = $("rFrom").value; ov.to = $("rTo").value;
    if (ov.from > ov.to) [ov.from, ov.to] = [ov.to, ov.from];
    loadOverview();
  }));

  LOADERS.overview = loadOverview;
  async function loadOverview() {
    if (!ov.from) [ov.from, ov.to] = presetRange(ov.preset);
    document.querySelectorAll("#rangeSeg button").forEach((b) => b.classList.toggle("on", b.dataset.r === ov.preset));
    $("rFrom").value = ov.from; $("rTo").value = ov.to;
    $("ovToday").textContent = ES.fmtDate(S.today);
    let st;
    try {
      [st] = await Promise.all([call(`/admin/stats?from=${ov.from}&to=${ov.to}`), loadTodayList()]);
    } catch (e) { return toast(e.message, true); }
    S.today = st.todayDate;
    const pc = $("pendingCount");
    pc.hidden = !st.pendingUpcoming; pc.textContent = st.pendingUpcoming;
    const tile = (label, d, extra, hl) => `
      <div class="tile ${hl ? "hl" : ""}">
        <small>${label}</small>
        <div class="v">${money(d.revenueCents)}</div>
        <div class="m"><span><b>${d.customers}</b> naplaćeno</span>${d.booked !== undefined ? `<span><b>${d.booked}</b> zakazano</span>` : ""}${extra || ""}</div>
      </div>`;
    const rangeLbl = ov.from === ov.to ? ES.fmtShort(ov.from) : `${ES.fmtShort(ov.from)} – ${ES.fmtShort(ov.to)}${ov.to.slice(0, 4)}`;
    $("tiles").innerHTML =
      tile("Danas", st.today, "", true) +
      tile("Ova sedmica", st.week) +
      tile(`Ovaj mjesec · ${MONTHS[Number(S.today.slice(5, 7)) - 1]}`, st.month) +
      tile(`Izabrani period · ${rangeLbl}`, st.range, st.range.customers ? `<span>prosjek <b>${money(Math.round(st.range.revenueCents / st.range.customers))}</b></span>` : "");

    $("dailySub").textContent = rangeLbl;
    if (st.daily.length > 120) {
      // Long periods: group by week to keep bars readable
      const wk = new Map();
      st.daily.forEach((d) => { const k = startOfWeek(d.date); const x = wk.get(k) || { revenueCents: 0, customers: 0 }; x.revenueCents += d.revenueCents; x.customers += d.customers; wk.set(k, x); });
      $("dailySub").textContent = rangeLbl + " · po sedmicama";
      barChart($("chartDaily"), [...wk].map(([k, x]) => ({ label: ES.fmtShort(k), value: x.revenueCents, count: x.customers, tip: `Sedmica od ${ES.fmtDate(k, false)} · ${x.customers} usluga` })), { title: "Zarada po sedmicama", colLabel: "Sedmica" });
    } else {
      barChart($("chartDaily"), st.daily.map((d) => ({ label: ES.fmtShort(d.date), value: d.revenueCents, count: d.customers, tip: `${ES.fmtDate(d.date)} · ${d.customers} usluga` })), { title: "Zarada po danima", colLabel: "Dan" });
    }
    barChart($("chartMonthly"), st.monthly.map((m) => {
      const mi = Number(m.month.slice(5)) - 1;
      return { label: MONTHS[mi].slice(0, 3), value: m.revenueCents, count: m.customers, tip: `${MONTHS[mi]} ${m.month.slice(0, 4)} · ${m.customers} usluga` };
    }), { title: "Zarada po mjesecima", colLabel: "Mjesec", height: 200 });

    const tot = st.methods.reduce((a, m) => a + m.revenueCents, 0);
    const methods = Object.keys(METHOD).map((k) => st.methods.find((m) => m.method === k) || { method: k, revenueCents: 0, count: 0 });
    $("methods").innerHTML = tot
      ? methods.map((m) => `<div class="hbar"><span class="muted">${METHOD[m.method]}</span><div class="track"><div class="fill" style="width:${(m.revenueCents / tot) * 100}%"></div></div><span class="val">${money(m.revenueCents)}<small>${Math.round((m.revenueCents / tot) * 100)}%</small></span></div>`).join("") +
        `<div class="hbar" style="border-top:1px solid var(--line-soft);padding-top:.8rem"><span>Ukupno</span><span></span><span class="val" style="color:var(--gold-hi)">${money(tot)}</span></div>`
      : '<div class="empty" style="padding:1.5rem">Nema zarade u izabranom periodu.</div>';
  }

  async function loadTodayList() {
    const r = await call(`/admin/appointments?from=${S.today}&to=${S.today}`);
    const list = r.appointments.filter((a) => !["cancelled", "no_show"].includes(a.status));
    $("todayList").innerHTML = list.length ? list.map(apptCard).join("") : '<div class="empty" style="padding:1.6rem">Danas nema zakazanih termina.</div>';
    bindCards($("todayList"), list);
  }

  /* =============================== APPOINTMENTS =============================== */
  const ap = { mode: "day", date: null, filter: "active", list: [] };
  $("apFilter").value = ap.filter;
  document.querySelectorAll("#apMode button").forEach((b) => b.addEventListener("click", () => { ap.mode = b.dataset.m; loadAppointments(); }));
  $("apPrev").addEventListener("click", () => shiftAp(-1));
  $("apNext").addEventListener("click", () => shiftAp(1));
  $("apToday").addEventListener("click", () => { ap.date = S.today; loadAppointments(); });
  $("apDate").addEventListener("change", () => { if ($("apDate").value) { ap.date = $("apDate").value; loadAppointments(); } });
  $("apFilter").addEventListener("change", () => { ap.filter = $("apFilter").value; renderAppointments(); });
  function shiftAp(n) {
    if (ap.mode === "day") ap.date = ES.addDays(ap.date, n);
    else if (ap.mode === "week") ap.date = ES.addDays(ap.date, 7 * n);
    else { const x = ES.parse(ap.date.slice(0, 8) + "01"); x.setUTCMonth(x.getUTCMonth() + n); ap.date = ES.iso(x); }
    loadAppointments();
  }
  function apRange() {
    if (ap.mode === "day") return [ap.date, ap.date];
    if (ap.mode === "week") { const s = startOfWeek(ap.date); return [s, ES.addDays(s, 6)]; }
    const first = ap.date.slice(0, 8) + "01";
    const gs = startOfWeek(first);
    const last = endOfMonth(first);
    return [gs, ES.addDays(startOfWeek(last), 6)];
  }

  LOADERS.appointments = loadAppointments;
  async function loadAppointments() {
    document.querySelectorAll("#apMode button").forEach((b) => b.classList.toggle("on", b.dataset.m === ap.mode));
    $("apDate").value = ap.date;
    const [from, to] = apRange();
    if (ap.mode === "day") $("apRangeLabel").textContent = ES.fmtDate(ap.date);
    else if (ap.mode === "week") $("apRangeLabel").textContent = `${ES.fmtDate(from, false)} – ${ES.fmtDate(to, false)}`;
    else $("apRangeLabel").textContent = `${MONTHS[Number(ap.date.slice(5, 7)) - 1]} ${ap.date.slice(0, 4)}`;
    if (!ap.list.length) $("apBody").innerHTML = '<div class="skeleton" style="height:240px"></div>';
    try {
      const r = await call(`/admin/appointments?from=${from}&to=${to}`);
      ap.list = r.appointments;
      renderAppointments();
    } catch (e) { toast(e.message, true); }
  }
  function filtered() {
    if (!ap.filter) return ap.list;
    if (ap.filter === "active") return ap.list.filter((a) => !["cancelled", "no_show"].includes(a.status));
    return ap.list.filter((a) => a.status === ap.filter);
  }
  function dayHours(d) {
    const h = S.settings?.hours?.[ES.weekday(d)];
    return h && !h.closed ? `${h.open}–${h.close}` : "Neradni dan";
  }

  function apptCard(a) {
    const quick = [];
    return `<div class="appt st-${a.status}" data-id="${a.id}" tabindex="0">
      <div class="tm">${a.time}<small>do ${a.endTime}</small></div>
      <div class="who"><b>${esc(a.customerName)}</b><span>${esc(a.serviceName)} · ${tel(a.customerPhone)}</span>${a.note ? `<span class="dim" style="display:block;font-size:.8rem">„${esc(a.note)}“</span>` : ""}</div>
      <div class="right"><div>${chip(a.status)} <span class="pr">${money(a.priceCents)}</span></div><div class="quick">${quick.join("")}</div></div>
    </div>`;
  }
  function bindCards(root, list) {
    root.querySelectorAll("[data-id]").forEach((el) => {
      const a = list.find((x) => x.id === Number(el.dataset.id));
      if (!a) return;
      el.addEventListener("click", (e) => {
        const q = e.target.closest("[data-q]");
        if (q) {
          e.stopPropagation();
          if (q.dataset.q === "pay") return payForm(a);
        }
        apptDetail(a);
      });
      el.addEventListener("keydown", (e) => { if (e.key === "Enter") apptDetail(a); });
    });
  }

  function renderAppointments() {
    const list = filtered();
    const body = $("apBody");
    if (ap.mode === "day") {
      const total = list.filter((a) => a.status !== "cancelled" && a.status !== "no_show").reduce((s, a) => s + a.priceCents, 0);
      body.innerHTML = `<div class="day-sep">${esc(ES.fmtDate(ap.date))}<span>${dayHours(ap.date)} · ${list.length} termina · ${money(total)}</span></div>` +
        (list.length ? `<div class="day-list">${list.map(apptCard).join("")}</div>`
          : `<div class="empty">Nema termina za ovaj dan.<br/><button class="btn btn-sm" data-new-appt>+ Dodaj termin</button></div>`);
      bindCards(body, list);
    } else if (ap.mode === "week") {
      const [from] = apRange();
      let html = '<div class="week">';
      for (let i = 0; i < 7; i++) {
        const d = ES.addDays(from, i);
        const items = list.filter((a) => a.date === d);
        html += `<div class="wcol ${d === S.today ? "today" : ""}"><header data-day="${d}"><b>${DAYS_SHORT[ES.weekday(d)]} ${ES.fmtShort(d)}</b><span>${items.length || ""}</span></header><div class="items">` +
          (items.length ? items.map((a) => `<div class="witem st-${a.status}" data-id="${a.id}"><b>${a.time} · ${esc(a.customerName)}</b><span>${esc(a.serviceName)}</span></div>`).join("")
            : `<span class="dim" style="font-size:.76rem;padding:.3rem">${dayHours(d) === "Neradni dan" ? "Neradni dan" : "—"}</span>`) +
          `</div></div>`;
      }
      body.innerHTML = html + "</div>";
      bindCards(body, list);
      body.querySelectorAll("[data-day]").forEach((h) => h.addEventListener("click", () => { ap.date = h.dataset.day; ap.mode = "day"; loadAppointments(); }));
    } else {
      const [from, to] = apRange();
      const month = ap.date.slice(0, 7);
      let html = '<div class="month">' + [1, 2, 3, 4, 5, 6, 0].map((d) => `<div class="dow">${DAYS_SHORT[d]}</div>`).join("");
      for (let d = from; d <= to; d = ES.addDays(d, 1)) {
        const items = list.filter((a) => a.date === d);
        const rev = items.filter((a) => a.status === "completed").reduce((s, a) => s + a.priceCents, 0);
        const closed = dayHours(d) === "Neradni dan";
        html += `<div class="mday ${d.slice(0, 7) !== month ? "out" : ""} ${d === S.today ? "today" : ""} ${closed ? "closed" : ""}" data-day="${d}">
          <div class="n">${Number(d.slice(8))}${items.length ? `<b>${items.length}</b>` : ""}</div>
          ${items.slice(0, 3).map((a) => `<div class="e st-${a.status}">${a.time} ${esc(a.customerName.split(" ")[0])}</div>`).join("")}
          ${items.length > 3 ? `<div class="dim" style="font-size:.68rem">+${items.length - 3} još</div>` : ""}
          ${items.length ? `<span class="cnt">${items.length} term.</span>` : ""}
          ${rev ? `<div class="rev">${money(rev)}</div>` : ""}
        </div>`;
      }
      body.innerHTML = html + "</div>";
      body.querySelectorAll("[data-day]").forEach((h) => h.addEventListener("click", () => { ap.date = h.dataset.day; ap.mode = "day"; loadAppointments(); }));
    }
  }

  function apptDetail(a) {
    const acts = [];
    // Termini su odmah potvrđeni i sami se završavaju kad prođe vrijeme kraja.
    if (a.status === "pending" || a.status === "confirmed") {
      acts.push(`<button class="btn btn-sm" data-a="pay">Završi ranije</button>`);
      acts.push(`<button class="btn btn-sm" data-a="no_show">Nije došao</button>`);
      acts.push(`<button class="btn btn-sm btn-danger" data-a="cancelled">Otkaži termin</button>`);
    }
    if (a.status === "completed") acts.push(`<button class="btn btn-sm" data-a="no_show">Nije došao</button>`);
    if (a.status === "cancelled" || a.status === "no_show") acts.push(`<button class="btn btn-sm" data-a="confirmed">Vrati termin</button>`);
    const m = openModal(`
      <h2>${esc(a.customerName)}</h2>
      <dl class="kv">
        <dt>Status</dt><dd>${chip(a.status)} <span class="src">· ${a.source === "online" ? "online rezervacija" : "dodato ručno"}</span></dd>
        <dt>Usluga</dt><dd>${esc(a.serviceName)} · <span style="color:var(--gold-hi)">${money(a.priceCents)}</span></dd>
        <dt>Datum</dt><dd>${esc(ES.fmtDate(a.date))}</dd>
        <dt>Vrijeme</dt><dd>${a.time} – ${a.endTime}</dd>
        <dt>Telefon</dt><dd><a href="tel:${esc(a.customerPhone)}">${esc(a.customerPhone)}</a> · <a href="https://wa.me/${esc(a.customerPhone.replace(/\D/g, ""))}" target="_blank" rel="noopener">WhatsApp</a> · <a href="viber://chat?number=${encodeURIComponent(a.customerPhone)}">Viber</a></dd>
        ${a.accountEmail ? `<dt>Nalog</dt><dd><a href="mailto:${esc(a.accountEmail)}">${esc(a.accountEmail)}</a></dd>` : ""}
        ${a.note ? `<dt>Napomena</dt><dd>${esc(a.note)}</dd>` : ""}
        ${a.notifications?.length ? `<dt>Obavještenja</dt><dd><span class="ntf-chips">${a.notifications.map(ntfChip).join("")}${a.notifications.some((n) => n.status !== "sent") ? `<button class="qbtn" data-a="notify">Pošalji ponovo</button>` : ""}</span>${a.notifications.filter((n) => n.lastError && n.status !== "sent").map((n) => `<span class="ntf-err">${NTF_CH[n.channel] || ""}: ${esc(n.lastError)}</span>`).join("")}</dd>` : ""}
        <dt>Broj</dt><dd class="dim">${esc(a.code)}</dd>
        <dt>Zakazano</dt><dd class="dim">${new Date(a.createdAt).toLocaleString("sr-Latn-ME", { timeZone: "Europe/Podgorica" })}</dd>
      </dl>
      <div class="mactions">
        <button class="link-btn left" data-a="delete" style="color:var(--danger)">Obriši</button>
        <button class="btn btn-sm" data-a="edit">Izmijeni</button>
        ${acts.join("")}
      </div>`);
    m.querySelectorAll("[data-a]").forEach((b) => b.addEventListener("click", async () => {
      const act = b.dataset.a;
      if (act === "edit") return apptForm(a);
      if (act === "pay") return payForm(a);
      if (act === "notify") {
        await busy(b, async () => {
          try {
            const r = await call(`/admin/appointments/${a.id}/notify`, { method: "POST", body: {} });
            const failed = r.notifications.filter((n) => n.status !== "sent");
            toast(failed.length ? "Neka obavještenja i dalje nisu poslata — pogledajte grešku." : "Obavještenja poslata.", failed.length > 0);
            a.notifications = r.notifications;
            apptDetail(a);
          } catch (e) { toast(e.message, true); }
        });
        return;
      }
      if (act === "delete") {
        if (!confirm("Trajno obrisati ovaj termin? (Za otkazivanje koristite 'Otkaži termin'.)")) return;
        await busy(b, async () => {
          try { await call(`/admin/appointments/${a.id}`, { method: "DELETE" }); toast("Termin obrisan."); closeModal(); refreshCurrent(); } catch (e) { toast(e.message, true); }
        });
        return;
      }
      if (act === "cancelled" && !confirm("Otkazati termin? Vrijeme će ponovo postati slobodno za zakazivanje.")) return;
      if (act === "no_show" && a.status === "completed" && !confirm("Označiti da mušterija nije došla? Zarada za ovaj termin neće se računati.")) return;
      await busy(b, () => setStatus(a, act));
    }));
  }

  async function setStatus(a, status, extra = {}) {
    try {
      await call(`/admin/appointments/${a.id}/status`, { method: "POST", body: { status, ...extra } });
      toast({ confirmed: "Termin potvrđen.", completed: "Termin završen — zarada evidentirana.", cancelled: "Termin otkazan.", no_show: "Označeno: nije došao." }[status] || "Sačuvano.");
      closeModal();
      refreshCurrent();
    } catch (e) { toast(e.message, true); }
  }

  function payForm(a) {
    const m = openModal(`
      <h2>Naplata termina</h2>
      <p class="muted" style="margin-top:-.6rem">${esc(a.customerName)} · ${esc(a.serviceName)} · ${a.time}</p>
      <form class="fgrid" id="payF">
        <div class="field"><label>Naplaćeni iznos (${esc(ES.currency)})</label><input class="input" name="amount" inputmode="decimal" value="${(a.priceCents / 100).toString().replace(".", ",")}" required /></div>
        <div class="field"><label>Način plaćanja</label><select class="input" name="method">${Object.entries(METHOD).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></div>
        <div class="full mactions"><button type="button" class="btn btn-sm" id="payCancel">Odustani</button><button class="btn btn--solid btn-sm" type="submit">Završi i evidentiraj zaradu</button></div>
      </form>`);
    m.querySelector("#payCancel").addEventListener("click", closeModal);
    m.querySelector("#payF").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      await busy(e.submitter || e.target.querySelector("[type=submit]"), () => setStatus(a, "completed", { amount: f.get("amount"), method: f.get("method") }));
    });
    setTimeout(() => m.querySelector("[name=amount]").select(), 50);
  }

  /* ---------- new / edit appointment ---------- */
  function apptForm(a, preset = {}) {
    const svcs = S.services;
    if (!svcs.length) { toast("Prvo dodajte bar jednu uslugu u podešavanjima.", true); return; }
    const svc0 = a ? svcs.find((s) => s.id === a.serviceId) : svcs.find((s) => s.active) || svcs[0];
    const v = {
      serviceId: a?.serviceId ?? svc0.id,
      date: a?.date ?? preset.date ?? S.today,
      time: a?.time ?? "",
      durationMin: a ? a.endMin - a.startMin : svc0.durationMin,
      price: a ? a.priceCents / 100 : svc0.priceCents / 100,
      name: a?.customerName ?? preset.name ?? "",
      phone: a?.customerPhone ?? preset.phone ?? "",
      note: a?.note ?? "",
      status: a?.status ?? "confirmed",
    };
    const svcOptions = svcs.map((s) => `<option value="${s.id}" ${s.id === v.serviceId ? "selected" : ""}>${esc(s.name)}${s.active ? "" : " (neaktivna)"} — ${money(s.priceCents)}</option>`).join("") +
      (a && !svcs.some((s) => s.id === a.serviceId) ? `<option value="" selected disabled>${esc(a.serviceName)} (obrisana usluga)</option>` : "");
    const m = openModal(`
      <h2>${a ? "Izmjena termina" : "Novi termin"}</h2>
      <form class="fgrid" id="apF" novalidate>
        <div class="field full"><label>Usluga</label><select class="input" name="serviceId" required>${svcOptions}</select></div>
        <div class="field"><label>Datum</label><input class="input" type="date" name="date" value="${v.date}" required /></div>
        <div class="field"><label>Vrijeme početka</label><input class="input" type="time" name="time" step="300" value="${v.time}" required /></div>
        <div class="field full"><label>Slobodni termini za taj dan</label><div class="slot-pick" id="slotPick"><span class="dim" style="font-size:.85rem">Učitavanje…</span></div></div>
        <div class="field"><label>Trajanje (min)</label><input class="input" type="number" name="durationMin" min="5" max="600" step="5" value="${v.durationMin}" /></div>
        <div class="field"><label>Cijena (${esc(ES.currency)})</label><input class="input" name="price" inputmode="decimal" value="${String(v.price).replace(".", ",")}" /></div>
        <div class="field"><label>Ime i prezime</label><input class="input" name="name" value="${esc(v.name)}" required maxlength="80" /></div>
        <div class="field"><label>Telefon</label><input class="input" type="tel" name="phone" value="${esc(v.phone)}" required maxlength="25" /></div>
        ${a ? "" : `<div class="field full"><label>Status</label><select class="input" name="status">${["confirmed", "completed"].map((s) => `<option value="${s}" ${s === v.status ? "selected" : ""}>${STATUS[s]}</option>`).join("")}</select></div>`}
        <div class="field full"><label>Napomena</label><textarea class="input" name="note" rows="2" maxlength="500">${esc(v.note)}</textarea></div>
        <div class="full" id="apMsg"></div>
        <div class="full mactions"><button type="button" class="btn btn-sm" id="apCancel">Odustani</button><button class="btn btn--solid btn-sm" type="submit">${a ? "Sačuvaj izmjene" : "Dodaj termin"}</button></div>
      </form>`);
    const f = m.querySelector("#apF");
    m.querySelector("#apCancel").addEventListener("click", () => (a ? apptDetail(a) : closeModal()));
    const refreshSlots = async () => {
      const sid = f.serviceId.value, date = f.date.value;
      const pick = m.querySelector("#slotPick");
      if (!sid || !date) { pick.innerHTML = ""; return; }
      try {
        const r = await call(`/admin/slots?serviceId=${sid}&date=${date}${a ? `&excludeId=${a.id}` : ""}`);
        if (!r.slots.length) { pick.innerHTML = `<span class="dim" style="font-size:.85rem">${r.reason ? esc(r.reason) : "Nema termina u radnom vremenu"} — možete ručno unijeti vrijeme.</span>`; return; }
        pick.innerHTML = r.slots.map((s) => `<button type="button" class="${s.available ? "free" : ""} ${s.time === f.time.value ? "on" : ""}" ${s.available ? "" : "disabled"} data-t="${s.time}">${s.time}</button>`).join("");
        pick.querySelectorAll("button.free").forEach((b) => b.addEventListener("click", () => {
          f.time.value = b.dataset.t;
          pick.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
        }));
      } catch (e) { pick.innerHTML = `<span class="dim">${esc(e.message)}</span>`; }
    };
    f.serviceId.addEventListener("change", () => {
      const s = svcs.find((x) => x.id === Number(f.serviceId.value));
      if (s) { f.durationMin.value = s.durationMin; f.price.value = String(s.priceCents / 100).replace(".", ","); }
      refreshSlots();
    });
    f.date.addEventListener("change", refreshSlots);
    refreshSlots();
    const submit = async (force) => {
      const fd = Object.fromEntries(new FormData(f));
      const msg = m.querySelector("#apMsg");
      msg.innerHTML = "";
      if (!fd.serviceId) { msg.innerHTML = `<div class="err-box">Izaberite uslugu.</div>`; return; }
      if (!fd.time) { msg.innerHTML = `<div class="err-box">Unesite vrijeme početka.</div>`; return; }
      const payload = { ...fd, serviceId: Number(fd.serviceId), durationMin: Number(fd.durationMin) || undefined, force };
      try {
        await call(a ? `/admin/appointments/${a.id}` : "/admin/appointments", { method: a ? "PATCH" : "POST", body: payload });
        toast(a ? "Termin izmijenjen." : "Termin dodat.");
        closeModal();
        refreshCurrent();
      } catch (e) {
        if (e.code === "outside_hours") {
          msg.innerHTML = `<div class="warn">${esc(e.message)}<div style="margin-top:.7rem"><button type="button" class="btn btn-sm" id="forceBtn">Da, ipak sačuvaj</button></div></div>`;
          msg.querySelector("#forceBtn").addEventListener("click", () => submit(true));
        } else msg.innerHTML = `<div class="err-box">${esc(e.message)}</div>`;
      }
    };
    f.addEventListener("submit", async (e) => { e.preventDefault(); await busy(f.querySelector("[type=submit]"), () => submit(false)); });
  }

  /* =============================== EARNINGS =============================== */
  const er = { preset: "month", from: null, to: null, rows: [] };
  $("eMethod").innerHTML += Object.entries(METHOD).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
  document.querySelectorAll("#erSeg button").forEach((b) => b.addEventListener("click", () => { er.preset = b.dataset.r; [er.from, er.to] = presetRange(er.preset); loadEarnings(); }));
  ["eFrom", "eTo"].forEach((id) => $(id).addEventListener("change", () => {
    if (!$("eFrom").value || !$("eTo").value) return;
    er.preset = null; er.from = $("eFrom").value; er.to = $("eTo").value;
    if (er.from > er.to) [er.from, er.to] = [er.to, er.from];
    loadEarnings();
  }));
  $("eMethod").addEventListener("change", renderEarnings);
  $("addEarning").addEventListener("click", () => earningForm(null));

  LOADERS.earnings = loadEarnings;
  async function loadEarnings() {
    if (!er.from) [er.from, er.to] = presetRange(er.preset);
    document.querySelectorAll("#erSeg button").forEach((b) => b.classList.toggle("on", b.dataset.r === er.preset));
    $("eFrom").value = er.preset === "all" ? "" : er.from; $("eTo").value = er.preset === "all" ? "" : er.to;
    try {
      const r = await call(`/admin/earnings?from=${er.from}&to=${er.to}`);
      er.rows = r.earnings;
      renderEarnings();
    } catch (e) { toast(e.message, true); }
  }
  function renderEarnings() {
    const mf = $("eMethod").value;
    const rows = mf ? er.rows.filter((r) => r.method === mf) : er.rows;
    const total = rows.reduce((s, r) => s + r.amountCents, 0);
    const byM = Object.keys(METHOD).map((k) => [k, rows.filter((r) => r.method === k).reduce((s, r) => s + r.amountCents, 0)]).filter(([, v]) => v);
    $("erTiles").innerHTML = `<div class="tile hl"><small>Ukupno</small><div class="v">${money(total)}</div><div class="m"><span><b>${rows.length}</b> uplata</span></div></div>` +
      byM.map(([k, v]) => `<div class="tile"><small>${METHOD[k]}</small><div class="v">${money(v)}</div><div class="m"><span>${total ? Math.round((v / total) * 100) : 0}%</span></div></div>`).join("");
    $("erTable").innerHTML = rows.length ? `
      <thead><tr><th>Datum</th><th>Opis</th><th>Mušterija</th><th>Plaćanje</th><th class="num">Iznos</th><th></th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td class="nowrap">${ES.fmtShort(r.date)}${r.date.slice(0, 4)}${r.time ? `<span class="dim"> · ${r.time}</span>` : ""}</td>
        <td>${esc(r.description || "—")}${r.appointmentId ? ' <span class="src">· termin</span>' : ' <span class="src">· ručno</span>'}</td>
        <td class="muted">${esc(r.customerName || "—")}</td>
        <td class="nowrap">${METHOD[r.method] || r.method}</td>
        <td class="num" style="color:var(--gold-hi)">${money(r.amountCents)}</td>
        <td class="num"><button class="qbtn" data-e="${r.id}">Izmijeni</button></td>
      </tr>`).join("")}</tbody>
      <tfoot><tr><td colspan="4">Ukupno</td><td class="num">${money(total)}</td><td></td></tr></tfoot>`
      : `<tbody><tr><td><div class="empty" style="border:0">Nema evidentirane zarade za izabrani period.</div></td></tr></tbody>`;
    $("erTable").querySelectorAll("[data-e]").forEach((b) => b.addEventListener("click", () => earningForm(er.rows.find((r) => r.id === Number(b.dataset.e)))));
  }
  function earningForm(r) {
    const m = openModal(`
      <h2>${r ? "Izmjena zarade" : "Dodaj zaradu"}</h2>
      ${r?.appointmentId ? `<p class="muted" style="margin-top:-.6rem">Vezano za termin${r.customerName ? ": " + esc(r.customerName) : ""}.</p>` : ""}
      <form class="fgrid" id="erF">
        <div class="field"><label>Datum</label><input class="input" type="date" name="date" value="${r?.date ?? S.today}" required /></div>
        <div class="field"><label>Iznos (${esc(ES.currency)})</label><input class="input" name="amount" inputmode="decimal" value="${r ? String(r.amountCents / 100).replace(".", ",") : ""}" required placeholder="0,00" /></div>
        <div class="field"><label>Način plaćanja</label><select class="input" name="method">${Object.entries(METHOD).map(([k, v]) => `<option value="${k}" ${r?.method === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
        <div class="field"><label>Opis</label><input class="input" name="description" maxlength="200" value="${esc(r?.description ?? "")}" placeholder="npr. Prodaja pomade" list="svcNames" /></div>
        <datalist id="svcNames">${S.services.map((s) => `<option value="${esc(s.name)}">`).join("")}</datalist>
        <div class="full" id="erMsg"></div>
        <div class="full mactions">${r ? '<button type="button" class="link-btn left" id="erDel" style="color:var(--danger)">Obriši</button>' : ""}<button type="button" class="btn btn-sm" id="erCancel">Odustani</button><button class="btn btn--solid btn-sm" type="submit">Sačuvaj</button></div>
      </form>`);
    const f = m.querySelector("#erF");
    m.querySelector("#erCancel").addEventListener("click", closeModal);
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      await busy(f.querySelector("[type=submit]"), async () => {
        try {
          await call(r ? `/admin/earnings/${r.id}` : "/admin/earnings", { method: r ? "PATCH" : "POST", body: Object.fromEntries(new FormData(f)) });
          toast("Zarada sačuvana."); closeModal(); loadEarnings();
        } catch (err) { m.querySelector("#erMsg").innerHTML = `<div class="err-box">${esc(err.message)}</div>`; }
      });
    });
    m.querySelector("#erDel")?.addEventListener("click", async () => {
      if (!confirm(r.appointmentId ? "Obrisati ovaj zapis o zaradi? Termin ostaje u rasporedu." : "Obrisati ovaj zapis o zaradi?")) return;
      try { await call(`/admin/earnings/${r.id}`, { method: "DELETE" }); toast("Zapis obrisan."); closeModal(); loadEarnings(); } catch (err) { toast(err.message, true); }
    });
  }

  /* =============================== CUSTOMERS =============================== */
  let cuT;
  $("cuSearch").addEventListener("input", () => { clearTimeout(cuT); cuT = setTimeout(loadCustomers, 250); });
  LOADERS.customers = loadCustomers;
  async function loadCustomers() {
    try {
      const r = await call(`/admin/customers?q=${encodeURIComponent($("cuSearch").value.trim())}`);
      $("cuCount").textContent = `${r.customers.length} ${r.customers.length === 1 ? "mušterija" : "mušterija"}`;
      $("cuTable").innerHTML = r.customers.length ? `
        <thead><tr><th>Ime i prezime</th><th>Telefon</th><th class="num">Rezervacije</th><th class="num">Dolazaka</th><th class="num">Otkazano</th><th class="num">Potrošeno</th><th>Zadnja posjeta</th><th>Sljedeći termin</th></tr></thead>
        <tbody>${r.customers.map((c) => `<tr class="click" data-c="${c.id}">
          <td>${esc(c.name)}</td><td class="nowrap">${tel(c.phone)}</td>
          <td class="num">${c.bookings}</td><td class="num">${c.completed}</td><td class="num dim">${c.cancelled || ""}</td>
          <td class="num" style="color:var(--gold-hi)">${money(c.spentCents)}</td>
          <td class="nowrap muted">${c.lastVisit ? ES.fmtShort(c.lastVisit) + c.lastVisit.slice(0, 4) : "—"}</td>
          <td class="nowrap">${c.nextVisit ? ES.fmtShort(c.nextVisit) + c.nextVisit.slice(0, 4) : "—"}</td>
        </tr>`).join("")}</tbody>`
        : `<tbody><tr><td><div class="empty" style="border:0">${$("cuSearch").value ? "Nema rezultata pretrage." : "Još nema mušterija. Pojaviće se ovdje nakon prve rezervacije."}</div></td></tr></tbody>`;
      $("cuTable").querySelectorAll("[data-c]").forEach((tr) => tr.addEventListener("click", () => customerDetail(Number(tr.dataset.c))));
    } catch (e) { toast(e.message, true); }
  }
  async function customerDetail(id) {
    let r;
    try { r = await call(`/admin/customers/${id}`); } catch (e) { return toast(e.message, true); }
    const c = r.customer;
    const m = openModal(`
      <h2>${esc(c.name)}</h2>
      <dl class="kv"><dt>Telefon</dt><dd><a href="tel:${esc(c.phone)}">${esc(c.phone)}</a></dd><dt>Mušterija od</dt><dd>${ES.fmtDate(c.createdAt.slice(0, 10), false)}</dd></dl>
      <form id="cuF" class="fgrid" style="margin-top:1.2rem">
        <div class="field"><label>Ime</label><input class="input" name="name" value="${esc(c.name)}" maxlength="80" /></div>
        <div class="field full"><label>Bilješka (samo za vas)</label><textarea class="input" name="note" rows="2" maxlength="1000" placeholder="npr. Voli kratko sa strane, 2 mm">${esc(c.note)}</textarea></div>
        <div class="full mactions" style="margin-top:0"><button class="btn btn-sm" type="button" id="cuNew">+ Novi termin</button><button class="btn btn--solid btn-sm" type="submit">Sačuvaj</button></div>
      </form>
      <div class="day-sep">Istorija rezervacija<span>${r.appointments.length}</span></div>
      <div class="table-wrap"><table class="t"><tbody>${r.appointments.map((a) => `<tr class="click" data-id="${a.id}"><td class="nowrap">${ES.fmtShort(a.date)}${a.date.slice(0, 4)} · ${a.time}</td><td>${esc(a.serviceName)}</td><td>${chip(a.status)}</td><td class="num">${money(a.priceCents)}</td></tr>`).join("") || '<tr><td class="dim">Nema rezervacija.</td></tr>'}</tbody></table></div>`);
    m.querySelector("#cuF").addEventListener("submit", async (e) => {
      e.preventDefault();
      try { await call(`/admin/customers/${id}`, { method: "PATCH", body: Object.fromEntries(new FormData(e.target)) }); toast("Sačuvano."); loadCustomers(); } catch (err) { toast(err.message, true); }
    });
    m.querySelector("#cuNew").addEventListener("click", () => apptForm(null, { name: c.name, phone: c.phone, date: S.today }));
    m.querySelectorAll("tr[data-id]").forEach((tr) => tr.addEventListener("click", () => apptDetail(r.appointments.find((a) => a.id === Number(tr.dataset.id)))));
  }

  /* =============================== SETTINGS =============================== */
  document.querySelectorAll("#setNav button").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("#setNav button").forEach((x) => x.classList.toggle("on", x === b));
    document.querySelectorAll(".spane").forEach((p) => p.classList.toggle("on", p.id === "p-" + b.dataset.p));
    if (b.dataset.p === "blocks") loadBlocks();
    if (b.dataset.p === "notify") loadNotify();
  }));
  LOADERS.settings = async () => {
    try { await loadBase(); } catch (e) { return toast(e.message, true); }
    renderServicesSettings();
    renderHours();
    fillForm($("shopForm"), S.settings.shop);
    fillForm($("bookingForm"), S.settings.booking);
    if ($("p-blocks").classList.contains("on")) loadBlocks();
    if ($("p-notify").classList.contains("on")) loadNotify();
  };

  // Notifications
  $("ntfReload").addEventListener("click", () => loadNotify());
  async function loadNotify() {
    let r;
    try { r = await call("/admin/notifications"); } catch (e) { return toast(e.message, true); }
    const { email: em, whatsapp: wa } = r.config;
    const state = (ok) => `<span class="chip ${ok ? "completed" : "cancelled"}">${ok ? "Povezano" : "Nije podešeno"}</span>`;
    $("ntfCfg").innerHTML = `<div class="ntf-cfg">
      <div class="box">
        <h4>Email · Resend ${state(em.configured)}</h4>
        <p>API ključ: <b>${em.hasApiKey ? "sačuvan" : "nedostaje (RESEND_API_KEY)"}</b></p>
        <p>Prima: <b>${em.to.length ? em.to.map(esc).join(", ") : "nije podešeno (BOOKING_NOTIFY_EMAIL)"}</b></p>
        <p>Šalje: <b>${esc(em.from)}</b>${em.testSender ? '<br><span class="dim">Testna adresa Resend-a — šalje samo na email vašeg Resend naloga. Za produkciju verifikujte domen i podesite RESEND_FROM_EMAIL.</span>' : ""}</p>
        <div class="mactions"><button class="btn btn-sm" data-test="email" ${em.configured ? "" : "disabled"}>Pošalji test email</button></div>
      </div>
      <div class="box">
        <h4>WhatsApp Cloud API ${state(wa.configured)}</h4>
        <p>Pristupni token: <b>${wa.hasToken ? "sačuvan" : "nedostaje (WHATSAPP_ACCESS_TOKEN)"}</b></p>
        <p>Phone Number ID: <b>${wa.hasPhoneNumberId ? "sačuvan" : "nedostaje (WHATSAPP_PHONE_NUMBER_ID)"}</b></p>
        <p>Prima: <b>${wa.to ? esc(wa.to) : "nije podešeno (WHATSAPP_NOTIFY_TO)"}</b></p>
        <p>Način: <b>${wa.mode === "template" ? `šablon „${esc(wa.template)}“ (${esc(wa.lang)})` : "obična poruka"}</b>${wa.mode === "text" ? '<br><span class="dim">Obična poruka stiže samo ako ste u posljednja 24 h pisali biznis broju. Za pouzdano slanje podesite odobreni šablon (WHATSAPP_TEMPLATE_NAME).</span>' : ""}</p>
        <div class="mactions"><button class="btn btn-sm" data-test="whatsapp" ${wa.configured ? "" : "disabled"}>Pošalji test WhatsApp</button></div>
      </div>
    </div>`;
    $("ntfCfg").querySelectorAll("[data-test]").forEach((b) => b.addEventListener("click", () => busy(b, async () => {
      try { await call("/admin/notifications/test", { method: "POST", body: { channel: b.dataset.test } }); toast("Testna poruka poslata."); }
      catch (e) { toast(e.message, true, 9000); }
    })));
    $("ntfLog").innerHTML = r.recent.length
      ? `<thead><tr><th>Rezervacija</th><th>Termin</th><th>Kanal</th><th>Status</th><th>Detalji</th></tr></thead><tbody>${r.recent.map((n) => `<tr>
          <td class="nowrap">${esc(n.customerName)}</td>
          <td class="nowrap">${ES.fmtShort(n.date)} · ${n.time}</td>
          <td>${NTF_CH[n.channel] || esc(n.channel)}</td>
          <td>${ntfChip(n)}</td>
          <td class="dim" style="font-size:.8rem">${n.status === "sent" && n.sentAt ? new Date(n.sentAt).toLocaleString("sr-Latn-ME", { timeZone: "Europe/Podgorica" }) : esc(n.lastError || (n.attempts ? `pokušaja: ${n.attempts}` : ""))}</td>
        </tr>`).join("")}</tbody>`
      : '<tbody><tr><td class="dim">Još nema obavještenja. Pojaviće se nakon prve online rezervacije.</td></tr></tbody>';
  }
  function fillForm(f, obj) { Object.entries(obj).forEach(([k, v]) => { if (f.elements[k]) f.elements[k].value = v ?? ""; }); }

  function svcRow(s) {
    return `<div class="svc-row ${s.active === false ? "inactive" : ""}" data-sid="${s.id ?? "new"}">
      <div data-l="Naziv"><input class="input" name="name" value="${esc(s.name ?? "")}" placeholder="Naziv usluge" maxlength="80" /></div>
      <div class="desc" data-l="Opis"><input class="input" name="description" value="${esc(s.description ?? "")}" placeholder="Kratak opis" maxlength="300" /></div>
      <div data-l="Cijena (${esc(ES.currency)})"><input class="input" name="price" inputmode="decimal" value="${s.priceCents != null ? String(s.priceCents / 100).replace(".", ",") : ""}" placeholder="0" /></div>
      <div data-l="Trajanje (min)"><input class="input" name="durationMin" type="number" min="5" max="600" step="5" value="${s.durationMin ?? 30}" /></div>
      <div data-l="Redoslijed"><input class="input" name="sortOrder" type="number" min="0" max="9999" value="${s.sortOrder ?? ""}" /></div>
      <div class="acts">
        <label class="chk" title="Prikazuje se na sajtu i za online zakazivanje"><input type="checkbox" name="active" ${s.active === false ? "" : "checked"} /> Aktivna</label>
        <button class="qbtn" data-save>Sačuvaj</button>
        <button class="qbtn no" data-del title="Ukloni uslugu">✕</button>
      </div>
    </div>`;
  }
  function renderServicesSettings() {
    $("svcRows").innerHTML = `<div class="svc-row head"><span>Naziv</span><span>Opis</span><span>Cijena</span><span>Trajanje (min)</span><span>Red.</span><span></span></div>` +
      (S.services.length ? S.services.map(svcRow).join("") : '<div class="empty">Nema usluga. Dodajte prvu uslugu.</div>');
    bindSvcRows();
  }
  function bindSvcRows() {
    $("svcRows").querySelectorAll(".svc-row[data-sid]").forEach((row) => {
      if (row._bound) return;
      row._bound = true;
      const sid = row.dataset.sid;
      const save = row.querySelector("[data-save]");
      row.querySelectorAll("input").forEach((i) => i.addEventListener("input", () => { save.classList.add("ok"); save.style.borderColor = "var(--gold)"; }));
      row.querySelector("[name=active]").addEventListener("change", () => save.click());
      save.addEventListener("click", async () => {
        const g = (n) => row.querySelector(`[name=${n}]`);
        const body = { name: g("name").value, description: g("description").value, price: g("price").value, durationMin: Number(g("durationMin").value), active: g("active").checked };
        if (g("sortOrder").value !== "") body.sortOrder = Number(g("sortOrder").value);
        await busy(save, async () => {
          try {
            await call(sid === "new" ? "/admin/services" : `/admin/services/${sid}`, { method: sid === "new" ? "POST" : "PATCH", body });
            toast("Usluga sačuvana.");
            await loadBase();
            renderServicesSettings();
          } catch (e) { toast(e.message, true); }
        });
      });
      row.querySelector("[data-del]").addEventListener("click", async () => {
        if (sid === "new") { row.remove(); return; }
        if (!confirm("Ukloniti ovu uslugu? Postojeći termini ostaju sačuvani. (Ako je samo privremeno ne nudite, isključite 'Aktivna'.)")) return;
        try { await call(`/admin/services/${sid}`, { method: "DELETE" }); toast("Usluga uklonjena."); await loadBase(); renderServicesSettings(); } catch (e) { toast(e.message, true); }
      });
    });
  }
  $("addSvc").addEventListener("click", () => {
    const head = $("svcRows").querySelector(".head");
    $("svcRows").querySelector(".empty")?.remove();
    head.insertAdjacentHTML("afterend", svcRow({ durationMin: 30 }));
    bindSvcRows();
    $("svcRows").querySelector('[data-sid="new"] [name=name]').focus();
  });

  function renderHours() {
    const h = S.settings.hours;
    $("hoursRows").innerHTML = `<div class="hours-row head"><span>Dan</span><span>Radi</span><span>Od</span><span>Do</span><span>Pauza od</span><span>Pauza do</span></div>` +
      [1, 2, 3, 4, 5, 6, 0].map((d) => {
        const x = h[d];
        return `<div class="hours-row ${x.closed ? "off" : ""}" data-d="${d}">
          <b style="font-weight:400">${DAYS[d]}</b>
          <label class="chk"><input type="checkbox" name="open" ${x.closed ? "" : "checked"} /> ${x.closed ? "Ne radi" : "Radi"}</label>
          <div data-l="Od"><input class="input" type="time" name="openT" value="${x.open}" step="300" /></div>
          <div data-l="Do"><input class="input" type="time" name="closeT" value="${x.close}" step="300" /></div>
          <div data-l="Pauza od"><input class="input" type="time" name="bs" value="${x.breakStart || ""}" step="300" /></div>
          <div data-l="Pauza do"><input class="input" type="time" name="be" value="${x.breakEnd || ""}" step="300" /></div>
        </div>`;
      }).join("");
    $("hoursRows").querySelectorAll("[name=open]").forEach((c) => c.addEventListener("change", () => {
      const row = c.closest(".hours-row");
      row.classList.toggle("off", !c.checked);
      c.parentElement.lastChild.textContent = c.checked ? " Radi" : " Ne radi";
    }));
  }
  $("saveHours").addEventListener("click", async (e) => {
    const out = {};
    $("hoursRows").querySelectorAll("[data-d]").forEach((r) => {
      const g = (n) => r.querySelector(`[name=${n}]`);
      out[r.dataset.d] = { closed: !g("open").checked, open: g("openT").value, close: g("closeT").value, breakStart: g("bs").value, breakEnd: g("be").value };
    });
    await busy(e.currentTarget, async () => {
      try { S.settings = await call("/admin/settings/hours", { method: "PUT", body: out }); toast("Radno vrijeme sačuvano."); renderHours(); } catch (err) { toast(err.message, true); }
    });
  });

  [["shopForm", "shop", "Podaci o salonu sačuvani."], ["bookingForm", "booking", "Pravila zakazivanja sačuvana."]].forEach(([id, key, msg]) => {
    $(id).addEventListener("submit", async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      if (key === "booking") Object.keys(body).forEach((k) => (body[k] = Number(body[k])));
      await busy(e.target.querySelector("[type=submit]"), async () => {
        try { S.settings = await call(`/admin/settings/${key}`, { method: "PUT", body }); ES.currency = S.settings.shop.currency || "€"; toast(msg); } catch (err) { toast(err.message, true); }
      });
    });
  });

  // Blocks
  const bf = $("blkForm");
  const syncAllDay = () => bf.querySelectorAll(".blk-time").forEach((x) => (x.style.display = bf.allDay.checked ? "none" : ""));
  bf.allDay.addEventListener("change", syncAllDay);
  syncAllDay();
  $("blkAll").addEventListener("change", loadBlocks);
  async function loadBlocks() {
    try {
      const r = await call(`/admin/blocks${$("blkAll").checked ? "?all=1" : ""}`);
      $("blkList").innerHTML = r.blocks.length ? r.blocks.map((b) => `
        <div class="block-item"><div>
          <b>${b.startDate === b.endDate ? esc(ES.fmtDate(b.startDate)) : `${esc(ES.fmtDate(b.startDate, false))} – ${esc(ES.fmtDate(b.endDate, false))}`}</b>
          <span>${b.startTime ? `${b.startTime} – ${b.endTime}` : "Cijeli dan"}${b.reason ? " · " + esc(b.reason) : ""}</span>
        </div><button class="qbtn no" data-b="${b.id}">Ukloni</button></div>`).join("")
        : '<div class="empty" style="padding:1.5rem">Nema blokiranih datuma.</div>';
      $("blkList").querySelectorAll("[data-b]").forEach((x) => x.addEventListener("click", async () => {
        try { await call(`/admin/blocks/${x.dataset.b}`, { method: "DELETE" }); toast("Blokada uklonjena."); loadBlocks(); } catch (e) { toast(e.message, true); }
      }));
    } catch (e) { toast(e.message, true); }
  }
  bf.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(bf));
    const body = { startDate: fd.startDate, endDate: fd.endDate || fd.startDate, reason: fd.reason };
    if (!bf.allDay.checked) { body.startTime = fd.startTime; body.endTime = fd.endTime; }
    await busy(bf.querySelector("[type=submit]"), async () => {
      try { await call("/admin/blocks", { method: "POST", body }); toast("Period blokiran — termini više nisu dostupni za zakazivanje."); bf.reset(); syncAllDay(); loadBlocks(); } catch (err) { toast(err.message, true); }
    });
  });

  boot();
})();
