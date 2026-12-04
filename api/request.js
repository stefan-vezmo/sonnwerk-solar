// =========================================================
// api/request.js — Vercel serverless function (POST /api/request)
// ---------------------------------------------------------
// Receives a quote + on-site appointment request from the website,
// re-validates everything (postcode, roof type, owner, timing, name,
// phone, email, appointment slot, consent, honeypot, calculator inputs),
// recalculates the solar figures from the raw calculator inputs with the
// same CONFIG as js/calculator.js (numbers sent by the browser are never
// used), and emails the owner via Resend.
//
// Environment variables (Vercel → Project → Settings → Environment
// Variables; never put real values in the repo):
//   RESEND_API_KEY   required: Resend API key ("re_…")
//   OWNER_EMAIL      required: inbox that receives requests
//
// Sender is onboarding@resend.dev (Resend's shared test sender: until a
// domain is verified in Resend it only delivers to the email address of
// the Resend account owner, so OWNER_EMAIL must be that address).
//
// No npm packages: Node 18+ has fetch built in.
// =========================================================

const RESEND_URL = "https://api.resend.com/emails";
const FROM = "Sonnwerk Website <onboarding@resend.dev>";

// ---------------------------------------------------------
// CONFIG + computeSolar: must match js/calculator.js (DEMO values)
// ---------------------------------------------------------
const CONFIG = {
  electricityPrice: 0.35,
  priceIncrease: 0.02,
  feedInTariff: 0.078,
  specificYield: 950,
  orientationFactor: { s: 1, se: 0.95, sw: 0.95, ew: 0.82, n: 0.60 },
  roofAreaPerKwp: 5.5,
  sizingFactor: 1.2,
  systemCostPerKwp: 1400,
  batteryCostPerKwh: 700,
  batteryKwhPerKwp: 1,
  batteryMaxKwh: 15,
  selfConsumption: { base: 0.30, withBattery: 0.65, eCar: 0.08, heatPump: 0.05, max: 0.80 },
  extraConsumption: { eCar: 2500, heatPump: 3500 },
  degradation: 0.005,
  years: 20,
};

export function computeSolar(input) {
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

  function yearResult(year) {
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
    production: first.prod, selfUsed: first.selfUsed, fedIn: first.fedIn,
    savings: first.savings, payback, total20: cumulative[C.years], cumulative,
  };
}

// ---------------------------------------------------------
// Form options: must match index.html / js/request.js
// ---------------------------------------------------------
const CALC_LIMITS = { consumption: [1500, 10000], roofArea: [15, 100] };
const ORIENT = { s: "Süd", se: "Südost", sw: "Südwest", ew: "Ost/West", n: "Nord-geneigt" };
const ROOF = { gable: "Satteldach", flat: "Flachdach", mono: "Pultdach", hip: "Walmdach", unsure: "Weiß nicht" };
const TIMING = { asap: "So schnell wie möglich", soon: "In 3–6 Monaten", info: "Nur informieren" };
const AREA_PREFIXES = ["86", "87", "89"];
const SLOT_TIMES = ["09:00", "11:00", "14:00", "16:00"];
const WORKING_DAYS = 10;
const TZ = "Europe/Berlin";

// =========================================================
// Helpers
// =========================================================
function clean(value, max) {
  return String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max);
}
function cleanMultiline(value, max) {
  return String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim().slice(0, max);
}
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length <= 120;
// Phone: digits, spaces, +, /, -, (); 7–15 digits in total (German landline or mobile, or international)
function phoneOk(s) {
  if (!/^\+?[0-9\s()\/-]{6,24}$/.test(s)) return false;
  const digits = s.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}
