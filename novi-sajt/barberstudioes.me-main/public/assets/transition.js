/* Page transitions — on every page the same 3D barber chair turns 360° around its upright axis,
   then the next page opens. The 3D chair loads in the background and only draws while turning. */
(function () {
  var root = document.documentElement;
  var KEY = "bse-pt";
  var SPIN_MS = 1150;
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var LABELS = { "/": "Početna", "/zakazi/": "Zakaži termin", "/nalog/": "Moj nalog", "/otkazi/": "Otkaži termin" };

  // Arrival overlay (set up by the inline head script) clears itself via CSS; tidy up afterwards.
  if (root.classList.contains("pt-in")) {
    setTimeout(function () { root.classList.remove("pt-in"); root.style.removeProperty("--pt-poster"); }, 1300);
  }

  var overlay, stage, label, chair = null, poster = null, mounting = null, busy = false, guard = 0;
  var ric = window.requestIdleCallback || function (f) { return setTimeout(f, 1); };

  function build() {
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.className = "pt";
    overlay.setAttribute("aria-hidden", "true");
    overlay.innerHTML = '<div class="pt__stage"></div><div class="pt__brand"><span>BARBER STUDIO ES</span><span class="pt__line"><i></i></span><span class="pt__to"></span></div>';
    document.body.appendChild(overlay);
    stage = overlay.firstChild;
    label = overlay.querySelector(".pt__to");
  }

  function prepare() {
    if (mounting || reduced) return mounting || Promise.resolve(null);
    build();
    mounting = import("/assets/chair3d.js").then(function (m) {
      var c = m.mount(stage);
      return c.ready.then(function (ok) {
        if (ok) {
          // The turn ends in the same pose it starts in, so the still image for the next page
          // can be taken now, while idle — the click itself never waits for it.
          ric(function () { if (!busy) poster = c.poster(); }, { timeout: 3000 });
          return (chair = c);
        }
        c.dispose();
        return null;
      });
    }).catch(function () { return null; });
    return mounting;
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function reset() {
    clearTimeout(guard);
    busy = false;
    if (overlay) overlay.classList.remove("is-on", "is-spin", "is-out");
  }

  function target(a, e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
    if ((a.target && a.target !== "_self") || a.hasAttribute("download") || a.hasAttribute("data-no-pt")) return null;
    var url;
    try { url = new URL(a.href, location.href); } catch (err) { return null; }
    if (url.origin !== location.origin || /^\/(api|admin|\.netlify)(\/|$)/.test(url.pathname)) return null;
    if (url.pathname === location.pathname && url.search === location.search) {
      // a section on this page (e.g. Cjenovnik): turn the chair, then jump there
      var id = url.hash ? decodeURIComponent(url.hash.slice(1)) : "";
      var el = id && document.getElementById(id);
      return el ? { url: url, section: el } : null;
    }
    return { url: url, section: null };
  }

  function text(a, t) {
    if (!t.section) return LABELS[t.url.pathname] || "";
    return (a.textContent || "").replace(/[→←↗]/g, "").trim().slice(0, 40);
  }

  function go(a, t) {
    busy = true;
    build();
    label.textContent = text(a, t);
    if (!t.section) {
      var pf = document.createElement("link"); // fetch the next page while the chair turns
      pf.rel = "prefetch"; pf.href = t.url.href;
      document.head.appendChild(pf);
    }
    overlay.classList.remove("is-out");
    void overlay.offsetWidth;
    overlay.classList.add("is-on");

    var ready = reduced ? Promise.resolve(null) : Promise.race([prepare(), wait(800).then(function () { return chair; })]);
    ready.then(function (c) {
      var ms = reduced ? 220 : c ? SPIN_MS : 700;
      overlay.style.setProperty("--pt-dur", ms + "ms");
      overlay.classList.add("is-spin");
      // slow devices: never hold the visitor longer than the turn plus a short margin
      return Promise.race([c ? c.spin(ms) : wait(ms), wait(ms + 350)]).then(function () { return c; });
    }).then(function (c) {
      if (t.section) {
        root.style.scrollBehavior = "auto";
        t.section.scrollIntoView();
        root.style.scrollBehavior = "";
        try { history.pushState(null, "", t.url.hash); } catch (err) {}
        overlay.classList.add("is-out");
        setTimeout(reset, 600);
        return;
      }
      try { sessionStorage.setItem(KEY, JSON.stringify({ t: Date.now(), p: c ? poster : null })); }
      catch (err) { try { sessionStorage.setItem(KEY, JSON.stringify({ t: Date.now() })); } catch (e2) {} }
      guard = setTimeout(reset, 5000); // navigation was cancelled — never leave the overlay up
      location.href = t.url.href;
    });
  }

  document.addEventListener("click", function (e) {
    if (busy) { if (e.target.closest && e.target.closest("a[href]")) e.preventDefault(); return; }
    var a = e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    var t = target(a, e);
    if (!t) return;
    e.preventDefault();
    go(a, t);
  });

  // Back/forward cache: the page comes back exactly as it was left, so drop the overlay
  window.addEventListener("pageshow", function (e) { if (e.persisted) reset(); });

  // Warm up the 3D chair once the page is idle (or as soon as a link is about to be used)
  function warm(e) {
    var a = e.target.closest && e.target.closest("a[href]");
    if (a) prepare();
  }
  document.addEventListener("pointerover", warm, { passive: true });
  document.addEventListener("touchstart", warm, { passive: true });
  document.addEventListener("focusin", warm);
  function idle() {
    if (root.classList.contains("is-loading")) return setTimeout(idle, 800); // intro is still up
    ric(prepare, { timeout: 4000 });
  }
  if (document.readyState === "complete") setTimeout(idle, 1200);
  else window.addEventListener("load", function () { setTimeout(idle, 1200); });
})();
