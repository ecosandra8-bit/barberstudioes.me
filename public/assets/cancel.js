/* Otkazivanje termina od strane mušterije — BARBER STUDIO ES */
(function () {
  const { api, money, esc } = ES;
  ES.nav();
  const $ = (id) => document.getElementById(id);
  let creds = null;
  let shop = {};

  api("/public/info").then((i) => { shop = i.shop || {}; ES.currency = shop.currency || "€"; }).catch(() => {});

  const params = new URLSearchParams(location.search);
  if (params.get("kod")) $("fCode").value = params.get("kod");
  (params.get("kod") ? $("fPhone") : $("fCode")).focus({ preventScroll: true });

  function showErr(el, msg) { el.textContent = msg; el.hidden = !msg; }

  function callLine() {
    if (!shop.phone) return "";
    const tel = esc(shop.phone.replace(/[^\d+]/g, ""));
    return ` <a href="tel:${tel}" style="color:var(--gold-hi)">${esc(shop.phone)}</a>`;
  }

  function show(r, justCancelled) {
    const cancelled = r.status === "cancelled";
    $("ticket").innerHTML = `
      <span class="eyebrow">${cancelled ? "Termin otkazan" : "Vaš termin"}</span>
      <h2 style="margin-top:.8rem">${cancelled ? "Termin je otkazan" : `Zdravo, ${esc(r.name.split(" ")[0])}`}</h2>
      <div class="code"${cancelled ? ' style="text-decoration:line-through;opacity:.6"' : ""}>${esc(r.code)}</div>
      <dl>
        <dt>Usluga</dt><dd>${esc(r.serviceName)}</dd>
        <dt>Datum</dt><dd>${esc(ES.fmtDate(r.date))}</dd>
        <dt>Vrijeme</dt><dd>${esc(r.time)} – ${esc(r.endTime)} h</dd>
        <dt>Cijena</dt><dd>${money(r.priceCents)}</dd>
      </dl>
      <p class="note">${justCancelled
        ? "Hvala što ste nas obavijestili. Termin je oslobođen i može ga zakazati neko drugi."
        : !r.cancellable && !cancelled ? esc(r.reason) + (callLine() ? " Telefon:" + callLine() : "")
        : cancelled ? esc(r.reason)
        : "Ako otkažete, termin se odmah oslobađa za druge mušterije."}</p>`;
    const acts = [];
    if (r.cancellable) acts.push(`<button class="btn btn--solid" id="cancelBtn">Da, otkaži termin</button>`);
    if (cancelled) acts.push(`<a class="btn btn--solid" href="/zakazi/">Zakaži novi termin <span class="arrow">→</span></a>`);
    acts.push(`<button class="link-btn" id="backBtn">← ${r.cancellable ? "Ne, zadrži termin" : "Druga rezervacija"}</button>`);
    $("showActions").innerHTML = acts.join("");
    showErr($("alertShow"), "");
    $("pFind").classList.remove("active");
    $("pShow").classList.add("active");
    window.scrollTo({ top: 0, behavior: "smooth" });

    $("backBtn").onclick = () => {
      $("pShow").classList.remove("active");
      $("pFind").classList.add("active");
    };
    const cb = $("cancelBtn");
    if (cb) cb.onclick = async () => {
      cb.disabled = true;
      cb.textContent = "Otkazivanje…";
      try {
        const res = await api("/public/bookings/cancel", { method: "POST", body: creds });
        show(res, true);
      } catch (e) {
        cb.disabled = false;
        cb.textContent = "Da, otkaži termin";
        showErr($("alertShow"), e.message + (e.code === "not_cancellable" && callLine() ? " Telefon:" : ""));
        if (e.code === "not_cancellable" && callLine()) $("alertShow").insertAdjacentHTML("beforeend", callLine());
      }
    };
  }

  $("findForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    showErr($("alertFind"), "");
    const code = $("fCode").value.trim();
    const phone = $("fPhone").value.trim();
    if (!code || !phone) { showErr($("alertFind"), "Unesite broj rezervacije i broj telefona."); return; }
    const btn = $("findBtn");
    btn.disabled = true;
    try {
      creds = { code, phone };
      show(await api("/public/bookings/lookup", { method: "POST", body: creds }), false);
    } catch (err) {
      showErr($("alertFind"), err.message);
    } finally {
      btn.disabled = false;
    }
  });
})();