const nf = (n, d = 0) => new Intl.NumberFormat("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);
// Logs never contain the API key or the owner address, even if Resend echoes them back.
const redact = (text, ...secrets) => secrets.filter((x) => x && x.length > 3)
  .reduce((t, x) => t.split(x).join("[redacted]"), String(text || "")).slice(0, 2000);
const receivedDe = (iso) => (iso ? new Intl.DateTimeFormat("de-DE", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) + " Uhr" : "–");
const inAreaCheck = (plz) => AREA_PREFIXES.includes(plz.slice(0, 2));

function reply(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

// ---- Berlin time + working days (Mon–Fri; public holidays are not considered in this demo)
function berlinNow(date = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, minutes: (+p.hour % 24) * 60 + +p.minute };
}
const isoOf = (dt) => dt.toISOString().slice(0, 10);
export function workingDays(now = berlinNow(), n = WORKING_DAYS) {
  const out = [];
  for (let i = 1; out.length < n && i < 40; i++) {
    const dt = new Date(Date.UTC(now.y, now.m - 1, now.d + i));
    const wd = dt.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(isoOf(dt));
  }
  return out;
}

// Appointment: { type: "callback" } or { type: "slot", date: "YYYY-MM-DD", time: "HH:MM" }
export function checkAppointment(a, now = berlinNow()) {
  if (!a || typeof a !== "object") return { error: "appointment" };
  if (a.type === "callback") return { label: "Rückruf gewünscht (kein fester Termin)", callback: true };
  if (a.type !== "slot") return { error: "appointment" };
  const date = clean(a.date, 10), time = clean(a.time, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !SLOT_TIMES.includes(time)) return { error: "appointment" };
  const days = workingDays(now);
  const todayIso = isoOf(new Date(Date.UTC(now.y, now.m - 1, now.d)));
  let ok = days.includes(date);
  // grace for a page loaded yesterday: today's slot still counts if it is more than an hour away
  if (!ok && date === todayIso) {
    const wd = new Date(date + "T00:00:00Z").getUTCDay();
    const [h, m] = time.split(":").map(Number);
    ok = wd !== 0 && wd !== 6 && h * 60 + m > now.minutes + 60;
  }
  if (!ok) return { error: "slotGone" };
  const dt = new Date(date + "T12:00:00Z");
  const label = new Intl.DateTimeFormat("de-DE", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(dt);
  return { label: `${label}, ${time} Uhr`, callback: false, date, time };
}

function intIn(v, [min, max]) {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}
const bool = (v) => (v === true || v === false ? v : null);

// Lead quality: owner + timeframe at a glance
export function leadQuality(owner, timing) {
  if (!owner) return { label: "KALT", note: "kein Eigentümer" };
  if (timing === "asap") return { label: "HEISS", note: "Eigentümer, will schnell starten" };
  if (timing === "soon") return { label: "WARM", note: "Eigentümer, Start in 3–6 Monaten" };
  if (timing === "info") return { label: "LAUWARM", note: "Eigentümer, möchte sich erst informieren" };
  return { label: "WARM", note: "Eigentümer, Zeitrahmen offen" };
}

// ---- light rate limit (per IP, in memory: resets when the function instance is recycled)
const RATE = { windowMs: 10 * 60 * 1000, max: 5 };
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < RATE.windowMs);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > RATE.max;
}

