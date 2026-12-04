/* =========================================================================
   Sonnwerk – "Ein Tag mit der Sonne" (process section, #ablauf)
   - Desktop (≥1024px): the section is pinned for 120% of the viewport height;
     scrubbed by scroll, the sun travels along the arc, the arc fills in behind
     it, each marker lights up when the sun reaches it and its step comes in.
     A faint warm sky follows the sun and peaks at midday.
   - Phone/tablet: no pinning. A curved line down the left; the sun follows the
     scroll down it and lights each step as it reaches it.
   - Reduced motion / no GSAP: every step lit, the sun at the end.
   Per frame only transform/opacity are written, from cached geometry.
   ========================================================================= */
(function () {
  'use strict';

  const SW = window.SW;
  const root = document.getElementById('ablauf');
  if (!SW || !root) return;
  const gsap = SW.gsap;
  const ST = window.ScrollTrigger;

  const pin = root.querySelector('.how__pin');
  const body = root.querySelector('.how__body');
  const track = root.querySelector('.how__track');
  const sun = root.querySelector('.how__sun');
  const sky = root.querySelector('.how__sky');
  const wipe = root.querySelector('.how__wipe');
  const wipeIn = root.querySelector('.how__wipe-in');
  const marks = Array.from(root.querySelectorAll('.how__mark'));
  const steps = Array.from(root.querySelectorAll('.how__step'));
  const nums = steps.map((s) => s.querySelector('.how__num'));
  const note = root.querySelector('.how__note');

  // the two curves (cubic Béziers in their SVG viewBox units, see index.html)
  const ARC = { vb: [1200, 300], P: [[0, 288], [330, -48], [870, -48], [1200, 288]] };       // sunrise → noon → sunset
  const RIVER = { vb: [40, 1000], P: [[30, 0], [2, 300], [2, 700], [30, 1000]] };          // phone: down the left

  const desktopMQ = window.matchMedia('(min-width: 1024px)');
  const bez = (P, t) => {
    const u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    return [a * P[0][0] + b * P[1][0] + c * P[2][0] + d * P[3][0], a * P[0][1] + b * P[1][1] + c * P[2][1] + d * P[3][1]];
  };

  /* ------------------------------------------------------------ geometry */
  const G = { wide: true, W: 0, H: 0, pts: [], len: [], total: 1, markAt: [] };
  const N = 320;

  // first index i with arr[i] >= v (arr ascending)
  function search(arr, v) {
    let lo = 0, hi = arr.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < v) lo = mid + 1; else hi = mid; }
    return lo;
  }
  // point on the sampled curve where coordinate k (0 = x, 1 = y) equals v
  function atCoord(k, v) {
    const xs = G.pts.map((p) => p[k]);
    const i = Math.max(1, search(xs, v));
    const a = G.pts[i - 1], b = G.pts[i];
    const f = b[k] === a[k] ? 0 : (v - a[k]) / (b[k] - a[k]);
    return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], l: G.len[i - 1] + (G.len[i] - G.len[i - 1]) * f };
  }
  function atLength(l) {
    const i = Math.max(1, search(G.len, l));
    const a = G.pts[i - 1], b = G.pts[i], span = G.len[i] - G.len[i - 1] || 1;
    const f = Math.min(1, Math.max(0, (l - G.len[i - 1]) / span));
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }

  function layout() {
    G.wide = desktopMQ.matches;
    const C = G.wide ? ARC : RIVER;
    G.W = track.offsetWidth; G.H = track.offsetHeight;
    const sx = G.W / C.vb[0], sy = G.H / C.vb[1];
    G.pts = []; G.len = [];
    let acc = 0, prev = null;
    for (let i = 0; i <= N; i++) {
      const q = bez(C.P, i / N), p = [q[0] * sx, q[1] * sy];
      if (prev) acc += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      G.pts.push(p); G.len.push(acc); prev = p;
    }
    G.total = acc || 1;
    // markers: desktop above each step's centre (evenly spaced columns), phone level with each step number
    const tr = track.getBoundingClientRect();
    G.markAt = steps.map((st, i) => {
      let hit;
      if (G.wide) {
        const r = st.getBoundingClientRect();
        hit = atCoord(0, r.left + r.width / 2 - tr.left);
      } else {
        const r = nums[i].getBoundingClientRect();
        hit = atCoord(1, r.top + r.height / 2 - tr.top);
      }
      marks[i].style.transform = `translate(${hit.p[0].toFixed(1)}px,${hit.p[1].toFixed(1)}px)`;
      return G.wide ? hit.l : hit.p[1];
    });
  }

  /* -------------------------------------------------------------- render */
  const on = new Array(steps.length).fill(null);
  let noteOn = null;
  function setOn(i, v) {
    if (on[i] === v) return;
    on[i] = v;
    steps[i].classList.toggle('is-on', v);
    marks[i].classList.toggle('is-on', v);
  }
  // p: 0 (sunrise / top) … 1 (sunset / bottom)
  function render(p) {
    if (!G.pts.length) return;   // not measured yet (tweens fire once on creation)
    p = Math.min(1, Math.max(0, p));
    let pt, reach;
    if (G.wide) {
      reach = p * G.total;
      pt = atLength(reach);
      const cut = G.W - pt[0];
      wipe.style.transform = `translate3d(${(-cut).toFixed(1)}px,0,0)`;
      wipeIn.style.transform = `translate3d(${cut.toFixed(1)}px,0,0)`;
      // warm sky: follows the sun, strongest at noon, soft at sunrise and sunset
      sky.style.opacity = (0.22 + 0.78 * Math.sin(Math.PI * p)).toFixed(3);
      sky.style.transform = `translate3d(${(pt[0] - G.W / 2).toFixed(1)}px,0,0)`;
    } else {
      reach = p * G.H;
      pt = atCoord(1, reach).p;
      const cut = G.H - pt[1];
      wipe.style.transform = `translate3d(0,${(-cut).toFixed(1)}px,0)`;
      wipeIn.style.transform = `translate3d(0,${cut.toFixed(1)}px,0)`;
    }
    sun.style.transform = `translate3d(${pt[0].toFixed(1)}px,${pt[1].toFixed(1)}px,0)`;
    G.markAt.forEach((m, i) => setOn(i, reach >= m - 0.5));
    const n = p >= 0.97;
    if (n !== noteOn) { noteOn = n; note.classList.toggle('is-on', n); }
  }

  /* --------------------------------------------------------------- modes */
  const state = { p: 0 };
  const redraw = () => { layout(); render(state.p); };

  // static: everything lit, the sun at sunset (reduced motion, no GSAP)
  function staticMode() {
    state.p = 1;
    root.classList.add('is-idle');
    redraw();
    const ro = 'ResizeObserver' in window ? new ResizeObserver(redraw) : null;
    if (ro) ro.observe(body); else window.addEventListener('resize', redraw);
    desktopMQ.addEventListener && desktopMQ.addEventListener('change', redraw);
    if (SW.onLang) SW.onLang(redraw);
    return () => { if (ro) ro.disconnect(); };
  }

  if (!SW.motion || !ST) {
    staticMode();
    return;
  }

  // the halo only breathes while the section is on screen
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((en) => root.classList.toggle('is-idle', !en[en.length - 1].isIntersecting)).observe(root);
  }
  if (SW.onLang) SW.onLang(() => ST.refresh());

  const mm = gsap.matchMedia();

  // desktop: pinned for 120% of the viewport height, scrubbed
  mm.add('(min-width: 1024px) and (prefers-reduced-motion: no-preference)', () => {
    state.p = 0;
    layout();
    // centre the pinned block in the space under the fixed header (top-align if it is taller)
    const headerSpace = () => {
      const h = document.querySelector('.header');
      return h ? h.getBoundingClientRect().bottom + 16 : 88;
    };
    const tween = gsap.to(state, {
      p: 1, ease: 'none',
      onUpdate: () => render(state.p),
      scrollTrigger: {
        trigger: pin, pin: true, scrub: 0.5,
        start: () => {
          const top = headerSpace(), free = window.innerHeight - top, h = pin.offsetHeight;
          return `top ${Math.round(h < free ? top + (free - h) / 2 : top)}px`;
        },
        end: () => '+=' + Math.round(window.innerHeight * 1.2),
        // refreshed before the triggers created earlier for content further down
        // (reveals), so their positions include this pin's spacing
        refreshPriority: 1,
        invalidateOnRefresh: true,
        onRefresh: redraw
      }
    });
    redraw();
    return () => { tween.scrollTrigger && tween.scrollTrigger.kill(true); tween.kill(); };
  });

  // phone/tablet: no pin, the sun runs down the line with the scroll
  mm.add('(max-width: 1023px) and (prefers-reduced-motion: no-preference)', () => {
    state.p = 0;
    layout();
    const tween = gsap.to(state, {
      p: 1, ease: 'none',
      onUpdate: () => render(state.p),
      scrollTrigger: {
        trigger: body, start: 'top 70%', end: 'bottom 70%', scrub: 0.3,
        invalidateOnRefresh: true, onRefresh: redraw
      }
    });
    redraw();
    return () => { tween.scrollTrigger && tween.scrollTrigger.kill(); tween.kill(); };
  });

  mm.add('(prefers-reduced-motion: reduce)', staticMode);

  // layout changes inside the section (fonts, text reflow) → re-measure
  if ('ResizeObserver' in window) {
    let t = 0, first = true;
    new ResizeObserver(() => {
      if (first) { first = false; return; }
      clearTimeout(t); t = setTimeout(() => ST.refresh(), 150);
    }).observe(body);
  }
})();
