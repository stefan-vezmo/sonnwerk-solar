/* ==========================================================================
   Sonnwerk – Solar calculator
   ========================================================================== */

/* --------------------------------------------------------------------------
   DEMO CONFIG — every rate and assumption lives here.
   These are DEMO VALUES for illustration only, not real offer conditions.
   -------------------------------------------------------------------------- */
const CONFIG = {
  DEMO: true,

  electricityPrice: 0.35,       // €/kWh
  priceIncrease: 0.02,          // per year
  feedInTariff: 0.078,          // €/kWh

  specificYield: 950,           // kWh per kWp per year (south)
  orientationFactor: { s: 1, se: 0.95, sw: 0.95, ew: 0.82, n: 0.60 },

  roofAreaPerKwp: 5.5,          // m² per kWp
  sizingFactor: 1.2,            // kWp = yearly use / 1000 × 1.2

  systemCostPerKwp: 1400,       // €/kWp
  batteryCostPerKwh: 700,       // €/kWh
  batteryKwhPerKwp: 1,          // battery size = 1 kWh per kWp …
  batteryMaxKwh: 15,            // … capped

  selfConsumption: {
    base: 0.30,                 // without battery
    withBattery: 0.65,
    eCar: 0.08,                 // added share
    heatPump: 0.05,             // added share
    max: 0.80
  },

  extraConsumption: { eCar: 2500, heatPump: 3500 }, // kWh/year

  degradation: 0.005,           // per year
  years: 20,

  defaults: { consumption: 4500, roofArea: 45, orientation: 's', battery: true, eCar: false, heatPump: false }
};

/* --------------------------------------------------------------------------
   Pure calculation
   -------------------------------------------------------------------------- */
function computeSolar(input) {
  const C = CONFIG;
  const consumption = input.consumption
    + (input.eCar ? C.extraConsumption.eCar : 0)
    + (input.heatPump ? C.extraConsumption.heatPump : 0);

  const roofKwp = input.roofArea / C.roofAreaPerKwp;
  const needKwp = consumption / 1000 * C.sizingFactor;
  const kwp = Math.round(Math.min(roofKwp, needKwp) * 10) / 10;

  let share = input.battery ? C.selfConsumption.withBattery : C.selfConsumption.base;
  if (input.eCar) share += C.selfConsumption.eCar;
  if (input.heatPump) share += C.selfConsumption.heatPump;
  share = Math.min(share, C.selfConsumption.max);

  const batteryKwh = input.battery ? Math.min(kwp * C.batteryKwhPerKwp, C.batteryMaxKwh) : 0;
  const investment = kwp * C.systemCostPerKwp + batteryKwh * C.batteryCostPerKwh;

  const production = kwp * C.specificYield * (C.orientationFactor[input.orientation] || 1);

  function yearResult(year) { // year = 1 … 20
    const prod = production * Math.pow(1 - C.degradation, year - 1);
    const price = C.electricityPrice * Math.pow(1 + C.priceIncrease, year - 1);
    const selfUsed = Math.min(prod * share, consumption);
    const fedIn = prod - selfUsed;
    return { prod, selfUsed, fedIn, savings: selfUsed * price + fedIn * C.feedInTariff };
  }

  const first = yearResult(1);
  const cumulative = [0];
  let payback = Infinity;
  for (let y = 1; y <= C.years; y++) {
    const s = yearResult(y).savings;
    cumulative.push(cumulative[y - 1] + s);
    if (payback === Infinity && investment > 0 && cumulative[y] >= investment) {
      payback = (y - 1) + (investment - cumulative[y - 1]) / s;
    }
  }

  return {
    consumption, kwp, roofKwp, share, batteryKwh, investment,
    production: first.prod,
    selfUsed: first.selfUsed,
    fedIn: first.fedIn,
    savings: first.savings,
    payback,
    total20: cumulative[C.years],
    cumulative
  };
}

/* --------------------------------------------------------------------------
   UI
   -------------------------------------------------------------------------- */
