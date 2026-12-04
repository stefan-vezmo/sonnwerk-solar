/* ==========================================================================
   Sonnwerk – request form (stage 2)
   3 steps: calculation summary → house → contact + on-site appointment.
   POSTs to /api/request (Vercel serverless function). On a local static
   server (no /api) it falls back to a demo: waits 800 ms, logs the payload
   and shows the confirmation.
   CONFIG below must match api/request.js – the server re-checks everything
   and recalculates the figures from the raw calculator inputs.
   ========================================================================== */
(function () {
  'use strict';

  const SW = window.SW;
  const root = document.getElementById('rq');
  if (!SW || !root) return;
  const gsap = SW.gsap;

  const CONFIG = {
    endpoint: '/api/request',
    areaPrefixes: ['86', '87', '89'],
    workingDays: 10,
    timeZone: 'Europe/Berlin',
    demoDelay: 800
  };

  const $ = (id) => document.getElementById(id);
  const form = $('rqForm');
  const steps = Array.from(form.querySelectorAll('.rq__step'));
  const field = (name) => form.elements.namedItem(name);
  const el = {
    count: $('rqCount'), stepName: $('rqStepName'), bar: $('rqBar'), fill: $('rqFill'), progress: $('rqProgress'),
    sum: $('rqSum'), plz: $('rqPlz'), plzNote: $('rqPlzNote'), days: $('rqDays'), appt: $('rqAppt'),
    callback: $('rqCallback'), submit: $('rqSubmit'), formErr: $('rqFormErr'), done: $('rqDone')
  };
  let step = 1;
  let animating = false;
  let busy = false;
  let lastDone = null;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const isLocal = () => location.protocol === 'file:' || /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|.+\.local)$/.test(location.hostname);
  const inArea = (plz) => CONFIG.areaPrefixes.includes(plz.slice(0, 2));
  const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
  function phoneOk(s) {
    if (!/^\+?[0-9\s()\/-]{6,24}$/.test(s)) return false;
    const n = s.replace(/\D/g, '').length;
    return n >= 7 && n <= 15;
  }
  const locale = () => (SW.lang === 'en' ? 'en-GB' : 'de-DE');

  /* ------------------------------------------------ step 1: summary */
  function renderSummary(flash) {
    const L = SW.calcLatest;
    if (!L) return;
    const r = L.result, i = L.input, f = SW.fmt, t = SW.t;
    const set = (k, v) => { const n = el.sum.querySelector(`[data-sum="${k}"]`); if (n && n.textContent !== v) n.textContent = v; };
    set('kwp', f(r.kwp, 1));
    set('savings', f(Math.round(r.savings)));
    set('payback', r.payback > 20.05 ? '> 20' : f(r.payback, 1));
    set('battery', i.battery ? t('rq.sum.batteryYes', { kwh: f(r.batteryKwh, 1) }) : t('rq.sum.batteryNo'));
    set('extras', [i.eCar && t('extra.ecar'), i.heatPump && t('extra.hp')].filter(Boolean).join(' · ') || t('rq.sum.none'));
    set('note', SW.calcTouched ? t('rq.sum.yours') : t('rq.sum.example'));
    el.sum.classList.toggle('is-example', !SW.calcTouched);
    if (flash && SW.motion && gsap) {
      gsap.fromTo(el.sum, { scale: 0.97, opacity: 0.5 }, { scale: 1, opacity: 1, duration: 0.7, ease: 'power3.out', clearProps: 'transform,opacity' });
    }
  }
  SW.onCalc(() => renderSummary(false));

  // every "request a quote" button refreshes the summary (main.js does the scrolling)
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href="#angebot"]');
    if (!a) return;
    renderSummary(false);
    if (step === 1 && !lastDone) setTimeout(() => renderSummary(true), SW.reduced ? 0 : 650);
  });

  /* ------------------------------------------------ progress + steps */
  function setProgress() {
    el.count.textContent = SW.t('rq.stepOf', { n: step });
    el.stepName.textContent = SW.t('rq.s' + step);
    el.bar.setAttribute('aria-valuenow', String(step));
    el.bar.setAttribute('aria-valuetext', SW.t('rq.stepOf', { n: step }) + ': ' + SW.t('rq.s' + step));
    el.fill.style.transform = `scaleX(${(step / 3).toFixed(4)})`;
  }

  function keepInView() {
    const r = root.getBoundingClientRect();
    const top = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 88;
    if (r.top < top - 4 || r.top > window.innerHeight * 0.5) {
      window.scrollTo({ top: window.scrollY + r.top - top, behavior: SW.reduced ? 'auto' : 'smooth' });
    }
  }

  function show(node, on) {
    node.hidden = !on;
    node.classList.toggle('is-active', on);
  }

  function go(n) {
    if (n === step || n < 1 || n > 3 || animating) return;
    const from = steps[step - 1], to = steps[n - 1], dir = n > step ? 1 : -1;
    step = n;
    setProgress();
    hideFormErr();
    const done = () => {
      const title = to.querySelector('.rq__title');
      if (title) title.focus({ preventScroll: true });
      keepInView();
    };
    if (!SW.motion || !gsap) { show(from, false); show(to, true); done(); return; }
    animating = true;
    gsap.timeline({ onComplete: () => { animating = false; } })
      .to(from, {
        x: -dir * 36, opacity: 0, duration: 0.24, ease: 'power2.in',
        onComplete: () => { show(from, false); gsap.set(from, { clearProps: 'transform,opacity' }); show(to, true); done(); }
      })
      .fromTo(to, { x: dir * 36, opacity: 0 }, { x: 0, opacity: 1, duration: 0.45, ease: 'power3.out', clearProps: 'transform,opacity' });
  }

  /* ------------------------------------------------ validation */
  const CHECK = {
    postcode: () => (/^\d{5}$/.test(el.plz.value.trim()) ? '' : 'postcode'),
    roofType: () => (field('roofType').value ? '' : 'roofType'),
    owner: () => (field('owner').value ? '' : 'owner'),
    name: () => (field('name').value.trim().length >= 2 ? '' : 'name'),
    phone: () => (phoneOk(field('phone').value.trim()) ? '' : 'phone'),
    email: () => (isEmail(field('email').value.trim()) ? '' : 'email'),
    appointment: () => {
      if (el.callback.checked) return '';
      const day = field('day') ? field('day').value : '', time = field('slot').value;
      if (!day && !time) return 'appointment';
      if (!day) return 'appointmentDay';
      if (!time) return 'appointmentTime';
      return '';
    },
    consent: () => (field('consent').checked ? '' : 'consent')
  };
  const STEP_FIELDS = { 1: [], 2: ['postcode', 'roofType', 'owner'], 3: ['name', 'phone', 'email', 'appointment', 'consent'] };
  const stepOf = (name) => (name === 'calc' ? 1 : STEP_FIELDS[2].includes(name) ? 2 : 3);

  function setError(name, code) {
    const box = form.querySelector(`.rqf[data-field="${name}"]`);
    if (!box) return;
    const err = box.querySelector('.rqf__err');
    box.classList.toggle('is-invalid', !!code);
    box.querySelectorAll('input:not([type="hidden"]), textarea').forEach((i) => {
      if (code) i.setAttribute('aria-invalid', 'true'); else i.removeAttribute('aria-invalid');
    });
    if (!err) return;
    if (code) { err.dataset.code = code; err.textContent = SW.t('rq.err.' + code); err.hidden = false; }
    else { delete err.dataset.code; err.textContent = ''; err.hidden = true; }
  }

  // validates a step, shows its errors; returns the first invalid field name or ''
  function validateStep(n) {
    let first = '';
    for (const name of STEP_FIELDS[n]) {
      const code = CHECK[name]();
      setError(name, code);
      if (code && !first) first = name;
    }
    return first;
  }
  function focusField(name) {
    const box = form.querySelector(`.rqf[data-field="${name}"]`);
    if (!box) return;
    const target = box.querySelector('input:not([disabled]):not([type="radio"]), textarea') ||
      box.querySelector('input[type="radio"]:checked:not([disabled])') || box.querySelector('input:not([disabled])');
    if (target) target.focus({ preventScroll: true });
    const r = box.getBoundingClientRect();
    if (r.top < 90 || r.bottom > window.innerHeight - 20) box.scrollIntoView({ behavior: SW.reduced ? 'auto' : 'smooth', block: 'center' });
  }

  // gentle live feedback: errors clear as soon as the value is fixed;
  // text fields are checked on blur only once something was typed
  form.addEventListener('input', (e) => {
    const box = e.target.closest('.rqf');
    if (box && box.classList.contains('is-invalid') && CHECK[box.dataset.field] && !CHECK[box.dataset.field]()) setError(box.dataset.field, '');
  });
  form.addEventListener('change', (e) => {
    const box = e.target.closest('.rqf');
    if (!box || !CHECK[box.dataset.field]) return;
    if (box.classList.contains('is-invalid')) setError(box.dataset.field, CHECK[box.dataset.field]());
  });
  form.addEventListener('focusout', (e) => {
    const t = e.target;
    if (!t.matches('input[type="text"], input[type="tel"], input[type="email"]') || !t.value.trim()) return;
    const box = t.closest('.rqf');
    if (box && CHECK[box.dataset.field]) setError(box.dataset.field, CHECK[box.dataset.field]());
  });

  /* ------------------------------------------------ step 2: postcode */
  function renderPlzNote() {
    const v = el.plz.value;
    const n = el.plzNote;
    if (!/^\d{5}$/.test(v)) { n.textContent = ''; n.className = 'rq__note'; return; }
    const ok = inArea(v);
    n.textContent = SW.t(ok ? 'rq.areaIn' : 'rq.areaOut');
    n.className = 'rq__note ' + (ok ? 'rq__note--in' : 'rq__note--out');
  }
  el.plz.addEventListener('input', () => {
    const clean = el.plz.value.replace(/\D/g, '').slice(0, 5);
    if (clean !== el.plz.value) el.plz.value = clean;
    renderPlzNote();
  });

  /* ------------------------------------------------ step 3: appointment */
  function berlinToday() {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: CONFIG.timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { y: +p.year, m: +p.month, d: +p.day };
  }
  // next N working days (Mon–Fri) starting tomorrow, Berlin time – same rule as the server
  function workingDays() {
    const now = berlinToday(), out = [];
    for (let i = 1; out.length < CONFIG.workingDays && i < 40; i++) {
      const dt = new Date(Date.UTC(now.y, now.m - 1, now.d + i));
      const wd = dt.getUTCDay();
      if (wd !== 0 && wd !== 6) out.push(dt);
    }
    return out;
  }
  const dayFmt = (opts) => new Intl.DateTimeFormat(locale(), Object.assign({ timeZone: 'UTC' }, opts));
  function dayLabel(iso) {
    return dayFmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso + 'T12:00:00Z'));
  }
  function renderDays() {
    const sel = field('day') ? field('day').value : '';
    const wk = dayFmt({ weekday: 'short' }), dm = dayFmt({ day: 'numeric', month: 'short' });
    const off = el.callback.checked ? ' disabled' : '';
    el.days.innerHTML = workingDays().map((dt) => {
      const iso = dt.toISOString().slice(0, 10);
      return `<label class="pick pick--day"><input type="radio" name="day" value="${iso}"${iso === sel ? ' checked' : ''}${off}>` +
        `<span class="pick__card"><span class="day__wd mono">${esc(wk.format(dt).replace('.', ''))}</span><span class="day__dm">${esc(dm.format(dt))}</span></span></label>`;
    }).join('');
  }
  function syncCallback() {
    const off = el.callback.checked;
    el.appt.classList.toggle('is-off', off);
    el.appt.querySelectorAll('input').forEach((i) => { i.disabled = off; });
    if (off) setError('appointment', '');
  }
  el.callback.addEventListener('change', syncCallback);

  /* ------------------------------------------------ navigation */
  form.addEventListener('click', (e) => {
    if (e.target.closest('[data-next]')) {
      const bad = validateStep(step);
      if (bad) { focusField(bad); return; }
      go(step + 1);
    } else if (e.target.closest('[data-back]')) {
      go(step - 1);
    }
  });
  // Enter in a text field of steps 1–2 means "continue", not "submit"
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || step === 3 || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'BUTTON') return;
    e.preventDefault();
    const next = steps[step - 1].querySelector('[data-next]');
    if (next) next.click();
  });

  /* ------------------------------------------------ submit */
  function showFormErr(code) {
    el.formErr.dataset.code = code;
    el.formErr.textContent = SW.t('rq.err.' + code);
    el.formErr.hidden = false;
  }
  function hideFormErr() { el.formErr.hidden = true; delete el.formErr.dataset.code; }
  function setBusy(on) {
    busy = on;
    el.submit.disabled = on;
    el.submit.classList.toggle('is-loading', on);
    el.submit.setAttribute('aria-busy', String(on));
    el.submit.querySelector('.rq__submit-label').textContent = SW.t(on ? 'rq.sending' : 'rq.submit');
  }

  function payload() {
    const i = SW.calcLatest.input;
    const timing = field('timing').value;
    return {
      calc: { consumption: i.consumption, roofArea: i.roofArea, orientation: i.orientation, battery: i.battery, eCar: i.eCar, heatPump: i.heatPump },
      calcTouched: !!SW.calcTouched,
      postcode: el.plz.value.trim(),
      roofType: field('roofType').value,
      owner: field('owner').value,
      timing: timing || '',
      name: field('name').value.trim(),
      phone: field('phone').value.trim(),
      email: field('email').value.trim(),
      appointment: el.callback.checked ? { type: 'callback' } : { type: 'slot', date: field('day').value, time: field('slot').value },
      message: field('message').value.trim(),
      consent: field('consent').checked,
      website: field('website').value,
      lang: SW.lang
    };
  }

  function handleServerError(body) {
    const code = body && body.error;
    if (code === 'fields' && body.errors) {
      let firstStep = 3, firstField = '';
      for (const [name, c] of Object.entries(body.errors)) {
        if (name === 'calc') { firstStep = 1; continue; }
        setError(name, c);
        const s = stepOf(name);
        if (s < firstStep || (s === firstStep && !firstField)) { firstStep = s; firstField = name; }
      }
      if (body.errors.appointment === 'slotGone') { renderDays(); setError('appointment', 'slotGone'); }
      if (firstStep !== step) go(firstStep);
      showFormErr(body.errors.calc ? 'calc' : 'fix');
      if (firstField) setTimeout(() => focusField(firstField), SW.motion ? 750 : 0);
      return;
    }
    showFormErr(code === 'rate' ? 'rate' : 'send');
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy || animating) return;
    hideFormErr();
    for (const n of [2, 3]) {
      const bad = validateStep(n);
      if (bad) {
        if (n !== step) { go(n); setTimeout(() => focusField(bad), SW.motion ? 750 : 0); } else focusField(bad);
        return;
      }
    }
    const data = payload();
    setBusy(true);
    let res = null, body = null, demo = false;
    try {
      res = await fetch(CONFIG.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      if (isLocal() && [404, 405, 501].includes(res.status)) demo = true;
      else body = await res.json().catch(() => null);
    } catch (err) {
      if (!isLocal()) { setBusy(false); showFormErr('network'); return; }
      demo = true;
    }
    if (demo) {
      console.info('%c[Sonnwerk] Demo mode: /api/request is not available on this local server, so nothing was sent. On Vercel the real function handles it.', 'color:#FF7A1A');
      console.log('[Sonnwerk] Request payload:', data);
      await wait(CONFIG.demoDelay);
      setBusy(false);
      showDone(data, null);
      return;
    }
    if (!res.ok || !body || !body.ok) {
      console.warn('[Sonnwerk] /api/request failed:', res.status, body);
      setBusy(false); handleServerError(body); return;
    }
    setBusy(false);
    showDone(data, body.request || null);
  });

  /* ------------------------------------------------ success */
  function renderDone() {
    if (!lastDone) return;
    const { data, server } = lastDone;
    const t = SW.t, f = SW.fmt;
    const r = SW.calcLatest.result;
    const kwp = server ? server.kwp : r.kwp;
    const kwh = server ? server.batteryKwh : r.batteryKwh;
    const savings = server ? server.savings : Math.round(r.savings);
    const first = data.name.split(' ')[0];
    const appt = data.appointment.type === 'callback'
      ? t('rq.done.callback')
      : t('rq.done.at', { day: dayLabel(data.appointment.date), time: data.appointment.time });
    const out = !inArea(data.postcode);
    const row = (k, v) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`;
    el.done.innerHTML = `
      <span class="rq__done-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg></span>
      <h3 class="rq__done-title" tabindex="-1">${esc(t('rq.done.title', { name: first }))}</h3>
      <p class="rq__done-lead">${esc(t('rq.done.lead'))}</p>
      <dl class="rq__done-list">
        ${row(t('rq.done.system'), esc(data.calc.battery ? t('rq.done.battery', { kwp: f(kwp, 1), kwh: f(kwh, 1) }) : t('rq.done.noBattery', { kwp: f(kwp, 1) })))}
        ${row(t('rq.done.savings'), esc(f(savings) + ' €'))}
        ${row(t('rq.done.appt'), esc(appt))}
        ${row(t('rq.done.place'), esc(data.postcode) + (out ? ` <span class="rq__done-out">· ${esc(t('rq.done.outside'))}</span>` : ''))}
        ${row(t('rq.done.contact'), esc(data.phone) + '<br>' + esc(data.email))}
      </dl>
      <p class="rq__done-demo mono">${esc(t('rq.done.demo'))}</p>`;
  }
  function showDone(data, server) {
    lastDone = { data, server };
    renderDone();
    const title = () => { const h = el.done.querySelector('.rq__done-title'); if (h) h.focus({ preventScroll: true }); keepInView(); };
    if (!SW.motion || !gsap) { form.hidden = true; el.progress.hidden = true; el.done.hidden = false; title(); return; }
    gsap.to([form, el.progress], {
      opacity: 0, y: -12, duration: 0.3, ease: 'power2.in',
      onComplete: () => {
        form.hidden = true; el.progress.hidden = true;
        gsap.set([form, el.progress], { clearProps: 'transform,opacity' });
        el.done.hidden = false;
        gsap.fromTo(el.done, { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out', clearProps: 'transform,opacity' });
        title();
      }
    });
  }

  /* ------------------------------------------------ language */
  SW.onLang(() => {
    setProgress();
    renderSummary(false);
    renderDays();
    renderPlzNote();
    form.querySelectorAll('.rqf__err[data-code]').forEach((n) => { n.textContent = SW.t('rq.err.' + n.dataset.code); });
    if (el.formErr.dataset.code) el.formErr.textContent = SW.t('rq.err.' + el.formErr.dataset.code);
    if (!busy) el.submit.querySelector('.rq__submit-label').textContent = SW.t('rq.submit');
    renderDone();
  });

  /* ------------------------------------------------ init */
  setProgress();
  renderSummary(false);
  renderDays();
  syncCallback();
  // the list of working days moves on at midnight: refresh it now and then
  setInterval(() => { if (step !== 3 || !document.activeElement || !el.days.contains(document.activeElement)) renderDays(); }, 10 * 60 * 1000);
})();
