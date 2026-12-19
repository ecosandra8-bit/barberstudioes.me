/* GodFather hero — gold dust in the light, scroll parallax and a gentle mouse drift.
   Purely visual: nothing here touches booking, accounts or data. */
(function () {
  var hero = document.querySelector(".hero");
  if (!hero) return;
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var photo = document.getElementById("heroPhoto");
  var text = document.getElementById("heroIn");
  var canvas = document.getElementById("heroDust");
  var visible = true, raf = 0;

  // Pause everything while the hero is off screen.
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (en) { visible = en[0].isIntersecting; if (visible) kick(); }, { threshold: 0 }).observe(hero);
  }

  /* ---------- parallax ---------- */
  var mx = 0, my = 0, tx = 0, ty = 0, sy = 0;
  var fine = window.matchMedia && window.matchMedia("(pointer: fine)").matches;
  if (!reduced) {
    window.addEventListener("scroll", function () { sy = window.scrollY; kick(); }, { passive: true });
    if (fine) hero.addEventListener("pointermove", function (e) {
      var r = hero.getBoundingClientRect();
      mx = (e.clientX - r.left) / r.width - 0.5;
      my = (e.clientY - r.top) / r.height - 0.5;
      kick();
    });
  }

  /* ---------- gold dust ---------- */
  var ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
  var W = 0, H = 0, dpr = 1, motes = [];
  function size() {
    if (!ctx) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = hero.clientWidth; H = hero.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var n = Math.round(Math.min(70, Math.max(26, (W * H) / 22000)));
    motes = [];
    for (var i = 0; i < n; i++) motes.push(mote(true));
  }
  function mote(anywhere) {
    return {
      x: Math.random() * W,
      y: anywhere ? Math.random() * H : H + 10,
      r: Math.random() * 1.6 + 0.35,
      vy: -(Math.random() * 0.22 + 0.06),
      vx: (Math.random() - 0.5) * 0.12,
      a: Math.random() * 0.55 + 0.15,
      p: Math.random() * Math.PI * 2,
      s: Math.random() * 0.02 + 0.006,
    };
  }
  function drawDust() {
    ctx.clearRect(0, 0, W, H);
    for (var i = 0; i < motes.length; i++) {
      var m = motes[i];
      m.p += m.s; m.x += m.vx + Math.sin(m.p) * 0.12; m.y += m.vy;
      if (m.y < -10 || m.x < -10 || m.x > W + 10) motes[i] = m = mote(false);
      var tw = m.a * (0.55 + 0.45 * Math.sin(m.p * 2));
      var g = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r * 4);
      g.addColorStop(0, "rgba(255,226,160," + tw + ")");
      g.addColorStop(1, "rgba(208,162,78,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(m.x, m.y, m.r * 4, 0, Math.PI * 2); ctx.fill();
    }
  }

  function frame() {
    raf = 0;
    if (!visible) return;
    tx += (mx - tx) * 0.06; ty += (my - ty) * 0.06;
    var h = hero.clientHeight || 1;
    var k = Math.min(sy / h, 1);
    if (photo) photo.style.transform = "translate3d(" + (-tx * 18).toFixed(2) + "px," + (sy * 0.22 - ty * 12).toFixed(2) + "px,0) scale(" + (1.02 + k * 0.06).toFixed(4) + ")";
    if (text) { text.style.transform = "translate3d(0," + (sy * -0.12).toFixed(2) + "px,0)"; text.style.opacity = String(Math.max(0, 1 - k * 1.4)); }
    if (ctx && !reduced) drawDust();
    var moving = Math.abs(mx - tx) > 0.001 || Math.abs(my - ty) > 0.001;
    if ((ctx && !reduced) || moving) kick();
  }
  function kick() { if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame); }

  if (ctx && !reduced) {
    size();
    var t;
    window.addEventListener("resize", function () { clearTimeout(t); t = setTimeout(size, 150); });
  }
  document.addEventListener("visibilitychange", kick);
  kick();
})();
