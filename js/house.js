/* ==========================================================================
   Sonnwerk – isometric live house
   - builds the house SVG (true isometric projection, 1 unit = 1 m)
   - setState(): panels / orientation / battery / e-car / heat pump
   - setFlows(): energy-flow labels, line widths, particle speeds
   - one shared requestAnimationFrame loop for all particles
   - wires the hero house, the calculator preview and the hero → calculator flight
   Animations touch transform + opacity only (flow-line geometry aside).
   ========================================================================== */
(function () {
  'use strict';

  const SW = window.SW;
  if (!SW || typeof computeSolar !== 'function') return;
  const gsap = SW.gsap;
  const ST = window.ScrollTrigger;

  /* ------------------------------------------------------------ palette */
  const C = {
    wall: '#EFE9E0', wallShade: '#E2DAD0', roof: '#2A2C30', panel: '#1E2A3A',
    accent: '#FF7A1A', light: '#F6F3EE', ink: '#17181A'
  };
  const SH = (a) => `rgba(42,44,48,${a})`;   // transparent charcoal (shadows)
  const LT = (a) => `rgba(246,243,238,${a})`; // transparent off-white (highlights)

  /* --------------------------------------------------------- projection */
  const S = 16;                                   // px per metre
  const CX = Math.cos(Math.PI / 6) * S, CY = 0.5 * S;
  const VB = { x: -262, y: -240, w: 584, h: 532 };
  const P = (x, y, z = 0) => [(x - y) * CX, (x + y) * CY - z * S];
  const r2 = (n) => Math.round(n * 100) / 100;
  const pt = (p) => r2(p[0]) + ',' + r2(p[1]);
  const poly = (list, attrs) =>
    `<polygon points="${list.map((q) => pt(P(q[0], q[1], q[2] || 0))).join(' ')}" ${attrs || ''}/>`;
  const mat = (a, b, c, d, o) => `matrix(${r2(a)} ${r2(b)} ${r2(c)} ${r2(d)} ${r2(o[0])} ${r2(o[1])})`;
  // Face matrices: draw in local metres (u right, w/v up) and land on a plane.
  const M = {
    front: (x, y, z) => mat(CX, CY, 0, -S, P(x, y, z)),   // plane y = const · u → +x
    side: (x, y, z) => mat(-CX, CY, 0, -S, P(x, y, z)),   // plane x = const · u → +y
    top: (x, y, z) => mat(CX, CY, -CX, CY, P(x, y, z))    // plane z = const
  };

  /* ------------------------------------------------------------ house */
  const H = { L: 12, D: 8, W: 5.8, RY: 4, RZ: 9.4, OH: 0.35 };
  const RISE = H.RZ - H.W, RUN = H.RY, SLOPE = Math.hypot(RISE, RUN);
  const EZ = H.W - H.OH * RISE / RUN;
  const SU = { dy: -RUN / SLOPE, dz: RISE / SLOPE };     // one metre up the front roof plane
  const ROOF_LEN = (RUN + H.OH) / RUN * SLOPE;
  const ROOF_W = H.L + 2 * H.OH;
  const roofMatrix = mat(CX, CY, -SU.dy * CX, SU.dy * CY - SU.dz * S, P(-H.OH, H.D + H.OH, EZ));
  const roofPt = (u, v) => P(-H.OH + u, H.D + H.OH + v * SU.dy, EZ + v * SU.dz);

  const PANEL = { cols: 6, rows: 4, w: 1.75, h: 1.02, gap: 0.1 };
  const MAX_PANELS = PANEL.cols * PANEL.rows;
  const KWP_PER_PANEL = 0.43;
  const PU0 = (ROOF_W - (PANEL.cols * PANEL.w + (PANEL.cols - 1) * PANEL.gap)) / 2;
  const PV0 = 0.5;

  // Sun position (viewBox), direction towards the sun (world) and panel glow.
  const ORIENT = {
    s:  { sun: [-96, -160], dir: [0, 1, 1.25], glow: 1 },
    se: { sun: [16, -202], dir: [0.75, 0.75, 1.3], glow: 0.85 },
    sw: { sun: [-152, -94], dir: [-0.75, 0.75, 1.1], glow: 0.85 },
    ew: { sun: [152, -120], dir: [1, 0.1, 0.9], glow: 0.5 },
    n:  { sun: [128, -60], dir: [0, -1, 0.75], glow: 0.1 }
  };

  /* ------------------------------------------------------------ flows */
  const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const cubic = (a, b, c1, c2) => [a, add(a, c1), add(b, c2), b];
  const straight = (a, b) => [a, [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3],
    [a[0] + 2 * (b[0] - a[0]) / 3, a[1] + 2 * (b[1] - a[1]) / 3], b];
  function bez(p, t) {
    const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0],
            a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]];
  }
  const dPath = (p) => `M${pt(p[0])}C${pt(p[1])} ${pt(p[2])} ${pt(p[3])}`;
  function bezLen(p) {
    let L = 0, prev = p[0];
    for (let i = 1; i <= 14; i++) { const q = bez(p, i / 14); L += Math.hypot(q[0] - prev[0], q[1] - prev[1]); prev = q; }
    return L;
  }

  const PROD_TARGET = roofPt(4.4, 3.2);
  const FLOW_GEOM = {
    selfUsed: cubic(roofPt(6.2, 1.0), P(6.2, 8, 2.9), [0, 26], [0, -26]),
    battery: cubic(roofPt(11.8, 2.2), P(12.35, 2.1, 2.5), [26, 4], [6, -26]),
    fedIn: cubic(P(12, 8.02, 0.5), P(17.9, 9.75, 0.95), [26, 22], [-26, 14]),
    car: cubic(P(12.15, 7.15, 1.3), P(13.25, 6.87, 0.8), [4, 20], [-4, 16])
  };
  const FLOW_KEYS = ['production', 'selfUsed', 'battery', 'fedIn', 'car'];
  const DOTS = { production: 10, selfUsed: 9, battery: 7, fedIn: 8, car: 5 };   // 39 per house
  const LABEL_KEYS = ['production', 'selfUsed', 'battery', 'fedIn'];
  const LABEL_AT = { selfUsed: [[-128, 8], 'r'], battery: [[172, 76], 'l'], fedIn: [[132, 222], 'l'] };
  const REF = 9000; // kWh that maps to "full" line width / speed

  /* ---------------------------------------------------------- shadows */
  function hull(points) {
    const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
  }
  function shadowPath(dir) {
    const o = H.OH;
    const pts = [[0, 0, 0], [12, 0, 0], [12, 8, 0], [0, 8, 0],
      [-o, -o, EZ], [12 + o, -o, EZ], [12 + o, 8 + o, EZ], [-o, 8 + o, EZ],
      [-o, H.RY, H.RZ], [12 + o, H.RY, H.RZ]];
    const g = pts.map(([x, y, z]) => [x - z * dir[0] / dir[2], y - z * dir[1] / dir[2]]);
    return 'M' + hull(g).map(([x, y]) => pt(P(x, y, 0))).join('L') + 'Z';
  }

  /* ------------------------------------------------------- SVG pieces */
  function win(u, w, wd, ht, div) {
    div = div || 1;
    let g = `<rect x="${u}" y="${w}" width="${wd}" height="${ht}" fill="${C.roof}"/>`;
    g += `<polygon points="${r2(u + wd * 0.08)},${w} ${r2(u + wd * 0.34)},${w} ${r2(u + wd * 0.62)},${r2(w + ht)} ${r2(u + wd * 0.36)},${r2(w + ht)}" fill="${LT(0.08)}"/>`;
    let d = '';
    for (let i = 1; i < div; i++) d += `M${r2(u + wd * i / div)} ${w}V${r2(w + ht)}`;
    if (d) g += `<path d="${d}" stroke="${LT(0.3)}" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    g += `<rect x="${r2(u - 0.08)}" y="${r2(w - 0.1)}" width="${r2(wd + 0.16)}" height=".1" fill="${C.light}"/>`;
    return g;
  }

  function tree(q, x, y, trunk, r) {
    const base = P(x, y, 0), top = P(x, y, trunk), c = P(x, y, trunk + r * 0.8);
    return `<ellipse cx="${r2(base[0] + r * 6)}" cy="${r2(base[1] + 2)}" rx="${r2(r * S * 1.05)}" ry="${r2(r * S * 0.5)}" fill="${SH(0.1)}"/>`
      + `<path d="M${pt(base)}L${pt(top)}" stroke="${C.roof}" stroke-width="2.2" stroke-linecap="round"/>`
      + `<circle cx="${r2(c[0])}" cy="${r2(c[1])}" r="${r2(r * S)}" fill="url(#${q('sphere')})"/>`;
  }
  function bush(q, x, y, r) {
    const c = P(x, y, r * 0.85), base = P(x, y, 0);
    return `<ellipse cx="${r2(base[0] + 3)}" cy="${r2(base[1] + 1)}" rx="${r2(r * S * 1.1)}" ry="${r2(r * S * 0.5)}" fill="${SH(0.1)}"/>`
      + `<circle cx="${r2(c[0])}" cy="${r2(c[1])}" r="${r2(r * S)}" fill="url(#${q('sphere')})"/>`;
  }
  function fence(segs) {
    let d = '';
    for (const [a, b] of segs) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.round(len / 1.1));
      for (let i = 0; i <= n; i++) {
        const x = a[0] + (b[0] - a[0]) * i / n, y = a[1] + (b[1] - a[1]) * i / n;
        d += `M${pt(P(x, y, 0))}L${pt(P(x, y, 1.05))}`;
      }
      for (const z of [0.42, 0.9]) d += `M${pt(P(a[0], a[1], z))}L${pt(P(b[0], b[1], z))}`;
    }
    return `<path d="${d}" fill="none" stroke="${SH(0.5)}" stroke-width="1.1" stroke-linecap="round"/>`;
  }

  function build(id) {
    const q = (s) => `${id}-${s}`;
    const url = (s) => `url(#${q(s)})`;
    const X0 = -2.5, X1 = 19.5, Y0 = -2.5, Y1 = 14.3, T = 0.7;
    const plateTop = [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]];
    let s = '';

    s += `<defs>
      <radialGradient id="${q('sky')}"><stop offset="0" stop-color="${C.accent}" stop-opacity=".15"/><stop offset=".7" stop-color="${C.accent}" stop-opacity=".07"/><stop offset="1" stop-color="${C.accent}" stop-opacity=".025"/></radialGradient>
      <radialGradient id="${q('halo')}"><stop offset="0" stop-color="${C.accent}" stop-opacity=".5"/><stop offset=".45" stop-color="${C.accent}" stop-opacity=".16"/><stop offset="1" stop-color="${C.accent}" stop-opacity="0"/></radialGradient>
      <radialGradient id="${q('ground')}"><stop offset="0" stop-color="${C.roof}" stop-opacity=".22"/><stop offset="1" stop-color="${C.roof}" stop-opacity="0"/></radialGradient>
      <radialGradient id="${q('sphere')}" cx=".36" cy=".3" r=".78"><stop offset="0" stop-color="${C.light}"/><stop offset=".5" stop-color="${C.wall}"/><stop offset="1" stop-color="${C.wallShade}"/></radialGradient>
      <radialGradient id="${q('bloom')}"><stop offset="0" stop-color="${C.accent}" stop-opacity=".3"/><stop offset="1" stop-color="${C.accent}" stop-opacity="0"/></radialGradient>
      <clipPath id="${q('plate')}">${poly(plateTop)}</clipPath>
    </defs>`;

    /* sky + sun */
    s += `<circle cx="20" cy="-64" r="170" fill="${url('sky')}"/>`;
    s += `<g id="${q('sun')}" class="h-sun" transform="translate(${ORIENT.s.sun[0]} ${ORIENT.s.sun[1]})"><circle class="sun-halo" r="48" fill="${url('halo')}"/><circle r="14.5" fill="${C.accent}"/></g>`;

    /* ground: soft shadow + plate */
    s += `<ellipse cx="40" cy="172" rx="300" ry="112" fill="${url('ground')}"/>`;
    s += poly([[X0, Y1, 0], [X1, Y1, 0], [X1, Y1, -T], [X0, Y1, -T]], `fill="${C.wallShade}"`);
    s += poly([[X0, Y1, 0], [X1, Y1, 0], [X1, Y1, -T], [X0, Y1, -T]], `fill="${SH(0.07)}"`);
    s += poly([[X1, Y0, 0], [X1, Y1, 0], [X1, Y1, -T], [X1, Y0, -T]], `fill="${C.wallShade}"`);
    s += poly([[X1, Y0, 0], [X1, Y1, 0], [X1, Y1, -T], [X1, Y0, -T]], `fill="${SH(0.16)}"`);
    s += poly(plateTop, `fill="${C.wallShade}"`);
    s += poly(plateTop, `fill="${SH(0.035)}"`);
    s += `<path d="M${pt(P(X0, Y1))}L${pt(P(X1, Y1))}L${pt(P(X1, Y0))}" fill="none" stroke="${LT(0.8)}" stroke-width="1"/>`;

    /* terrace, driveway, stepping stones */
    s += poly([[-0.8, 8], [12.3, 8], [12.3, 9.9], [-0.8, 9.9]], `fill="${C.wall}"`);
    s += poly([[12.3, 4.2], [X1, 4.2], [X1, 7.9], [12.3, 7.9]], `fill="${C.wall}"`);
    let seams = '';
    for (const x of [14.3, 16.3, 18.3]) seams += `M${pt(P(x, 4.2))}L${pt(P(x, 7.9))}`;
    s += `<path d="${seams}" stroke="${SH(0.07)}" stroke-width="1"/>`;
    for (let i = 0; i < 4; i++) {
      const y = 10.3 + i * 0.95;
      s += poly([[7.8, y], [8.8, y], [8.8, y + 0.55], [7.8, y + 0.55]], `fill="${C.wall}"`);
    }
    s += poly([[0, 8], [12, 8], [12, 8.45], [0, 8.45]], `fill="${SH(0.1)}"`);
    s += poly([[12, 0], [12.45, 0], [12.45, 8], [12, 8]], `fill="${SH(0.1)}"`);

    /* house shadows (one per orientation, crossfaded) */
    s += `<g id="${q('shadows')}" clip-path="${url('plate')}">`
      + Object.keys(ORIENT).map((o) => `<path id="${q('shadow-' + o)}" class="hshadow" data-o="${o}" d="${shadowPath(ORIENT[o].dir)}" fill="${SH(0.11)}"/>`).join('')
      + `</g>`;

    /* tree behind the house */
    s += tree(q, -1.5, 6.6, 2.4, 1.5);

    /* ---- house body */
    s += `<g id="${q('house')}">`;
    s += poly([[-H.OH, H.RY, H.RZ], [H.L + H.OH, H.RY, H.RZ], [H.L + H.OH, -H.OH, EZ], [-H.OH, -H.OH, EZ]], `fill="${C.roof}"`);
    s += poly([[-H.OH, H.RY, H.RZ], [H.L + H.OH, H.RY, H.RZ], [H.L + H.OH, -H.OH, EZ], [-H.OH, -H.OH, EZ]], `fill="${LT(0.07)}"`);

    // gable wall (shaded side)
    s += poly([[12, 0, 0], [12, 8, 0], [12, 8, H.W], [12, 4, H.RZ], [12, 0, H.W]], `fill="${C.wallShade}"`);
    s += poly([[12, 8, H.W], [12, 4, H.RZ], [12, 0, H.W], [12, 0, H.W - 0.4], [12, 4, H.RZ - 0.4], [12, 8, H.W - 0.4]], `fill="${SH(0.1)}"`);
    s += `<g transform="${M.side(12, 0, 0)}">`
      + win(2.2, 3.4, 3, 1.5, 2) + win(4.8, 0.9, 1.8, 1.4)
      + `<circle cx="4" cy="7.15" r=".42" fill="${C.roof}"/>`
      + `<rect x="0" y="0" width="8" height=".25" fill="${SH(0.07)}"/></g>`;

    // front wall (lit side)
    s += poly([[0, 8, 0], [12, 8, 0], [12, 8, H.W], [0, 8, H.W]], `fill="${C.wall}"`);
    s += `<g transform="${M.front(0, 8, 0)}">`
      + win(1.2, 0.35, 3.8, 2.3, 3) + win(9.7, 1.0, 1.5, 1.4)
      + win(1.2, 3.4, 2.4, 1.5, 2) + win(6.4, 3.4, 4.4, 1.5, 3)
      + `<rect x="7.6" y="0" width="1.25" height="2.35" fill="${C.roof}"/>`
      + `<rect x="7.78" y=".25" width=".16" height="1.85" fill="${LT(0.16)}"/>`
      + `<rect x="8.6" y="1.05" width=".06" height=".45" fill="${LT(0.75)}"/>`
      + `<rect x="0" y="${H.W - 0.45}" width="12" height=".45" fill="${SH(0.12)}"/>`
      + `<rect x="7.3" y="2.15" width="1.85" height=".3" fill="${SH(0.1)}"/>`
      + `<rect x="0" y="0" width="12" height=".25" fill="${SH(0.06)}"/></g>`;
    // door canopy
    s += poly([[7.3, 8, 2.62], [9.15, 8, 2.62], [9.15, 8.75, 2.62], [7.3, 8.75, 2.62]], `fill="${C.light}"`);
    s += poly([[7.3, 8.75, 2.62], [9.15, 8.75, 2.62], [9.15, 8.75, 2.48], [7.3, 8.75, 2.48]], `fill="${C.wallShade}"`);
    s += poly([[9.15, 8, 2.62], [9.15, 8.75, 2.62], [9.15, 8.75, 2.48], [9.15, 8, 2.48]], `fill="${SH(0.2)}"`);

    // warm bloom over the roof (follows panel glow)
    s += `<ellipse class="h-bloom" cx="${r2(roofPt(6.35, 2.8)[0])}" cy="${r2(roofPt(6.35, 2.8)[1])}" rx="150" ry="70" fill="${url('bloom')}"/>`;

    // front roof plane + panels (local roof coordinates: u along eave, v up the slope)
    let panels = '';
    for (let i = 0; i < MAX_PANELS; i++) {
      const c = i % PANEL.cols, r = Math.floor(i / PANEL.cols);
      const x = r2(PU0 + c * (PANEL.w + PANEL.gap)), y = r2(PV0 + r * (PANEL.h + PANEL.gap));
      const w = PANEL.w, h = PANEL.h;
      panels += `<g id="${q('panel-' + i)}" class="panel" style="opacity:0;visibility:hidden">`
        + `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${C.panel}" stroke="${LT(0.62)}" stroke-width=".9" vector-effect="non-scaling-stroke"/>`
        + `<path d="M${r2(x + w / 3)} ${y}V${r2(y + h)}M${r2(x + 2 * w / 3)} ${y}V${r2(y + h)}M${x} ${r2(y + h / 2)}H${r2(x + w)}" stroke="${LT(0.09)}" stroke-width=".8" vector-effect="non-scaling-stroke"/>`
        + `<rect class="pglow" x="${x}" y="${y}" width="${w}" height="${h}" fill="${C.accent}"/>`
        + `<path class="pshine" d="M${r2(x + w * 0.12)} ${r2(y + h * 0.18)}L${r2(x + w * 0.4)} ${r2(y + h * 0.84)}" stroke="${LT(0.75)}" stroke-width="1" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`
        + `</g>`;
    }
    s += `<g transform="${roofMatrix}">`
      + `<rect x="0" y="0" width="${r2(ROOF_W)}" height="${r2(ROOF_LEN)}" fill="${C.roof}"/>`
      + `<path d="M0 ${r2(ROOF_LEN)}H${r2(ROOF_W)}" stroke="${LT(0.24)}" stroke-width="1.2" vector-effect="non-scaling-stroke"/>`
      + `<g id="${q('panels')}">${panels}</g></g>`;

    // fascia + barge boards
    const bx = H.L + H.OH, fy = H.D + H.OH;
    const fascia = [[-H.OH, fy, EZ], [bx, fy, EZ], [bx, fy, EZ - 0.24], [-H.OH, fy, EZ - 0.24]];
    const bargeF = [[bx, fy, EZ], [bx, H.RY, H.RZ], [bx, H.RY, H.RZ - 0.24], [bx, fy, EZ - 0.24]];
    const bargeB = [[bx, H.RY, H.RZ], [bx, -H.OH, EZ], [bx, -H.OH, EZ - 0.24], [bx, H.RY, H.RZ - 0.24]];
    s += poly(fascia, `fill="${C.roof}"`) + poly(fascia, `fill="${LT(0.1)}"`);
    s += poly(bargeF, `fill="${C.roof}"`) + poly(bargeF, `fill="${LT(0.16)}"`);
    s += poly(bargeB, `fill="${C.roof}"`) + poly(bargeB, `fill="${LT(0.16)}"`);
    s += `</g>`;

    /* ---- wall battery (gable wall) */
    s += `<g id="${q('battery')}" class="feat" style="opacity:0;visibility:hidden">`
      + poly([[12, 1.4, 2.4], [12.35, 1.4, 2.4], [12.35, 2.8, 2.4], [12, 2.8, 2.4]], `fill="${C.light}"`)
      + poly([[12, 2.8, 0.5], [12.35, 2.8, 0.5], [12.35, 2.8, 2.4], [12, 2.8, 2.4]], `fill="${C.wallShade}"`)
      + poly([[12, 2.8, 0.5], [12.35, 2.8, 0.5], [12.35, 2.8, 2.4], [12, 2.8, 2.4]], `fill="${SH(0.08)}"`)
      + `<g transform="${M.side(12.35, 0, 0)}">`
      + `<rect x="1.4" y=".5" width="1.4" height="1.9" fill="${C.wall}"/>`
      + [0.8, 1.05, 1.3, 1.55].map((w) => `<rect x="1.62" y="${w}" width=".96" height=".14" rx=".04" fill="${SH(0.12)}"/>`).join('')
      + [0.8, 1.05, 1.3].map((w) => `<rect class="charge" x="1.62" y="${w}" width=".96" height=".14" rx=".04" fill="${C.accent}"/>`).join('')
      + `<rect class="charge charge--blink" x="1.62" y="1.55" width=".96" height=".14" rx=".04" fill="${C.accent}"/>`
      + `<rect x="1.55" y="2.1" width="1.1" height=".05" fill="${SH(0.25)}"/>`
      + `</g></g>`;

    /* ---- heat pump (front terrace) */
    const fan = [0, 120, 240].map((a) => `<path d="M.68 .72C.8 .8 1.02 .86 1.08 .7C.98 .64 .82 .64 .68 .72Z" fill="${SH(0.55)}" transform="rotate(${a} .68 .72)"/>`).join('');
    let slats = '';
    for (const w of [0.35, 0.55, 0.75, 0.95, 1.15]) slats += `M1.32 ${w}H1.84`;
    s += `<g id="${q('heatpump')}" class="feat" style="opacity:0;visibility:hidden">`
      + poly([[1.3, 8.5], [3.65, 8.5], [3.65, 9.85], [1.3, 9.85]], `fill="${SH(0.12)}"`)
      + poly([[3.4, 8.6, 0.1], [3.4, 9.5, 0.1], [3.4, 9.5, 1.35], [3.4, 8.6, 1.35]], `fill="${C.wallShade}"`)
      + poly([[1.4, 8.6, 1.35], [3.4, 8.6, 1.35], [3.4, 9.5, 1.35], [1.4, 9.5, 1.35]], `fill="${C.light}"`)
      + `<g transform="${M.front(1.4, 9.5, 0)}">`
      + `<rect x="0" y=".1" width="2" height="1.25" fill="${C.wall}"/>`
      + `<rect x=".1" y="0" width=".2" height=".1" fill="${C.roof}"/><rect x="1.7" y="0" width=".2" height=".1" fill="${C.roof}"/>`
      + `<circle cx=".68" cy=".72" r=".47" fill="${SH(0.07)}" stroke="${SH(0.4)}" stroke-width="1" vector-effect="non-scaling-stroke"/>`
      + `<g class="fan"><circle cx=".68" cy=".72" r=".44" fill="none"/>${fan}<circle cx=".68" cy=".72" r=".07" fill="${C.roof}"/></g>`
      + `<path d="${slats}" stroke="${SH(0.25)}" stroke-width="1" vector-effect="non-scaling-stroke"/>`
      + `</g></g>`;

    /* ---- wallbox (gable wall, comes with the car) */
    s += `<g id="${q('wallbox')}" class="feat" style="opacity:0;visibility:hidden">`
      + poly([[12, 6.85, 1.85], [12.15, 6.85, 1.85], [12.15, 7.45, 1.85], [12, 7.45, 1.85]], `fill="${C.light}"`)
      + poly([[12, 7.45, 1.05], [12.15, 7.45, 1.05], [12.15, 7.45, 1.85], [12, 7.45, 1.85]], `fill="${C.wallShade}"`)
      + `<g transform="${M.side(12.15, 0, 0)}"><rect x="6.85" y="1.05" width=".6" height=".8" fill="${C.wall}"/>`
      + `<circle class="led" cx="7.15" cy="1.62" r=".07" fill="${C.accent}"/><circle cx="7.15" cy="1.3" r=".1" fill="${C.roof}"/></g>`
      + `</g>`;

    /* ---- e-car on the driveway */
    s += `<g id="${q('car')}" class="feat" style="opacity:0;visibility:hidden">`
      + poly([[12.8, 4.85], [17.55, 4.85], [17.55, 7.05], [12.8, 7.05]], `fill="${SH(0.16)}"`)
      + poly([[13, 6.85, 0.3], [17.3, 6.85, 0.3], [17.3, 6.85, 1.05], [13, 6.85, 1.05]], `fill="${C.wall}"`)
      + poly([[17.3, 5, 0.3], [17.3, 6.85, 0.3], [17.3, 6.85, 1.05], [17.3, 5, 1.05]], `fill="${C.wallShade}"`)
      + poly([[13, 5, 1.05], [17.3, 5, 1.05], [17.3, 6.85, 1.05], [13, 6.85, 1.05]], `fill="${C.light}"`)
      + poly([[13.9, 6.7, 1.05], [16.6, 6.7, 1.05], [16.1, 6.7, 1.72], [14.4, 6.7, 1.72]], `fill="${C.roof}"`)
      + poly([[16.6, 5.15, 1.05], [16.6, 6.7, 1.05], [16.1, 6.7, 1.72], [16.1, 5.15, 1.72]], `fill="${C.roof}"`)
      + poly([[16.6, 5.15, 1.05], [16.6, 6.7, 1.05], [16.1, 6.7, 1.72], [16.1, 5.15, 1.72]], `fill="${LT(0.12)}"`)
      + poly([[14.4, 5.15, 1.72], [16.1, 5.15, 1.72], [16.1, 6.7, 1.72], [14.4, 6.7, 1.72]], `fill="${C.wall}"`)
      + `<path d="M${pt(P(15.25, 6.7, 1.05))}L${pt(P(15.25, 6.7, 1.72))}" stroke="${C.wall}" stroke-width="1.6"/>`
      + poly([[17.3, 5.25, 0.75], [17.3, 5.6, 0.75], [17.3, 5.6, 0.9], [17.3, 5.25, 0.9]], `fill="${SH(0.35)}"`)
      + poly([[17.3, 6.25, 0.75], [17.3, 6.6, 0.75], [17.3, 6.6, 0.9], [17.3, 6.25, 0.9]], `fill="${SH(0.35)}"`)
      + `<g transform="${M.front(0, 6.87, 0)}">`
      + [13.95, 16.45].map((u) => `<circle cx="${u}" cy=".4" r=".4" fill="${C.ink}"/><circle cx="${u}" cy=".4" r=".17" fill="${C.wallShade}"/>`).join('')
      + `<rect x="13.18" y=".72" width=".16" height=".14" fill="${SH(0.5)}"/></g>`
      + `</g>`;

    /* ---- charging cable */
    s += `<g id="${q('cable')}" class="feat" style="opacity:0;visibility:hidden"><path d="${dPath(FLOW_GEOM.car)}" fill="none" stroke="${C.roof}" stroke-width="1.5" stroke-linecap="round"/></g>`;

    /* ---- grid connection cabinet */
    s += poly([[17.8, 9.3], [18.95, 9.3], [18.95, 10.35], [17.8, 10.35]], `fill="${SH(0.12)}"`);
    s += poly([[18.7, 9.4, 0], [18.7, 10.1, 0], [18.7, 10.1, 1.45], [18.7, 9.4, 1.45]], `fill="${C.wallShade}"`);
    s += poly([[17.9, 9.4, 1.45], [18.7, 9.4, 1.45], [18.7, 10.1, 1.45], [17.9, 10.1, 1.45]], `fill="${C.light}"`);
    s += `<g id="${q('grid')}" transform="${M.front(17.9, 10.1, 0)}"><rect x="0" y="0" width=".8" height="1.45" fill="${C.wall}"/>`
      + `<path d="M.46 1.18L.3 .76H.45L.36 .4L.54 .86H.39Z" fill="${C.roof}"/></g>`;

    /* ---- garden */
    s += fence([[[-2.2, 7.2], [-2.2, 13.9]]]);
    s += bush(q, -1.3, 10.4, 0.75);
    s += tree(q, 0.6, 11.7, 1.6, 1.12);
    s += bush(q, 4.6, 12.9, 0.5);
    s += bush(q, 10.9, 12.9, 0.6);
    s += fence([[[-2.2, 13.9], [7.5, 13.9]], [[9.1, 13.9], [12.2, 13.9]]]);

    /* ---- energy flows (lines + particles) */
    s += `<g class="h-flows">`;
    for (const k of FLOW_KEYS) {
      const geom = k === 'production' ? straight(ORIENT.s.sun, PROD_TARGET) : FLOW_GEOM[k];
      s += `<g id="${q('flow-' + k)}" class="flow flow--${k} is-off">`;
      if (k !== 'car') s += `<path class="flow__line" d="${dPath(geom)}"/>`;
      for (let i = 0; i < DOTS[k]; i++) s += `<circle class="flow__dot" r="${k === 'car' ? 1.6 : 2.3}"/>`;
      s += `</g>`;
    }
    s += `</g>`;
    return s;
  }

  /* ------------------------------------------------------ particle loop */
  const instances = [];
  let raf = 0, last = 0;
  function frame(t) {
    const dt = Math.min(0.05, (t - last) / 1000 || 0);
    last = t;
    let any = false;
    for (const inst of instances) if (inst.running) { inst.tick(dt); any = true; }
    raf = any ? requestAnimationFrame(frame) : 0;
  }
  function kick() {
    if (raf || document.hidden || !SW.motion) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else kick();
  });

  /* ------------------------------------------------------------ factory */
  function create(el, opts) {
    const id = opts.id;
    const q = (s) => `${id}-${s}`;
    el.classList.add('house');
    el.innerHTML =
      `<svg class="house__svg" viewBox="${VB.x} ${VB.y} ${VB.w} ${VB.h}" preserveAspectRatio="xMidYMid meet" role="img" data-i18n-attr="aria-label:house.label" aria-label="${SW.t('house.label')}">${build(id)}</svg>`
      + `<div class="house__labels" aria-hidden="true">`
      + LABEL_KEYS.map((k) => `<span class="flow-label is-off" data-flow="${k}"><b class="num">0 kWh</b><i data-i18n="flow.${k}">${SW.t('flow.' + k)}</i></span>`).join('')
      + `</div>`;

    const $ = (s) => el.querySelector('#' + q(s));
    const svg = el.querySelector('svg');
    const inst = {
      el, svg, running: false, inView: false, hidden: false,
      sun: { x: ORIENT.s.sun[0], y: ORIENT.s.sun[1] },
      state: { panels: 0, orientation: null, battery: false, eCar: false, heatPump: false },
      cur: { production: 0, selfUsed: 0, fedIn: 0, batteryKwh: 0 },
      metrics: { k: 1, ox: 0, oy: 0 }
    };
    const sunEl = $('sun');
    const panels = [];
    for (let i = 0; i < MAX_PANELS; i++) panels.push($('panel-' + i));
    const panelOn = new Array(MAX_PANELS).fill(false);
    const feat = { battery: $('battery'), heatPump: $('heatpump'), car: $('car'), wallbox: $('wallbox'), cable: $('cable') };
    const shadows = Array.from(el.querySelectorAll('.hshadow'));
    const flows = {};
    FLOW_KEYS.forEach((k) => {
      const g = $('flow-' + k);
      const pts = k === 'production' ? straight(ORIENT.s.sun, PROD_TARGET) : FLOW_GEOM[k];
      flows[k] = {
        g, line: g.querySelector('.flow__line'), pts, len: bezLen(pts), on: false,
        dots: Array.from(g.querySelectorAll('.flow__dot')).map((d, i, a) => ({ el: d, t: i / a.length })),
        label: el.querySelector(`.flow-label[data-flow="${k}"]`)
      };
    });

    /* ---- labels: viewBox anchor → px transform (no layout properties) */
    function placeLabel(k, p, align) {
      const lbl = flows[k].label;
      if (!lbl) return;
      const m = inst.metrics;
      const X = m.ox + (p[0] - VB.x) * m.k, Y = m.oy + (p[1] - VB.y) * m.k;
      const tx = align === 'r' ? '-100%' : align === 'l' ? '0%' : '-50%';
      lbl.style.transform = `translate(${X.toFixed(1)}px,${Y.toFixed(1)}px) translate(${tx},-50%)`;
    }
    function placeLabels() {
      const a = flows.production.pts[0], b = flows.production.pts[3];
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const left = inst.sun.x < b[0] + 30;
      placeLabel('production', [mid[0] + (left ? -12 : 12), mid[1]], left ? 'r' : 'l');
      for (const k in LABEL_AT) placeLabel(k, LABEL_AT[k][0], LABEL_AT[k][1]);
    }
    if ('ResizeObserver' in window) {
      new ResizeObserver(() => {
        const w = el.clientWidth, h = el.clientHeight;
        if (!w || !h) return;
        const k = Math.min(w / VB.w, h / VB.h);
        inst.metrics = { k, ox: (w - VB.w * k) / 2, oy: (h - VB.h * k) / 2 };
        el.style.setProperty('--k', k.toFixed(3));
        placeLabels();
      }).observe(el);
    }

    /* ---- sun / orientation */
    function placeSun() {
      sunEl.setAttribute('transform', `translate(${r2(inst.sun.x)} ${r2(inst.sun.y)})`);
      const dx = PROD_TARGET[0] - inst.sun.x, dy = PROD_TARGET[1] - inst.sun.y, d = Math.hypot(dx, dy) || 1;
      const start = [inst.sun.x + dx / d * 22, inst.sun.y + dy / d * 22];
      const f = flows.production;
      f.pts = straight(start, PROD_TARGET);
      f.len = bezLen(f.pts);
      f.line.setAttribute('d', dPath(f.pts));
      placeLabels();
    }
    function setOrientation(o, animate) {
      const O = ORIENT[o] || ORIENT.s;
      svg.style.setProperty('--glow', O.glow);
      shadows.forEach((p) => p.classList.toggle('is-on', p.getAttribute('data-o') === o));
      if (animate) {
        gsap.to(inst.sun, { x: O.sun[0], y: O.sun[1], duration: 1.4, ease: 'power2.inOut', overwrite: true, onUpdate: placeSun });
      } else {
        if (gsap) gsap.killTweensOf(inst.sun);
        inst.sun.x = O.sun[0]; inst.sun.y = O.sun[1];
        placeSun();
      }
    }

    /* ---- panels: only the difference animates */
    function setPanels(n, animate) {
      n = Math.max(0, Math.min(MAX_PANELS, n | 0));
      const adds = [], removes = [];
      for (let i = 0; i < MAX_PANELS; i++) {
        const on = i < n;
        if (on && !panelOn[i]) adds.push(i);
        else if (!on && panelOn[i]) removes.push(i);
        panelOn[i] = on;
      }
      if (!animate) {
        adds.concat(removes).forEach((i) => {
          if (gsap) gsap.killTweensOf(panels[i]);
          panels[i].style.opacity = panelOn[i] ? 1 : 0;
          panels[i].style.visibility = panelOn[i] ? 'visible' : 'hidden';
          panels[i].removeAttribute('transform');
        });
        return;
      }
      adds.forEach((i, k) => {
        const p = panels[i];
        if (p.style.visibility === 'hidden') gsap.set(p, { y: 1.4 });
        gsap.to(p, { autoAlpha: 1, y: 0, duration: 0.6, delay: k * 0.045, ease: 'power3.out', overwrite: true });
      });
      removes.reverse().forEach((i, k) => {
        gsap.to(panels[i], { autoAlpha: 0, y: 0.6, duration: 0.3, delay: k * 0.03, ease: 'power2.in', overwrite: true });
      });
    }

    /* ---- features */
    function feature(node, on, animate, enter, exit) {
      if (!node) return;
      if (!animate) {
        if (gsap) { gsap.killTweensOf(node); gsap.set(node, { x: 0, y: 0 }); }
        node.style.opacity = on ? 1 : 0;
        node.style.visibility = on ? 'visible' : 'hidden';
        return;
      }
      if (on) gsap.fromTo(node, Object.assign({ autoAlpha: 0 }, enter.from), Object.assign({ autoAlpha: 1, x: 0, y: 0, overwrite: true }, enter.to));
      else gsap.to(node, Object.assign({ autoAlpha: 0, overwrite: true }, exit));
    }
    const ROLL = { x: 7 * CX, y: 7 * CY };

    inst.setState = function (st, animate) {
      animate = !!animate && SW.motion;
      const s = inst.state;
      setPanels(st.panels, animate);
      if (st.orientation !== s.orientation) setOrientation(st.orientation, animate && s.orientation != null);
      if (st.battery !== s.battery) {
        feature(feat.battery, st.battery, animate, { from: { y: -18 }, to: { duration: 0.8, ease: 'power3.out' } }, { y: -10, duration: 0.35, ease: 'power2.in' });
        el.classList.toggle('has-battery', st.battery);
      }
      if (st.heatPump !== s.heatPump) {
        feature(feat.heatPump, st.heatPump, animate, { from: { y: 6 }, to: { duration: 0.7, ease: 'power3.out' } }, { y: 4, duration: 0.35, ease: 'power2.in' });
        el.classList.toggle('has-hp', st.heatPump);
      }
      if (st.eCar !== s.eCar) {
        feature(feat.car, st.eCar, animate, { from: ROLL, to: { duration: 1.3, ease: 'power3.out' } }, Object.assign({ duration: 0.8, ease: 'power2.in' }, ROLL));
        feature(feat.wallbox, st.eCar, animate, { from: {}, to: { duration: 0.5, delay: 0.15 } }, { duration: 0.3 });
        feature(feat.cable, st.eCar, animate, { from: {}, to: { duration: 0.5, delay: 1.1 } }, { duration: 0.2 });
      }
      Object.assign(s, st);
      renderFlows();
    };

    /* ---- flows: labels, widths, visibility (driven by a tween) */
    const amount = (k) => k === 'battery' ? inst.cur.batteryKwh * 250 : k === 'car' ? 2500 : inst.cur[k];
    function setFlowOn(k, on) {
      const f = flows[k];
      if (f.on === on) return;
      f.on = on;
      f.g.classList.toggle('is-off', !on);
      if (f.label) f.label.classList.toggle('is-off', !on);
    }
    function setLabel(k, txt) {
      const b = flows[k].label && flows[k].label.firstChild;
      if (b && b.textContent !== txt) b.textContent = txt;
    }
    function renderFlows() {
      const c = inst.cur, f = SW.fmt, s = inst.state;
      setLabel('production', f(Math.round(c.production / 10) * 10) + ' kWh');
      setLabel('selfUsed', f(Math.round(c.selfUsed / 10) * 10) + ' kWh');
      setLabel('fedIn', f(Math.round(c.fedIn / 10) * 10) + ' kWh');
      setLabel('battery', f(c.batteryKwh, 1) + ' kWh');
      for (const k of ['production', 'selfUsed', 'battery', 'fedIn']) {
        const w = 0.8 + 2.6 * Math.min(1, amount(k) / REF);
        flows[k].line.setAttribute('stroke-width', w.toFixed(2));
      }
      setFlowOn('production', s.panels > 0 && c.production > 1);
      setFlowOn('selfUsed', s.panels > 0 && c.selfUsed > 1);
      setFlowOn('battery', s.battery && c.batteryKwh > 0.05);
      setFlowOn('fedIn', s.panels > 0 && c.fedIn > 1);
      setFlowOn('car', s.eCar);
    }
    inst.renderFlows = renderFlows;

    inst.setFlows = function (v, animate, duration) {
      const target = { production: v.production, selfUsed: v.selfUsed, fedIn: v.fedIn, batteryKwh: v.batteryKwh };
      if (!animate || !SW.motion) {
        if (gsap) gsap.killTweensOf(inst.cur);
        Object.assign(inst.cur, target);
        renderFlows();
        return;
      }
      gsap.to(inst.cur, Object.assign({ duration: duration || 0.75, ease: 'power3.out', overwrite: true, onUpdate: renderFlows }, target));
    };

    /* ---- particles */
    function placeDots(k) {
      const f = flows[k];
      for (const d of f.dots) {
        const p = bez(f.pts, d.t);
        d.el.setAttribute('transform', `translate(${p[0].toFixed(1)} ${p[1].toFixed(1)})`);
        d.el.setAttribute('opacity', Math.sin(Math.PI * d.t).toFixed(2));
      }
    }
    inst.tick = function (dt) {
      for (const k of FLOW_KEYS) {
        const f = flows[k];
        if (!f.on) continue;
        const pxPerSec = 22 + 70 * Math.min(1, amount(k) / REF);
        const step = pxPerSec * dt / f.len;
        for (const d of f.dots) { d.t += step; if (d.t >= 1) d.t -= 1; }
        placeDots(k);
      }
    };
    FLOW_KEYS.forEach(placeDots);

    /* ---- running state */
    function updateRunning() {
      inst.running = SW.motion && inst.inView && !inst.hidden;
      el.classList.toggle('is-paused', !inst.running);
      if (inst.running) kick();
    }
    inst.setHidden = function (v) {
      inst.hidden = v;
      el.classList.toggle('is-hidden', v);
      updateRunning();
    };
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((en) => { inst.inView = en[en.length - 1].isIntersecting; updateRunning(); }).observe(el);
    } else {
      inst.inView = true;
    }

    setOrientation('s', false);
    updateRunning();
    instances.push(inst);
    return inst;
  }

  SW.onLang(() => instances.forEach((i) => i.renderFlows()));

  /* ================================================================ wiring */
  const heroEl = document.getElementById('heroHouse');
  const prevEl = document.getElementById('previewHouse');
  if (!heroEl || !prevEl) return;

  const FULL_INPUT = { consumption: 4500, roofArea: 60, orientation: 's', battery: true, eCar: true, heatPump: true };
  function target(input, r) {
    return {
      state: {
        panels: Math.min(MAX_PANELS, Math.round(r.kwp / KWP_PER_PANEL)),
        orientation: input.orientation, battery: input.battery, eCar: input.eCar, heatPump: input.heatPump
      },
      flows: { production: r.production, selfUsed: r.selfUsed, fedIn: r.fedIn, batteryKwh: r.batteryKwh }
    };
  }
  const FULL = target(FULL_INPUT, computeSolar(FULL_INPUT));

  const hero = create(heroEl, { id: 'hh' });
  const prev = create(prevEl, { id: 'hp' });
  SW.houses = { hero, preview: prev };

  /* hero: the house builds itself once, then stays "alive" */
  if (SW.motion) {
    setTimeout(() => {
      hero.setState(FULL.state, true);
      hero.setFlows(FULL.flows, true, 1.8);
    }, 650);
  } else {
    hero.setState(FULL.state, false);
    hero.setFlows(FULL.flows, false);
  }

  /* preview: starts "full", then resets to the user's inputs once revealed */
  let synced = false;
  function syncPreview(animate) {
    const L = SW.calcLatest;
    if (!L) return;
    const t = target(L.input, L.result);
    prev.setState(t.state, animate);
    prev.setFlows(t.flows, animate);
    synced = true;
  }
  SW.onCalc(() => { if (synced) syncPreview(true); });

  if (!SW.motion || !ST) {
    syncPreview(false);
  } else {
    prev.setState(FULL.state, false);
    prev.setFlows(FULL.flows, false);
  }

  /* phone: tuck the sticky preview away once the result card takes over */
  const previewPanel = document.getElementById('preview');
  const resultEl = document.getElementById('result');
  if (previewPanel && resultEl && 'IntersectionObserver' in window) {
    new IntersectionObserver((en) => {
      previewPanel.classList.toggle('is-tucked', en[0].intersectionRatio > 0.18);
    }, { threshold: [0, 0.18, 0.4] }).observe(resultEl);
  }

  if (!SW.motion || !ST) return;

  const mm = gsap.matchMedia();

  /* desktop: the hero house flies into the sticky preview slot */
  mm.add('(min-width: 1024px) and (prefers-reduced-motion: no-preference)', () => {
    const slot = heroEl.parentElement;
    const side = document.querySelector('.calc__side');
    const grid = document.querySelector('.calc__grid');
    const g = { dx: 0, dy: 0, s: 1, end: 1 };
    let landed = null;

    // offset* chain incl. parent borders (offsetTop starts at the parent's padding edge)
    const offWithin = (node, anc) => {
      let x = 0, y = 0;
      while (node && node !== anc) {
        x += node.offsetLeft; y += node.offsetTop;
        node = node.offsetParent;
        if (node && node !== anc) { x += node.clientLeft; y += node.clientTop; }
      }
      if (node === anc && anc) { x += anc.clientLeft; y += anc.clientTop; }
      return { x, y };
    };
    const docOff = (node) => offWithin(node, null);
    const content = (x, y, w, h) => { const k = Math.min(w / VB.w, h / VB.h); return { k, x: x + (w - VB.w * k) / 2, y: y + (h - VB.h * k) / 2 }; };

    // offset* ignores transforms and sticky shifts → stable, untransformed geometry
    function measure() {
      const a = docOff(slot);
      const gridTop = docOff(grid).y;
      const rel = offWithin(prevEl, side);
      const b = { x: docOff(side).x + rel.x, y: gridTop + rel.y };
      const ca = content(a.x, a.y, slot.offsetWidth, slot.offsetHeight);
      const cb = content(b.x, b.y, prevEl.offsetWidth, prevEl.offsetHeight);
      g.s = cb.k / ca.k;
      g.dx = cb.x - a.x - (ca.x - a.x) * g.s;
      g.dy = cb.y - a.y - (ca.y - a.y) * g.s;
      g.end = Math.max(1, gridTop - (parseFloat(getComputedStyle(side).top) || 0));
    }
    function setLanded(v) {
      if (v === landed) return;
      landed = v;
      hero.setHidden(v);
      prev.setHidden(!v);
      if (v && !synced) setTimeout(() => syncPreview(true), 380);
    }

    measure();
    ST.addEventListener('refreshInit', measure);
    const tween = gsap.fromTo(heroEl, { x: 0, y: 0, scale: 1 }, {
      x: () => g.dx, y: () => g.dy, scale: () => g.s,
      transformOrigin: '0 0', ease: 'power1.inOut',
      scrollTrigger: {
        start: 0, end: () => g.end, scrub: true, invalidateOnRefresh: true,
        onToggle: (self) => { heroEl.style.willChange = self.isActive ? 'transform' : ''; },
        onUpdate: (self) => setLanded(self.progress > 0.995),
        onRefresh: (self) => setLanded(self.progress > 0.995)
      }
    });
    setLanded(tween.scrollTrigger ? tween.scrollTrigger.progress > 0.995 : false);

    return () => {
      ST.removeEventListener('refreshInit', measure);
      heroEl.style.willChange = '';
      hero.setHidden(false);
      prev.setHidden(false);
    };
  });

  /* phone / tablet: clean crossfade instead of the flight */
  mm.add('(max-width: 1023px) and (prefers-reduced-motion: no-preference)', () => {
    if (synced) return;
    prev.setHidden(true);
    const io = new IntersectionObserver((en) => {
      if (!en[0].isIntersecting) return;
      io.disconnect();
      prev.setHidden(false);
      setTimeout(() => syncPreview(true), 450);
    }, { threshold: 0.5 });
    io.observe(prevEl);
    return () => { io.disconnect(); prev.setHidden(false); };
  });
})();