// =========================================================
// Validation: returns { errors } (field → code) or { lead }
// =========================================================
export function validate(data, now = berlinNow()) {
  const errors = {};
  const c = data.calc && typeof data.calc === "object" ? data.calc : {};
  const calc = {
    consumption: intIn(c.consumption, CALC_LIMITS.consumption),
    roofArea: intIn(c.roofArea, CALC_LIMITS.roofArea),
    orientation: Object.prototype.hasOwnProperty.call(ORIENT, c.orientation) ? c.orientation : null,
    battery: bool(c.battery), eCar: bool(c.eCar), heatPump: bool(c.heatPump),
  };
  if (Object.values(calc).some((v) => v === null)) errors.calc = "calc";

  const postcode = clean(data.postcode, 5);
  if (!/^\d{5}$/.test(postcode)) errors.postcode = "postcode";
  const roofType = Object.prototype.hasOwnProperty.call(ROOF, data.roofType) ? data.roofType : "";
  if (!roofType) errors.roofType = "roofType";
  const owner = data.owner === "yes" ? true : data.owner === "no" ? false : null;
  if (owner === null) errors.owner = "owner";
  const timing = data.timing == null || data.timing === "" ? "" : (Object.prototype.hasOwnProperty.call(TIMING, data.timing) ? data.timing : null);
  if (timing === null) errors.timing = "timing";

  const name = clean(data.name, 100);
  if (name.length < 2) errors.name = "name";
  const phone = clean(data.phone, 30);
  if (!phoneOk(phone)) errors.phone = "phone";
  const email = clean(data.email, 120);
  if (!isEmail(email)) errors.email = "email";
  const appt = checkAppointment(data.appointment, now);
  if (appt.error) errors.appointment = appt.error;
  const message = cleanMultiline(data.message, 1000);
  if (data.consent !== true) errors.consent = "consent";

  if (Object.keys(errors).length) return { errors };
  return {
    lead: {
      calc, result: computeSolar(calc), calcTouched: data.calcTouched === true,
      postcode, inArea: inAreaCheck(postcode), roofType, owner, timing,
      name, phone, email, appt, message,
    },
  };
}

