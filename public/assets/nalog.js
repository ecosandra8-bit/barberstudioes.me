/* Nalog mušterije — prijava, registracija, moji termini — BARBER STUDIO ES */
(function () {
  const { api, money, esc } = ES;
  const A = window.ESAuth;
  ES.nav();
  const $ = (id) => document.getElementById(id);
  const PANELS = ["pLoading", "pAuth", "pForgot", "pNewPass", "pAccount"];
  const params = new URLSearchParams(location.search);
  let shop = {};

  // Gdje se vratiti nakon prijave (samo putanje na ovom sajtu).
  const safeNext = (v) => (v && /^\/[a-z0-9\-\/?=&%._]*$/i.test(v) && !v.startsWith("//") ? v : "");
  if (safeNext(params.get("next"))) try { localStorage.setItem("bse-next", safeNext(params.get("next"))); } catch (e) {}
  function takeNext() {
    let n = "";
    try { n = safeNext(localStorage.getItem("bse-next")); localStorage.removeItem("bse-next"); } catch (e) {}
    return n;
  }

  function show(id) {
    PANELS.forEach((p) => $(p).classList.toggle("active", p === id));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function msg(id, text) { const el = $(id); el.textContent = text || ""; el.hidden = !text; }
  function busy(btn, on, label) {
    if (on) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.textContent = label; }
    else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
  }
  const cleanName = (v) => v.trim().replace(/\s+/g, " ");
  const cleanPhone = (v) => v.replace(/[\s\-().\/]/g, "");
  const nameOk = (v) => v.length >= 3 && v.includes(" ");
  const phoneOk = (v) => /^(\+|00)?\d{6,15}$/.test(v);
  const emailOk = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  function fieldErr(input, el, text) { $(el).textContent = text || ""; $(input).classList.toggle("invalid", !!text); return !text; }

  if (!A) {
    show("pAuth");
    msg("alertAuth", "Prijava trenutno nije dostupna. Osvježite stranicu.");
    return;
  }

  api("/public/info").then((i) => { shop = i.shop || {}; ES.currency = shop.currency || "€"; }).catch(() => {});

  /* ---------- tabs ---------- */
  function tab(name) {
    document.querySelectorAll(".acc-tab").forEach((t) => {
      const on = t.dataset.tab === name;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", String(on));
    });
    $("loginForm").hidden = name !== "login";
    $("signupForm").hidden = name !== "signup";
    $("authTitle").innerHTML = name === "login" ? "Prijavite <em>se</em>" : "Napravite <em>nalog</em>";
    msg("alertAuth", "");
  }
  document.querySelectorAll(".acc-tab").forEach((t) => t.addEventListener("click", () => tab(t.dataset.tab)));
  document.querySelectorAll("[data-show]").forEach((b) => b.addEventListener("click", () => show(b.dataset.show)));

  /* ---------- prijava ---------- */
  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    msg("alertAuth", ""); msg("okAuth", "");
    const email = $("lEmail").value.trim();
    const pass = $("lPass").value;
    if (!emailOk(email) || !pass) return msg("alertAuth", "Unesite email i lozinku.");
    const btn = $("loginBtn");
    busy(btn, true, "Prijava…");
    try {
      await A.login(email, pass);
      $("lPass").value = "";
      await afterLogin();
    } catch (err) {
      msg("alertAuth", A.message(err));
    } finally { busy(btn, false); }
  });

  /* ---------- registracija ---------- */
  $("signupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    msg("alertAuth", ""); msg("okAuth", "");
    const name = cleanName($("sName").value);
    const phone = cleanPhone($("sPhone").value);
    const email = $("sEmail").value.trim();
    const pass = $("sPass").value;
    let ok = fieldErr("sName", "esName", nameOk(name) ? "" : "Unesite ime i prezime.");
    ok = fieldErr("sPhone", "esPhone", phoneOk(phone) ? "" : "Unesite ispravan broj telefona.") && ok;
    ok = fieldErr("sEmail", "esEmail", emailOk(email) ? "" : "Unesite ispravnu email adresu.") && ok;
    ok = fieldErr("sPass", "esPass", pass.length >= 8 ? "" : "Lozinka mora imati najmanje 8 znakova.") && ok;
    if (!ok) return;
    const btn = $("signupBtn");
    busy(btn, true, "Pravim nalog…");
    try {
      const user = await A.signup(email, pass, { full_name: name, phone: $("sPhone").value.trim() });
      if (user && user.emailVerified) {
        await afterLogin({ name, phone: $("sPhone").value.trim() });
      } else {
        tab("login");
        $("lEmail").value = email;
        msg("okAuth", `Nalog je napravljen. Poslali smo email na ${email} — kliknite na link u njemu da potvrdite nalog, pa se prijavite. Ako ga ne vidite, provjerite spam folder.`);
      }
      $("sPass").value = "";
    } catch (err) {
      msg("alertAuth", A.message(err));
    } finally { busy(btn, false); }
  });

  /* ---------- zaboravljena lozinka ---------- */
  $("forgotBtn").addEventListener("click", () => {
    $("fEmail").value = $("lEmail").value;
    msg("alertForgot", ""); msg("okForgot", "");
    show("pForgot");
  });
  $("forgotForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    msg("alertForgot", ""); msg("okForgot", "");
    const email = $("fEmail").value.trim();
    if (!emailOk(email)) return msg("alertForgot", "Unesite ispravnu email adresu.");
    const btn = $("forgotSend");
    busy(btn, true, "Šaljem…");
    try {
      await A.requestPasswordRecovery(email);
      msg("okForgot", "Ako postoji nalog sa ovom adresom, poslali smo vam link za novu lozinku. Provjerite inbox (i spam folder).");
    } catch (err) {
      if (err && err.status === 429) msg("okForgot", "Link je već poslan. Provjerite inbox ili pokušajte ponovo za nekoliko minuta.");
      else msg("alertForgot", A.message(err));
    } finally { busy(btn, false); }
  });
  $("newPassForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    msg("alertNewPass", "");
    const pass = $("nPass").value;
    if (pass.length < 8) return msg("alertNewPass", "Lozinka mora imati najmanje 8 znakova.");
    const btn = $("newPassBtn");
    busy(btn, true, "Čuvam…");
    try {
      await A.updateUser({ password: pass });
      $("nPass").value = "";
      await afterLogin();
      msg("okAccount", "Nova lozinka je sačuvana.");
    } catch (err) {
      msg("alertNewPass", A.message(err));
    } finally { busy(btn, false); }
  });

  /* ---------- moji termini ---------- */
  const STATUS = { pending: ["Zakazan", "ok"], confirmed: ["Potvrđen", "ok"], completed: ["Završen", ""], cancelled: ["Otkazan", "off"], no_show: ["Niste došli", "off"] };
  function item(a, upcoming) {
    const [label, cls] = STATUS[a.status] || [a.status, ""];
    const can = upcoming && a.cancellable;
    return `<div class="acc-item${upcoming ? " up" : ""}">
      <b>${esc(a.serviceName)}</b>
      <span class="when">${esc(ES.fmtDate(a.date))} · ${esc(a.time)} – ${esc(a.endTime)} h</span>
      <span class="meta">${esc(a.code)} · ${money(a.priceCents)}</span>
      <div class="side"><span class="st ${cls}">${esc(label)}</span>${can ? `<button class="btn" data-cancel="${esc(a.code)}">Otkaži</button>` : ""}</div>
      ${upcoming && !a.cancellable && a.reason && a.status !== "cancelled" ? `<span class="why">${esc(a.reason)}</span>` : ""}
    </div>`;
  }
  async function loadBookings() {
    try {
      const r = await api("/account/bookings", { auth: true });
      $("upcoming").innerHTML = r.upcoming.length
        ? r.upcoming.map((a) => item(a, true)).join("")
        : `<div class="slots-empty">Nemate zakazanih termina.<br/><a href="/zakazi/" style="color:var(--gold-hi)">Zakažite termin →</a></div>`;
      $("pastWrap").hidden = !r.past.length;
      $("past").innerHTML = r.past.map((a) => item(a, false)).join("");
      $("upcoming").querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", () => cancel(b)));
    } catch (e) {
      if (e.status === 401) return signedOut();
      $("upcoming").innerHTML = `<div class="slots-empty">${esc(e.message)}</div>`;
    }
  }
  async function cancel(btn) {
    const code = btn.dataset.cancel;
    if (!confirm(`Da li sigurno želite da otkažete termin ${code}? Termin se odmah oslobađa za druge mušterije.`)) return;
    msg("alertAccount", ""); msg("okAccount", "");
    busy(btn, true, "Otkazivanje…");
    try {
      await api("/account/bookings/cancel", { method: "POST", body: { code }, auth: true });
      msg("okAccount", "Termin je otkazan. Hvala što ste nas obavijestili.");
      await loadBookings();
    } catch (e) {
      busy(btn, false);
      const tel = shop.phone ? ` Telefon: ${shop.phone}` : "";
      msg("alertAccount", e.message + (e.code === "not_cancellable" ? tel : ""));
    }
  }

  /* ---------- podaci ---------- */
  $("profileForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    msg("alertAccount", ""); msg("okAccount", "");
    const name = cleanName($("pName").value);
    const phone = cleanPhone($("pPhone").value);
    let ok = fieldErr("pName", "epName", nameOk(name) ? "" : "Unesite ime i prezime.");
    ok = fieldErr("pPhone", "epPhone", phoneOk(phone) ? "" : "Unesite ispravan broj telefona.") && ok;
    if (!ok) return;
    const btn = $("profileBtn");
    busy(btn, true, "Čuvam…");
    try {
      const p = await api("/account/profile", { method: "PUT", body: { name, phone: $("pPhone").value.trim() }, auth: true });
      fillProfile(p);
      msg("okAccount", "Podaci su sačuvani.");
    } catch (err) {
      if (err.status === 401) return signedOut();
      msg("alertAccount", err.message);
    } finally { busy(btn, false); }
  });

  $("logoutBtn").addEventListener("click", async () => {
    try { await A.logout(); } catch (e) {}
    signedOut();
    msg("okAuth", "Odjavljeni ste.");
  });

  function fillProfile(p) {
    const first = (p.name || "").split(" ")[0];
    $("hello").innerHTML = first ? `Zdravo, <em>${esc(first)}</em>` : "Zdravo";
    $("accEmail").textContent = `Prijavljeni ste kao ${p.email}`;
    $("pName").value = p.name || "";
    $("pPhone").value = p.phone || "";
  }

  async function afterLogin(signupData) {
    let p;
    try {
      p = await api("/account/me", { auth: true });
      if (signupData && (!p.phone || !p.name)) p = await api("/account/profile", { method: "PUT", body: signupData, auth: true });
    } catch (e) {
      if (e.status === 401) return signedOut("Prijava nije uspjela. Pokušajte ponovo.");
      show("pAccount");
      msg("alertAccount", e.message);
      return;
    }
    const next = takeNext();
    if (next) { location.href = next; return; }
    fillProfile(p);
    show("pAccount");
    if (!p.phone) msg("alertAccount", "Dodajte broj telefona ispod — potreban je za zakazivanje.");
    loadBookings();
  }

  function signedOut(error) {
    show("pAuth");
    tab(params.get("registracija") !== null ? "signup" : "login");
    if (error) msg("alertAuth", error);
    if (safeNext(params.get("next")).startsWith("/zakazi/")) $("authHint").textContent = "Za zakazivanje termina potreban je nalog. Prijavite se ili napravite nalog za manje od minute.";
  }

  /* ---------- start ---------- */
  (async function init() {
    try {
      const cb = await A.handleAuthCallback();
      if (cb) {
        history.replaceState(null, "", location.pathname + location.search);
        if (cb.type === "recovery") { show("pNewPass"); return; }
        if (cb.type === "confirmation") {
          await afterLogin();
          msg("okAccount", "Email je potvrđen. Dobro došli!");
          return;
        }
      }
    } catch (err) {
      history.replaceState(null, "", location.pathname + location.search);
      signedOut("Link nije važeći ili je istekao. " + A.message(err));
      return;
    }
    const user = await A.ensureSession().catch(() => null);
    if (user) await afterLogin();
    else signedOut();
  })();
})();