(function () {
  'use strict';

  const SW = window.SW;
  const gsap = SW && SW.gsap;
  const $ = (id) => document.getElementById(id);

  const el = {
    kwh: $('kwh'), kwhOut: $('kwhOut'),
    bill: $('bill'), billOut: $('billOut'), billHint: $('billHint'),
    billMode: $('billMode'), paneKwh: $('paneKwh'), paneBill: $('paneBill'),
    roof: $('roof'), roofOut: $('roofOut'), roofHint: $('roofHint'),
    batteryHint: $('batteryHint'), seg: document.querySelector('.seg'),
    ecar: $('ecar'), heatpump: $('heatpump'), ecarAdd: $('ecarAdd'), hpAdd: $('hpAdd'),
    rSavings: $('rSavings'), rKwp: $('rKwp'), rProd: $('rProd'), rPayback: $('rPayback'), rTotal: $('rTotal'),
    rInvest: $('rInvest'), rBattery: $('rBattery'), rShare: $('rShare'),
    mSavings: $('mSavings'), srLive: $('srLive'),
    cLine: $('cLine'), cArea: $('cArea'), cInv: $('cInv'), cInvLabel: $('cInvLabel'),
    cBE: $('cBE'), cBELabel: $('cBELabel'), chartXEnd: $('chartXEnd'), chartReveal: $('chartReveal'),
    form: $('calcForm'), result: $('result'), mbar: $('mbar'), calc: $('rechner')
  };
  if (!el.form) return;

  const state = {
    consumption: CONFIG.defaults.consumption,
    bill: 130,
    billMode: false,
    roofArea: CONFIG.defaults.roofArea,
    orientation: CONFIG.defaults.orientation,
    battery: CONFIG.defaults.battery,
    eCar: CONFIG.defaults.eCar,
    heatPump: CONFIG.defaults.heatPump
  };

  const RANGE = {
    kwh: { min: +el.kwh.min, max: +el.kwh.max },
    bill: { min: +el.bill.min, max: +el.bill.max }
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* ---------- bill ↔ kWh conversion */
  const billToKwh = (bill) => clamp(Math.round(bill * 12 / CONFIG.electricityPrice / 10) * 10, RANGE.kwh.min, RANGE.kwh.max);
  const kwhToBill = (kwh) => clamp(Math.round(kwh * CONFIG.electricityPrice / 12 / 5) * 5, RANGE.bill.min, RANGE.bill.max);

  /* ---------- input → state */
  function setFill(input) {
    const p = (input.value - input.min) / (input.max - input.min) * 100;
    input.style.setProperty('--p', p.toFixed(2) + '%');
  }

  function readInputs() {
    state.billMode = el.billMode.checked;
    state.bill = +el.bill.value;
    state.consumption = state.billMode ? billToKwh(state.bill) : +el.kwh.value;
    state.roofArea = +el.roof.value;
    const o = el.form.querySelector('input[name="orientation"]:checked');
    state.orientation = o ? o.value : 's';
    const b = el.form.querySelector('input[name="battery"]:checked');
    state.battery = b ? b.value === 'yes' : true;
    state.eCar = el.ecar.checked;
    state.heatPump = el.heatpump.checked;
  }

  /* ---------- static texts that depend on inputs (instant, not tweened) */
  function renderInputs(r) {
    const t = SW.t, f = SW.fmt;
    el.kwhOut.textContent = f(+el.kwh.value);
    el.billOut.textContent = f(+el.bill.value);
    el.billHint.textContent = t('calc.billHint', { kwh: f(billToKwh(+el.bill.value)), price: f(CONFIG.electricityPrice, 2) });
    el.roofOut.textContent = f(+el.roof.value);
    el.roofHint.textContent = t('calc.q3Hint', { kwp: f(Math.floor(r.roofKwp * 10) / 10, 1) });
    el.batteryHint.textContent = state.battery
      ? t('calc.q4HintYes', { kwh: f(Math.min(r.kwp * CONFIG.batteryKwhPerKwp, CONFIG.batteryMaxKwh), 1) })
      : t('calc.q4HintNo');
    el.seg.setAttribute('data-value', state.battery ? 'yes' : 'no');
    el.ecarAdd.textContent = t('extra.add', { kwh: f(CONFIG.extraConsumption.eCar) });
    el.hpAdd.textContent = t('extra.add', { kwh: f(CONFIG.extraConsumption.heatPump) });
    document.querySelectorAll('.dir__factor').forEach((node) => {
      const v = node.closest('.dir').querySelector('input').value;
      node.textContent = '×' + f(CONFIG.orientationFactor[v], 2);
    });
    [el.kwh, el.bill, el.roof].forEach(setFill);
  }

  /* ---------- display model (everything that tweens) */
  const PAYBACK_CAP = 20.6; // numeric stand-in for "> 20"
  function toDisplay(r) {
    const yMax = Math.max(r.total20, r.investment) * 1.14 || 1;
    return {
      savings: r.savings,
      kwp: r.kwp,
      production: r.production,
      payback: isFinite(r.payback) ? r.payback : PAYBACK_CAP,
      total20: r.total20,
      investment: r.investment,
      batteryKwh: r.batteryKwh,
      share: r.share * 100,
      yMax: yMax,
      beAlpha: isFinite(r.payback) ? 1 : 0,
      cum: r.cumulative.slice()
    };
  }
  function lerpDisplay(a, b, t) {
    const out = {};
    for (const k in b) {
      if (Array.isArray(b[k])) out[k] = b[k].map((v, i) => a[k][i] + (v - a[k][i]) * t);
      else out[k] = a[k] + (b[k] - a[k]) * t;
    }
    return out;
  }

  /* ---------- chart text: ≥ 12 px on screen, whatever the chart's rendered width */
  let chartScale = 1; // viewBox units per CSS px
  const chartSvg = document.getElementById('chart');
  function syncChartScale() {
    const w = chartSvg && chartSvg.clientWidth;
    if (!w) return;
    chartScale = CH.w / w;
    chartSvg.style.setProperty('--cs', (Math.ceil(chartScale * 1000) / 1000).toFixed(3));
    if (shown) render(shown);
  }

  /* ---------- chart geometry */
  const CH = { w: 340, l: 10, r: 328, t: 22, b: 162 };
  const xFor = (year) => CH.l + (year / CONFIG.years) * (CH.r - CH.l);
  const yFor = (v, yMax) => CH.b - (v / yMax) * (CH.b - CH.t);

  // Catmull-Rom → cubic Bézier for a soft, natural curve
  function smoothPath(pts) {
    let d = 'M' + pts[0][0].toFixed(2) + ' ' + pts[0][1].toFixed(2);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += 'C' + c1x.toFixed(2) + ' ' + c1y.toFixed(2) + ' ' + c2x.toFixed(2) + ' ' + c2y.toFixed(2) + ' ' + p2[0].toFixed(2) + ' ' + p2[1].toFixed(2);
    }
    return d;
  }

  function setText(node, s) { if (node.textContent !== s) node.textContent = s; }

  function formatPayback(v) {
    return v > 20.05 ? '> 20' : SW.fmt(v, 1);
  }

  /* ---------- render one frame */
  function render(d) {
    const f = SW.fmt;
    setText(el.rSavings, f(Math.round(d.savings)));
    setText(el.mSavings, f(Math.round(d.savings)));
    setText(el.rKwp, f(d.kwp, 1));
    setText(el.rProd, f(Math.round(d.production / 10) * 10));
    setText(el.rPayback, formatPayback(d.payback));
    setText(el.rTotal, f(Math.round(d.total20 / 10) * 10));
    setText(el.rInvest, f(Math.round(d.investment / 10) * 10) + ' €');
    setText(el.rBattery, d.batteryKwh < 0.05 ? SW.t('res.none') : f(d.batteryKwh, 1) + ' kWh');
    setText(el.rShare, f(Math.round(d.share)) + ' %');

    // chart
    const pts = d.cum.map((v, i) => [xFor(i), yFor(v, d.yMax)]);
    const line = smoothPath(pts);
    el.cLine.setAttribute('d', line);
    el.cArea.setAttribute('d', line + 'L' + CH.r + ' ' + CH.b + 'L' + CH.l + ' ' + CH.b + 'Z');

    const invY = yFor(d.investment, d.yMax);
    el.cInv.setAttribute('transform', 'translate(0 ' + invY.toFixed(2) + ')');
    setText(el.cInvLabel, f(Math.round(d.investment / 10) * 10) + ' €');

    const pb = Math.min(d.payback, 20);
    const bx = xFor(pb);
    el.cBE.setAttribute('transform', 'translate(' + bx.toFixed(2) + ' ' + invY.toFixed(2) + ')');
    el.cBE.style.opacity = d.beAlpha.toFixed(3);
    setText(el.cBELabel, SW.t('res.breakEven', { y: f(Math.min(d.payback, 20), 1) }));
    // keep the label inside the chart: slide it left near the right edge
    const labelW = el.cBELabel.textContent.length * 0.6 * 12 * chartScale; // mono ≈ 0.6em per char
    const dx = Math.min(10, CH.w - 6 - bx - labelW);
    el.cBELabel.setAttribute('transform', 'translate(' + (dx - 10).toFixed(2) + ' 0)');
  }

  /* ---------- tween engine: one tween drives every number + the chart */
  let shown = null;
  let tween = null;
  let srTimer = 0;

  function update(animate) {
    readInputs();
    const r = computeSolar(state);
    renderInputs(r);
    if (SW.emitCalc) SW.emitCalc(Object.assign({}, state), r);
    const target = toDisplay(r);

    if (!shown || !animate || !SW.motion) {
      if (tween) tween.kill();
      shown = target;
      render(shown);
    } else {
      const from = shown;
      const proxy = { t: 0 };
      if (tween) tween.kill();
      tween = gsap.to(proxy, {
        t: 1, duration: 0.75, ease: 'power3.out',
        onUpdate: () => { shown = lerpDisplay(from, target, proxy.t); render(shown); },
        onComplete: () => { shown = target; render(shown); }
      });
    }

    clearTimeout(srTimer);
    srTimer = setTimeout(() => {
      el.srLive.textContent = SW.t('res.sr', {
        kwp: SW.fmt(r.kwp, 1),
        savings: SW.fmt(Math.round(r.savings)),
        payback: isFinite(r.payback) ? SW.fmt(r.payback, 1) : '> 20'
      });
    }, 900);
  }

  if ('ResizeObserver' in window && chartSvg) new ResizeObserver(syncChartScale).observe(chartSvg);

  /* ---------- events */
  // the request form shows "example values" until the user changes anything here
  const touch = () => { SW.calcTouched = true; };
  el.form.addEventListener('input', touch);
  el.form.addEventListener('change', touch);
  el.kwh.addEventListener('input', () => update(true));
  el.bill.addEventListener('input', () => update(true));
  el.roof.addEventListener('input', () => update(true));
  el.form.addEventListener('change', (e) => {
    if (e.target.type !== 'range' && e.target !== el.billMode) update(true);
  });
  el.form.addEventListener('submit', (e) => e.preventDefault());

  el.billMode.addEventListener('change', () => {
    const on = el.billMode.checked;
    if (on) {
      el.bill.value = kwhToBill(+el.kwh.value);
    } else {
      el.kwh.value = clamp(Math.round(billToKwh(+el.bill.value) / 100) * 100, RANGE.kwh.min, RANGE.kwh.max);
    }
    el.paneKwh.classList.toggle('is-active', !on);
    el.paneBill.classList.toggle('is-active', on);
    el.paneKwh.setAttribute('aria-hidden', String(on));
    el.paneBill.setAttribute('aria-hidden', String(!on));
    el.kwh.tabIndex = on ? -1 : 0;
    el.bill.tabIndex = on ? 0 : -1;
    update(true);
  });

  SW.onLang(() => {
    setText(el.chartXEnd, '20 ' + SW.t('res.yearsShort'));
    update(false);
  });

  /* ---------- initial render: start from zero, count up when visible */
  setText(el.chartXEnd, '20 ' + SW.t('res.yearsShort'));
  readInputs();
  const initial = computeSolar(state);
  renderInputs(initial);
  if (SW.emitCalc) SW.emitCalc(Object.assign({}, state), initial);
  const zero = toDisplay(initial);
  ['savings', 'kwp', 'production', 'payback', 'total20', 'investment', 'batteryKwh', 'share'].forEach((k) => { zero[k] = 0; });
  zero.cum = zero.cum.map(() => 0);
  zero.beAlpha = 0;

  // count-up starts when the result card – or, on phones, the savings bar – first shows
  let startCountUp = () => {};
  if (SW.motion && 'IntersectionObserver' in window) {
    shown = zero;
    render(shown);
    gsap.set(el.chartReveal, { scaleX: 0, transformOrigin: '0% 50%' });
    let started = false;
    startCountUp = () => {
      if (started) return;
      started = true;
      io.disconnect();
      gsap.to(el.chartReveal, { scaleX: 1, duration: 1.6, ease: 'power2.inOut', delay: 0.2 });
      update(true);
    };
    const io = new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting)) startCountUp();
    }, { threshold: 0.25 });
    io.observe(el.result);
  } else {
    update(false);
  }

  /* ---------- mobile sticky savings bar */
  if ('IntersectionObserver' in window && el.mbar) {
    let inCalc = false, resultVisible = false;
    const sync = () => {
      const on = inCalc && !resultVisible;
      el.mbar.classList.toggle('is-visible', on);
      if (on) startCountUp();
    };
    new IntersectionObserver((en) => { inCalc = en[0].isIntersecting; sync(); }, { rootMargin: '-30% 0px -20% 0px' }).observe(el.form);
    new IntersectionObserver((en) => { resultVisible = en[0].isIntersecting; sync(); }, { threshold: 0.12 }).observe(el.result);
  }

  /* the bar floats over the page bottom: a control the user is about to use never
     stays behind it – nudge it up just enough (focus from keyboard or a tap) */
  if (el.mbar && el.form) {
    const bar = el.mbar.querySelector('.mbar__inner');
    const clear = (e) => {
      if (!el.mbar.classList.contains('is-visible')) return;
      // hidden radios/checkboxes: what the user sees is their label (chip, toggle)
      const t = e.target.closest('label') || e.target;
      const r = t.getBoundingClientRect(), top = bar.getBoundingClientRect().top - 12;
      if (r.bottom > top && r.top < window.innerHeight) {
        window.scrollBy({ top: r.bottom - top, behavior: SW.reduced ? 'auto' : 'smooth' });
      }
    };
    el.form.addEventListener('focusin', clear);
    el.form.addEventListener('pointerdown', clear, { passive: true });
  }

  /* "Vorschau ↑" in the bar: back up to the (non-sticky) preview panel */
  const toPreview = $('mPreview'), previewPanel = $('preview');
  if (toPreview && previewPanel) {
    toPreview.addEventListener('click', () => {
      previewPanel.scrollIntoView({ behavior: SW.reduced ? 'auto' : 'smooth', block: 'start' });
    });
  }
})();