// =========================================================
// Email
// =========================================================
export function buildEmail(L) {
  const r = L.result, c = L.calc;
  const subject = `Neue PV-Anfrage – ${nf(r.kwp, 1)} kWp${c.battery ? " + Speicher" : ""} – ${L.postcode}${L.inArea ? "" : " – AUSSERHALB GEBIET"}`;
  const q = leadQuality(L.owner, L.timing);
  const qColor = { HEISS: "#FF7A1A", WARM: "#F2B33D", LAUWARM: "#C9C2B8", KALT: "#C9C2B8" }[q.label];
  const payback = isFinite(r.payback) ? `${nf(r.payback, 1)} Jahre` : "über 20 Jahre";
  const extras = [c.eCar && "E-Auto", c.heatPump && "Wärmepumpe"].filter(Boolean).join(", ") || "keine";
  const telHref = "tel:" + L.phone.replace(/[^\d+]/g, "");

  const row = (k, v) =>
    `<tr><td style="padding:9px 0;border-bottom:1px solid #E8E2D8;color:#6B6E73;font-size:14px;width:190px;vertical-align:top">${escapeHtml(k)}</td>` +
    `<td style="padding:9px 0;border-bottom:1px solid #E8E2D8;color:#17181A;font-size:15px;vertical-align:top">${v}</td></tr>`;
  const head = (t) => `<tr><td style="padding:22px 28px 4px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#6B6E73">${escapeHtml(t)}</td></tr>`;
  const table = (rows) => `<tr><td style="padding:0 28px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table></td></tr>`;
  const e = escapeHtml;

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(subject)}</title></head><body style="margin:0;background:#F6F3EE;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F6F3EE;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:16px;overflow:hidden">
  <tr><td style="background:#17181A;color:#F6F3EE;padding:22px 28px">
    <div style="font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#FF7A1A">Neue PV-Anfrage${L.inArea ? "" : " · Außerhalb Gebiet"}</div>
    <div style="font-size:24px;font-weight:800;margin-top:6px">${nf(r.kwp, 1)} kWp${c.battery ? " + " + nf(r.batteryKwh, 1) + " kWh Speicher" : ""} · PLZ ${e(L.postcode)}</div>
  </td></tr>
  <tr><td style="padding:18px 28px 0">
    <div style="display:inline-block;background:${qColor};color:#17181A;font-weight:800;font-size:13px;padding:6px 12px;border-radius:999px">Lead-Qualität: ${q.label}</div>
    <div style="margin-top:8px;font-size:14px;color:#17181A">Eigentümer: <b>${L.owner ? "Ja" : "Nein"}</b> · Zeitrahmen: <b>${e(L.timing ? TIMING[L.timing] : "keine Angabe")}</b> <span style="color:#6B6E73">(${e(q.note)})</span></div>
  </td></tr>
  ${head("Kontakt")}
  ${table(
    row("Name", `<b>${e(L.name)}</b>`) +
    row("Telefon", `<a href="${e(telHref)}" style="color:#17181A">${e(L.phone)}</a>`) +
    row("E-Mail", `<a href="mailto:${e(L.email)}" style="color:#17181A">${e(L.email)}</a>`) +
    row(L.appt.callback ? "Rückruf" : "Vor-Ort-Termin", `<b>${e(L.appt.label)}</b>`)
  )}
  ${head("Haus")}
  ${table(
    row("Postleitzahl", `${e(L.postcode)}${L.inArea ? " (im Gebiet)" : ` <b style="color:#C2410C">– außerhalb des Gebiets (86/87/89)</b>`}`) +
    row("Dachform", e(ROOF[L.roofType])) +
    row("Eigentümer", L.owner ? "Ja" : "Nein") +
    row("Zeitrahmen", e(L.timing ? TIMING[L.timing] : "keine Angabe"))
  )}
  ${head("Berechnung (serverseitig neu gerechnet)")}
  ${table(
    row("Stromverbrauch", `${nf(c.consumption)} kWh/Jahr${r.consumption !== c.consumption ? ` (mit Zusatzverbrauchern ${nf(r.consumption)} kWh)` : ""}`) +
    row("Dachausrichtung", e(ORIENT[c.orientation])) +
    row("Nutzbare Dachfläche", `${nf(c.roofArea)} m²`) +
    row("Zusätzliche Verbraucher", e(extras)) +
    row("Anlagengröße", `<b>${nf(r.kwp, 1)} kWp</b>`) +
    row("Speicher", c.battery ? `${nf(r.batteryKwh, 1)} kWh` : "Nein") +
    row("Jahresertrag", `${nf(Math.round(r.production / 10) * 10)} kWh`) +
    row("Eigenverbrauch", `${nf(Math.round(r.share * 100))} %`) +
    row("Ersparnis pro Jahr", `<b>${nf(Math.round(r.savings))} €</b>`) +
    row("Investition", `${nf(Math.round(r.investment / 10) * 10)} €`) +
    row("Amortisation", payback) +
    row("Ersparnis in 20 Jahren", `${nf(Math.round(r.total20 / 10) * 10)} €`) +
    row("Werte", L.calcTouched ? "vom Kunden im Rechner eingestellt" : "Beispielwerte (Rechner nicht benutzt)")
  )}
  ${head("Nachricht")}
  <tr><td style="padding:6px 28px 24px;font-size:15px;color:#17181A;white-space:pre-wrap">${L.message ? e(L.message) : "–"}</td></tr>
  <tr><td style="padding:14px 28px 22px;border-top:1px solid #E8E2D8;font-size:12px;line-height:1.5;color:#6B6E73">
    Datenschutz-Einwilligung: erteilt · Eingegangen: ${e(receivedDe(L.receivedAt))}<br>Demo-Rechnung mit Beispielwerten (DEMO CONFIG).
  </td></tr>
