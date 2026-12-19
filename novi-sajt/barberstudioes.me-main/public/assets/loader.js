/* Intro loader: the CSS clipper shows instantly; the realistic 3D clipper fades in over it
   as soon as it is ready (shown once per visit). */
(function () {
  var root = document.documentElement;
  var el = document.getElementById("intro");
  if (!el || root.classList.contains("no-intro")) return;

  var SHOW_MS = 3200;   // minimum time on screen, so the clipper gets to turn
  var MIN_3D_MS = 2400; // once the 3D clipper appears, let it turn at least this long
  var MAX_MS = 8000;    // never block the site longer than this
  var start = Date.now();
  var stage = el.querySelector(".intro__stage");
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var scene = null, readyAt = 0, loaded = false, done = false, minPassed = false;

  try {
    import("/assets/clipper3d.js").then(function (m) {
      if (done) return;
      scene = m.mount(stage, { reducedMotion: reduced });
      return scene.ready.then(function (ok) {
        if (done) return;
        if (ok) readyAt = Date.now();
        else { scene.dispose(); scene = null; }
        maybeFinish();
      });
    }).catch(function () {});
  } catch (e) {}

  function maybeFinish() {
    if (done || !loaded || !minPassed) return;
    // 3D arrived: give it time to turn. Not there yet: keep the CSS clipper and finish now.
    var end = readyAt ? Math.max(start + SHOW_MS, readyAt + MIN_3D_MS) : Date.now();
    done = true;
    setTimeout(hide, Math.max(0, Math.min(end, start + MAX_MS) - Date.now()));
  }
  function hide() {
    done = true;
    el.classList.add("is-done");
    root.classList.remove("is-loading");
    try { sessionStorage.setItem("bse-intro", "1"); } catch (e) {}
    setTimeout(function () {
      if (scene) { scene.dispose(); scene = null; }
      el.remove();
    }, 800);
  }

  setTimeout(function () { minPassed = true; maybeFinish(); }, SHOW_MS);
  function onLoad() { loaded = true; maybeFinish(); }
  if (document.readyState === "complete") onLoad();
  else window.addEventListener("load", onLoad);
  setTimeout(function () { if (!el.classList.contains("is-done")) hide(); }, MAX_MS);
})();
