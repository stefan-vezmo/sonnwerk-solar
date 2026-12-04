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
  var calcListeners = [];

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

    onLang: function (fn) { listeners.push(fn); },

    // calculator → house: latest inputs/result + subscribers
    calcLatest: null,
    calcTouched: false,
    onCalc: function (fn) { calcListeners.push(fn); },
    emitCalc: function (input, result) {
      SW.calcLatest = { input: input, result: result };
      calcListeners.forEach(function (fn) { fn(input, result); });
    }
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
  // as soon as the page moves, the header gets its pill so nothing shows through
  var header = document.getElementById('header');
  var ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () {
      ticking = false;
      header.classList.toggle('is-pill', window.scrollY > 10);
    });
  }
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  /* --------------------------------------------------------------- hero */
  function initHero() {
    if (!SW.motion) return;
    // exposed so house.js can finish it early if the user scrolls right away
    SW.heroIntro = gsap.timeline({
      defaults: { ease: 'power4.out' },
      // no leftover transform: a transformed .hero__visual would trap the flying
      // (position: fixed) hero house inside it
      onComplete: function () { document.querySelectorAll('.hero-in').forEach(function (el) { el.style.transform = 'none'; }); }
    })
      .to('.line__in', { y: 0, duration: 1.2, stagger: 0.09 }, 0.1)
      .to('.hero-in', { opacity: 1, y: 0, duration: 1.1, stagger: 0.08 }, 0.35);
  }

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
      if (ST) ST.refresh();
    });
  }
})();