</table></td></tr></table></body></html>`;

  const text = [
    subject, "",
    `Lead-Qualität: ${q.label} – Eigentümer: ${L.owner ? "Ja" : "Nein"} / Zeitrahmen: ${L.timing ? TIMING[L.timing] : "keine Angabe"}`, "",
    `${L.name} · ${L.phone} · ${L.email}`,
    `${L.appt.callback ? "Rückruf" : "Vor-Ort-Termin"}: ${L.appt.label}`, "",
    `PLZ: ${L.postcode}${L.inArea ? "" : " (AUSSERHALB GEBIET)"} · Dach: ${ROOF[L.roofType]}`, "",
    `Verbrauch: ${nf(c.consumption)} kWh · Ausrichtung: ${ORIENT[c.orientation]} · Fläche: ${nf(c.roofArea)} m² · Extras: ${extras}`,
    `Anlage: ${nf(r.kwp, 1)} kWp · Speicher: ${c.battery ? nf(r.batteryKwh, 1) + " kWh" : "Nein"} · Ertrag: ${nf(Math.round(r.production / 10) * 10)} kWh`,
    `Eigenverbrauch: ${nf(Math.round(r.share * 100))} % · Ersparnis/Jahr: ${nf(Math.round(r.savings))} € · Investition: ${nf(Math.round(r.investment / 10) * 10)} €`,
    `Amortisation: ${payback} · 20 Jahre: ${nf(Math.round(r.total20 / 10) * 10)} €`, "",
    `Nachricht: ${L.message || "–"}`,
  ].join("\n");

  return { subject, html, text };
}

// =========================================================
// Handler
// =========================================================
export default async function handler(req, res) {
  // GET = health check: says whether the env vars are present (never their values).
  if (req.method === "GET") {
    return reply(res, 200, {
      ok: true, service: "sonnwerk request form",
      configured: { RESEND_API_KEY: Boolean(process.env.RESEND_API_KEY), OWNER_EMAIL: Boolean(process.env.OWNER_EMAIL) },
      from: FROM,
    });
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return reply(res, 405, { ok: false, error: "method" });
  }
  let data = req.body;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch { data = null; }
  }
  if (!data || typeof data !== "object") return reply(res, 400, { ok: false, error: "invalid" });

  // Honeypot: people never see this field; bots fill it. Pretend it worked.
  if (clean(data.website, 200) !== "") return reply(res, 200, { ok: true });

  const ip = clean(String((req.headers && req.headers["x-forwarded-for"]) || "").split(",")[0], 64) || "unknown";
  if (rateLimited(ip)) return reply(res, 429, { ok: false, error: "rate" });

  const v = validate(data);
  if (v.errors) return reply(res, 400, { ok: false, error: "fields", errors: v.errors });

  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.OWNER_EMAIL;
  if (!apiKey || !to) {
    console.error("Missing env var(s):", !apiKey ? "RESEND_API_KEY" : "", !to ? "OWNER_EMAIL" : "");
    return reply(res, 500, { ok: false, error: "config", missing: [!apiKey && "RESEND_API_KEY", !to && "OWNER_EMAIL"].filter(Boolean) });
  }

  const lead = { ...v.lead, receivedAt: new Date().toISOString() };
  const mail = buildEmail(lead);
  try {
    const r = await fetch(RESEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to: [to], reply_to: lead.email, subject: mail.subject, html: mail.html, text: mail.text }),
    });
    if (!r.ok) {
      const raw = await r.text().catch(() => "");
      console.error("Resend error", r.status, redact(raw, apiKey, to));
      // Only Resend's status and error name go back to the browser; the full message
      // (it can contain the owner's address) stays in the Vercel logs.
      let name = "";
      try { name = String(JSON.parse(raw).name || ""); } catch { /* not JSON */ }
      name = /^[a-z_]{1,60}$/.test(name) ? name : "";   // only an error code like "validation_error", never free text
      return reply(res, 502, { ok: false, error: "send", resendStatus: r.status, resendError: name });
    }
  } catch (err) {
    console.error("Resend request failed", redact(String((err && err.message) || err), apiKey, to));
    return reply(res, 502, { ok: false, error: "send", resendStatus: 0 });
  }

  const r = lead.result;
  return reply(res, 200, {
    ok: true,
    request: {
      kwp: r.kwp, savings: Math.round(r.savings), batteryKwh: r.batteryKwh,
      inArea: lead.inArea, appointment: lead.appt.callback ? null : { date: lead.appt.date, time: lead.appt.time },
    },
  });
}
