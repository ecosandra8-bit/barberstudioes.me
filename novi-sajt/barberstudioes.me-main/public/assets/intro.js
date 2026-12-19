/* Home-page intro: a cinematic 3D haircut (intro3d.js) that plays once per visit.
   The page loads normally underneath; SKIP INTRO (or Esc) opens it at any moment. */
(function () {
  var root = document.documentElement;
  var el = document.getElementById("intro");
  if (!el) return;
  if (root.classList.contains("no-intro")) { el.remove(); return; }

  var stage = el.querySelector(".intro__stage");
  var bar = el.querySelector(".intro__progress i");
  var LOAD_MAX = 9000; // if the 3D scene isn't ready by then, show the short logo version instead
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var saveData = navigator.connection && navigator.connection.saveData;
  var scene = null, done = false, short = false, timers = [];

  function later(f, ms) { timers.push(setTimeout(f, ms)); }
  function drop() { if (scene) { scene.dispose(); scene = null; } }

  function finish() {
    if (done) return;
    done = true;
    timers.forEach(clearTimeout);
    try { sessionStorage.setItem("bse-intro", "1"); } catch (e) {}
    el.classList.add("is-done");
    root.classList.remove("is-loading");
    document.removeEventListener("keydown", onKey);
    setTimeout(function () { drop(); el.remove(); }, 950);
  }
  function onKey(e) { if (e.key === "Escape") finish(); }

  // short version: the gold logo glows up, then the site opens
  function fallback() {
    if (done || short) return;
    short = true;
    drop();
    el.classList.add("is-fallback");
    later(finish, reduced ? 900 : 1900);
  }

  el.querySelector(".intro__skip").addEventListener("click", finish);
  document.addEventListener("keydown", onKey);

  if (reduced || saveData) { fallback(); return; }
  later(function () { if (!el.classList.contains("is-live")) fallback(); }, LOAD_MAX);

  import("/assets/intro3d.js").then(function (m) {
    if (done || short) return;
    scene = m.mount(stage);
    return scene.ready.then(function (ok) {
      if (done || short) { drop(); return; }
      if (!ok) { fallback(); return; }
      el.classList.add("is-live");
      var caption = false;
      scene.play(function (t, dur) {
        bar.style.transform = "scaleX(" + (t / dur).toFixed(4) + ")";
        if (!caption && t > dur - 1.8) { caption = true; el.classList.add("is-caption"); }
      }).then(finish);
    });
  }).catch(fallback);
})();
