/* ==========================================================================
   Sonnwerk – site logic: i18n, header, hero motion, reveals, anchors.
   Exposes window.SW for calculator.js.
   ========================================================================== */
(function () {
  'use strict';

  var root = document.documentElement;
  var T = window.TRANSLATIONS || { de: {}, en: {} };
  var gsap = window.gsap;
  var ST = window.ScrollTrigger;
  var reducedMQ = window.matchMedia('(prefers-reduced-motion: reduce)');

  if (gsap && ST) gsap.registerPlugin(ST);
  if (!gsap) root.classList.add('no-gsap');

  /* ------------------------------------------------------------- i18n */
  var LOCALES = { de: 'de-DE', en: 'en-GB' };
  var fmtCache = {};
  var listeners = [];

  var SW = window.SW = {
    lang: 'de',
    gsap: gsap || null,
    get reduced() { return reducedMQ.matches; },
    get motion() { return !!gsap && !reducedMQ.matches; },

    t: function (key, vars) {
      var dict = T[SW.lang] || {};
      var s = dict[key] != null ? dict[key] : (T.de[key] != null ? T.de[key] : key);
      if (vars) s = s.replace(/\{(\w+)\}/g, function (_, k) { return vars[k] != null ? vars[k] : ''; });
      return s;
    },

    fmt: function (n, decimals) {
      decimals = decimals || 0;
      var k = SW.lang + decimals;
      if (!fmtCache[k]) {
        fmtCache[k] = new Intl.NumberFormat(LOCALES[SW.lang], {
          minimumFractionDigits: decimals, maximumFractionDigits: decimals
        });
      }
      return fmtCache[k].format(n);
    },

    onLang: function (fn) { listeners.push(fn); }
  };

  function applyLang(lang) {
    if (!T[lang]) lang = 'de';
    SW.lang = lang;
    root.lang = lang;
    document.title = SW.t('meta.title');
    var md = document.querySelector('meta[name="description"]');
    if (md) md.setAttribute('content', SW.t('meta.description'));

    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      var v = SW.t(el.getAttribute('data-i18n'));
      if (el.textContent !== v) el.textContent = v;
    });
    document.querySelectorAll('[data-i18n-html]').forEach(function (el) {
      el.innerHTML = SW.t(el.getAttribute('data-i18n-html'));
    });
    document.querySelectorAll('[data-i18n-attr]').forEach(function (el) {
      el.getAttribute('data-i18n-attr').split(';').forEach(function (pair) {
        var p = pair.split(':');
        if (p.length === 2) el.setAttribute(p[0].trim(), SW.t(p[1].trim()));
      });
    });
    document.querySelectorAll('[data-fmt]').forEach(function (el) {
      el.textContent = SW.fmt(+el.getAttribute('data-fmt'));
    });

    var toggle = document.querySelector('.lang');
    if (toggle) {
      toggle.setAttribute('data-active', lang);
      toggle.querySelectorAll('button').forEach(function (b) {
        b.setAttribute('aria-pressed', String(b.getAttribute('data-lang') === lang));
      });
    }
    try { localStorage.setItem('sw-lang', lang); } catch (e) {}
    listeners.forEach(function (fn) { fn(lang); });
  }

  var stored = null;
  try { stored = localStorage.getItem('sw-lang'); } catch (e) {}
  applyLang(stored === 'en' ? 'en' : 'de');

  document.querySelectorAll('.lang button').forEach(function (b) {
    b.addEventListener('click', function () {
      var l = b.getAttribute('data-lang');
      if (l !== SW.lang) applyLang(l);
    });
  });

  /* --------------------------------------------------- anchor scrolling */
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a) return;
    var id = a.getAttribute('href').slice(1);
    var target = id === 'top' ? document.body : document.getElementById(id);
    if (!target) return;
    e.preventDefault();
    if (id === 'top') {
      window.scrollTo({ top: 0, behavior: SW.reduced ? 'auto' : 'smooth' });
    } else {
      target.scrollIntoView({ behavior: SW.reduced ? 'auto' : 'smooth', block: 'start' });
      if (target.hasAttribute('tabindex')) target.focus({ preventScroll: true });
    }
    if (history.replaceState) history.replaceState(null, '', id === 'top' ? location.pathname : '#' + id);
  });

  /* ------------------------------------------------ header → glass pill */
  var header = document.getElementById('header');
  var calcSection = document.getElementById('rechner');
  var pillAt = 0;
  function measurePill() {
    pillAt = calcSection.getBoundingClientRect().top + window.scrollY - 90;
  }
  var ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () {
      ticking = false;
      header.classList.toggle('is-pill', window.scrollY >= pillAt);
    });
  }
  measurePill();
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', function () { measurePill(); onScroll(); });

  /* --------------------------------------------------------------- hero */
  var heroNum = document.getElementById('heroNumber');
  var heroVal = document.getElementById('heroNumberVal');
  var HERO_TARGET = 1240;
  var heroCount = { v: 0 };
  var heroCenterX = 300;

  // Anchor the number at its right edge so it grows leftwards like an
  // odometer while counting, yet ends up perfectly centred.
  function placeHeroNumber() {
    var cur = heroVal.textContent;
    heroVal.textContent = SW.fmt(HERO_TARGET);
    heroNum.setAttribute('text-anchor', 'middle');
    heroNum.setAttribute('x', heroCenterX);
    var w = 0;
    try { w = heroNum.getComputedTextLength(); } catch (e) {}
    heroVal.textContent = cur;
    if (w > 0) {
      heroNum.setAttribute('text-anchor', 'end');
      heroNum.setAttribute('x', (heroCenterX + w / 2).toFixed(1));
    }
  }
  function renderHeroNumber() {
    var s = SW.fmt(Math.round(heroCount.v));
    if (heroVal.textContent !== s) heroVal.textContent = s;
  }

  // Sun along the arc. p: 0 → 1 (morning → evening)
  var sun = document.getElementById('sun');
  var glow = document.querySelectorAll('.hero__glow');
  var bloom = document.getElementById('bloom');
  var numWrap = document.getElementById('heroNumberWrap');
  var scrollCue = document.querySelector('.hero__scroll');
  var ARC = { cx: 300, cy: 420, r: 340, from: Math.PI * 0.955, to: Math.PI * 0.045 };

  function drawSun(p) {
    var a = ARC.from + (ARC.to - ARC.from) * p;
    var x = ARC.cx + ARC.r * Math.cos(a);
    var y = ARC.cy - ARC.r * Math.sin(a);
    sun.setAttribute('transform', 'translate(' + x.toFixed(2) + ' ' + y.toFixed(2) + ')');
    // glow ramps in once the sun is high
    var h = Math.sin(a);
    var g = Math.min(1, Math.max(0, (h - 0.5) / 0.45));
    g = g * g * (3 - 2 * g); // smoothstep
    var o = (g * 0.9).toFixed(3);
    for (var i = 0; i < glow.length; i++) glow[i].style.opacity = o;
    bloom.style.opacity = g.toFixed(3);
    numWrap.style.transform = 'translate(0px, ' + (-14 * p).toFixed(2) + 'px)';
    if (scrollCue) scrollCue.style.opacity = Math.max(0, 1 - p * 5).toFixed(3);
  }

  function initHero() {
    placeHeroNumber();

    if (!SW.motion) {
      root.classList.add('static-hero');
      heroCount.v = HERO_TARGET;
      renderHeroNumber();
      drawSun(0.5);
      return;
    }

    heroCount.v = 0;
    renderHeroNumber();
    drawSun(0);

    var tl = gsap.timeline({ defaults: { ease: 'power4.out' } });
    tl.to('.line__in', { y: 0, yPercent: 0, duration: 1.2, stagger: 0.09 }, 0.1)
      .to('.hero-in', { opacity: 1, y: 0, duration: 1.1, stagger: 0.08 }, 0.35)
      .to(heroCount, { v: HERO_TARGET, duration: 2.6, ease: 'expo.out', onUpdate: renderHeroNumber }, 0.5);

    var sunState = { p: 0 };
    gsap.to(sunState, {
      p: 1,
      ease: 'none',
      onUpdate: function () { drawSun(sunState.p); },
      scrollTrigger: { trigger: '#hero', start: 'top top', end: 'bottom bottom', scrub: 0.9 }
    });
  }

  // Language change: re-measure and re-format the hero number.
  SW.onLang(function () {
    if (!heroNum) return;
    placeHeroNumber();
    renderHeroNumber();
  });

  /* ------------------------------------------------------------ reveals */
  function initReveals() {
    if (!SW.motion) return;
    ST.batch('.reveal', {
      start: 'top 90%',
      once: true,
      onEnter: function (els) {
        gsap.to(els, { opacity: 1, y: 0, duration: 1, ease: 'power3.out', stagger: 0.08, overwrite: true });
      }
    });
  }

  /* --------------------------------------------------------------- boot */
  function boot() {
    initHero();
    initReveals();
    measurePill();
    onScroll();
    if (ST) ST.refresh();
  }

  // Wait for fonts so text measurement (hero number) is exact; cap the wait.
  var booted = false;
  function bootOnce() { if (!booted) { booted = true; boot(); } }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(bootOnce);
    setTimeout(bootOnce, 1200);
  } else {
    bootOnce();
  }

  // Re-measure after late font swaps
  if (document.fonts) {
    document.fonts.addEventListener && document.fonts.addEventListener('loadingdone', function () {
      if (!booted) return;
      placeHeroNumber();
      measurePill();
      if (ST) ST.refresh();
    });
  }
})();
