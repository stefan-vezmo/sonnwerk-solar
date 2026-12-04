/* ==========================================================================
   Sonnwerk – isometric live house
   - builds the house SVG (true isometric projection, 1 unit = 1 m)
   - setState(): panels / orientation / battery / e-car / heat pump
   - setFlows(): energy-flow labels, line widths, particle speeds
   - one shared requestAnimationFrame loop for all particles
   - two independent instances: hero (full state, idle) + calculator preview (user inputs)
   Animations touch transform + opacity only (the sun → roof line is redrawn as the sun moves).
   ========================================================================== */
(function () {
  'use strict';

  const SW = window.SW;
  if (!SW || typeof computeSolar !== 'function') return;
  const gsap = SW.gsap;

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
    s:  { sun: [-100, -140], dir: [0, 1, 1.25], glow: 1 },
    se: { sun: [14, -146], dir: [0.75, 0.75, 1.3], glow: 0.85 },
    sw: { sun: [-158, -146], dir: [-0.75, 0.75, 1.1], glow: 0.85 },
    ew: { sun: [138, -122], dir: [1, 0.1, 0.9], glow: 0.5 },
    n:  { sun: [146, -72], dir: [0, -1, 0.75], glow: 0.1 }
  };

  /* ------------------------------------------------------------ flows */
  const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const cubic = (a, b, c1, c2) => [a, add(a, c1), add(b, c2), b];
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

  // Routes stay off walls, windows and the roof surface:
  //  production  sun → ridge (top edge of the solar roof), arriving from above
  //  selfUsed    front-left eave → down outside the house corner → into the wall
  //  battery     back-right roof edge → down outside the gable → battery
  //  fedIn       front wall base → along the ground → grid cabinet at the street
  // the roof's visible top edge is the back eave line (it sits just above the ridge on screen)
  const PROD_TARGET = add(P(0.9, -H.OH, EZ), [0, -3]);
  function prodGeom(sun) {
    const T = PROD_TARGET, dx = T[0] - sun[0], dy = T[1] - sun[1], d = Math.hypot(dx, dy) || 1;
    const a = [sun[0] + dx / d * 21, sun[1] + dy / d * 21];
    return cubic(a, T, [(T[0] - a[0]) * 0.45, (T[1] - a[1]) * 0.2], [(a[0] - T[0]) * 0.2, -Math.max(26, d * 0.28)]);
  }
  const FLOW_GEOM = {
    selfUsed: cubic(P(-0.35, 8.35, EZ - 0.32), P(0.5, 8, 1.75), [-20, 22], [-24, -4]),
    battery: cubic(P(12.35, -0.35, EZ - 0.32), P(12.35, 0.3, 2.05), [16, 20], [16, -12]),
    fedIn: cubic(P(11.55, 8, 0.45), P(18.3, 10.1, 0.75), [16, 22], [-30, 6]),
    car: cubic(P(12.15, 7.15, 1.3), P(13.25, 6.87, 0.8), [4, 20], [-4, 16])
  };
  const FLOW_KEYS = ['production', 'selfUsed', 'battery', 'fedIn', 'car'];
  // evenly spaced particles: one dot every ~17 viewBox units (≈ 22 per house)
  const DOTS = {};
  FLOW_KEYS.forEach((k) => {
    const len = bezLen(k === 'production' ? prodGeom(ORIENT.s.sun) : FLOW_GEOM[k]);
    DOTS[k] = Math.max(k === 'car' ? 2 : 3, Math.round(len / 17));
  });
  const LABEL_KEYS = ['production', 'selfUsed', 'battery', 'fedIn'];
  // label anchors at the line ends (viewBox units) – never on top of the house
  const LABEL_AT = { selfUsed: [[-142, 14], 'r'], battery: [[196, 40], 'l'], fedIn: [[134, 228], 'l'] };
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

  /* -------------------------------------------- obstacles (viewBox px) */
  // Used to keep the edge labels and their leader lines off the house.
  const projHull = (pts) => hull(pts.map((q) => P(q[0], q[1], q[2] || 0)));
  const box3 = (x0, x1, y0, y1, z0, z1) => [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const circlePoly = (c, r) => Array.from({ length: 10 }, (_, i) => [c[0] + r * Math.cos(i * Math.PI / 5), c[1] + r * Math.sin(i * Math.PI / 5)]);
  const TREES = [[18.4, 1.4, 1.9, 1.15], [0.6, 11.7, 1.6, 1.12]];
  const OBST = {
    house: projHull(box3(0, 12, 0, 8, 0, H.W).concat(box3(12, 12.35, 0.25, 1.65, 0.5, 2.4), [
      [-H.OH, -H.OH, EZ], [12 + H.OH, -H.OH, EZ], [12 + H.OH, 8 + H.OH, EZ], [-H.OH, 8 + H.OH, EZ],
      [-H.OH, H.RY, H.RZ], [12 + H.OH, H.RY, H.RZ]])),
    car: projHull(box3(13, 17.3, 5, 6.85, 0, 1.72)),        // body only, not its ground shadow
    heatPump: projHull(box3(1.3, 3.65, 8.5, 9.85, 0, 1.35)),
    grid: projHull(box3(17.8, 18.95, 9.3, 10.35, 0, 1.45)),
    trees: TREES.map(([x, y, t, r]) => circlePoly(P(x, y, t + r * 0.8), r * S + 2))
  };
  function inPoly(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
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
    s += tree(q, ...TREES[0]);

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
      + poly([[12, 0.25, 2.4], [12.35, 0.25, 2.4], [12.35, 1.65, 2.4], [12, 1.65, 2.4]], `fill="${C.light}"`)
      + poly([[12, 1.65, 0.5], [12.35, 1.65, 0.5], [12.35, 1.65, 2.4], [12, 1.65, 2.4]], `fill="${C.wallShade}"`)
      + poly([[12, 1.65, 0.5], [12.35, 1.65, 0.5], [12.35, 1.65, 2.4], [12, 1.65, 2.4]], `fill="${SH(0.08)}"`)
      + `<g transform="${M.side(12.35, 0, 0)}">`
      + `<rect x=".25" y=".5" width="1.4" height="1.9" fill="${C.wall}"/>`
      + [0.8, 1.05, 1.3, 1.55].map((w) => `<rect x=".47" y="${w}" width=".96" height=".14" rx=".04" fill="${SH(0.12)}"/>`).join('')
      + [0.8, 1.05, 1.3].map((w) => `<rect class="charge" x=".47" y="${w}" width=".96" height=".14" rx=".04" fill="${C.accent}"/>`).join('')
      + `<rect class="charge charge--blink" x=".47" y="1.55" width=".96" height=".14" rx=".04" fill="${C.accent}"/>`
      + `<rect x=".4" y="2.1" width="1.1" height=".05" fill="${SH(0.25)}"/>`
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
    s += tree(q, ...TREES[1]);
    s += bush(q, 4.6, 12.9, 0.5);
    s += bush(q, 10.9, 12.9, 0.6);
    s += fence([[[-2.2, 13.9], [7.5, 13.9]], [[9.1, 13.9], [12.2, 13.9]]]);

    /* ---- energy flows (lines + particles) */
    s += `<g class="h-flows">`;
    for (const k of FLOW_KEYS) {
      const geom = k === 'production' ? prodGeom(ORIENT.s.sun) : FLOW_GEOM[k];
      s += `<g id="${q('flow-' + k)}" class="flow flow--${k} is-off">`;
      if (k !== 'car') s += `<path class="flow__line" d="${dPath(geom)}" vector-effect="non-scaling-stroke"/>`;
      for (let i = 0; i < DOTS[k]; i++) s += `<circle class="flow__dot" r="${k === 'car' ? 1.5 : 2}"/>`;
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
    const V = opts.vb || VB;          // visible window of the drawing
    const edge = !!opts.edgeLabels;   // labels at the box edges with leader lines
    const q = (s) => `${id}-${s}`;
    el.classList.add('house');
    if (edge) el.classList.add('house--edge');
    el.innerHTML =
      `<svg class="house__svg" viewBox="${V.x} ${V.y} ${V.w} ${V.h}" preserveAspectRatio="xMidYMid meet" role="img" data-i18n-attr="aria-label:house.label" aria-label="${SW.t('house.label')}">${build(id)}</svg>`
      + `<div class="house__labels" aria-hidden="true">`
      + (edge ? `<svg class="house__leaders">` + LABEL_KEYS.map((k) => `<g class="leader is-off" data-flow="${k}"><path/><circle r="2.5"/></g>`).join('') + `</svg>` : '')
      + LABEL_KEYS.map((k) => `<span class="flow-label is-off" data-flow="${k}"><b class="num">0 kWh</b><i data-i18n="flow.${k}">${SW.t('flow.' + k)}</i></span>`).join('')
      + `</div>`;

    const $ = (s) => el.querySelector('#' + q(s));
    const svg = el.querySelector('svg');
    const inst = {
      el, svg, running: false, inView: false,
      sun: { x: ORIENT.s.sun[0], y: ORIENT.s.sun[1] },
      state: { panels: 0, orientation: null, battery: false, eCar: false, heatPump: false },
      cur: { production: 0, selfUsed: 0, fedIn: 0, batteryKwh: 0 },
      metrics: { k: 1, ox: 0, oy: 0 },
      V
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
      const pts = k === 'production' ? prodGeom(ORIENT.s.sun) : FLOW_GEOM[k];
      flows[k] = {
        g, line: g.querySelector('.flow__line'), pts, len: bezLen(pts), on: false,
        dots: Array.from(g.querySelectorAll('.flow__dot')).map((d, i, a) => ({ el: d, t: i / a.length })),
        label: el.querySelector(`.flow-label[data-flow="${k}"]`),
        leader: el.querySelector(`.leader[data-flow="${k}"]`)
      };
    });

    /* ---- labels: viewBox anchor → px transform (no layout properties) */
    function placeLabel(k, p, align) {
      const lbl = flows[k].label;
      if (!lbl) return;
      const m = inst.metrics;
      const X = m.ox + (p[0] - V.x) * m.k, Y = m.oy + (p[1] - V.y) * m.k;
      const w = lbl.offsetWidth, h = lbl.offsetHeight;
      let x = X - (align === 'r' ? w : align === 'l' ? 0 : w / 2);
      let y = Y - (align === 't' ? 0 : align === 'b' ? h : h / 2);
      // never past the box edge (small phones)
      x = Math.max(0, Math.min(el.clientWidth - w, x));
      y = Math.max(0, Math.min(el.clientHeight - h, y));
      lbl.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
    }
    /* ---- edge labels: each label sits at the left/right edge of the box, at the
       free height closest to its line end, joined to it by a short leader line.
       Candidates are rejected if they cover the house (or car, trees, sun, flow
       lines, other labels) or if their leader would cross the house. */
    const tag = opts.tag || null;
    function edgeAnchor(k) {
      const f = flows[k];
      if (k === 'production') return { p: [inst.sun.x, inst.sun.y], side: inst.sun.x < PROD_TARGET[0] + 40 ? 'l' : 'r', r: 16 };
      if (k === 'selfUsed') return { p: bez(f.pts, 0.42), side: 'l', r: 0 };
      if (k === 'battery') return { p: bez(f.pts, 0.5), side: 'r', r: 0 };
      return { p: P(18.95, 9.75, 1.0), side: 'r', r: 0 };          // grid cabinet, street side
    }
    function placeEdgeLabels() {
      const m = inst.metrics, W = el.clientWidth, Hh = el.clientHeight;
      if (!W || !Hh) return;
      const toPx = (p) => [m.ox + (p[0] - V.x) * m.k, m.oy + (p[1] - V.y) * m.k];
      const polys = [OBST.house, OBST.grid].concat(OBST.trees);
      if (inst.state.eCar) polys.push(OBST.car);
      if (inst.state.heatPump) polys.push(OBST.heatPump);
      const pxPolys = polys.map((pl) => pl.map(toPx));
      const solid = [OBST.house, OBST.car].map((pl) => pl.map(toPx));
      const sunPx = toPx([inst.sun.x, inst.sun.y]), sunR = 16 * m.k + 3;
      const linePts = [];
      for (const k of FLOW_KEYS) if (flows[k].on) for (let i = 0; i <= 16; i++) linePts.push(toPx(bez(flows[k].pts, i / 16)));
      const placed = [];
      if (tag && tag.offsetWidth) {
        const tr = tag.getBoundingClientRect(), er = el.getBoundingClientRect();
        placed.push({ x: tr.left - er.left - 4, y: tr.top - er.top - 4, w: tr.width + 8, h: tr.height + 8 });
      }
      const pad = 4, gap = 6;
      const hits = (r) => {
        const x1 = r.x + r.w, y1 = r.y + r.h;
        const inR = (p) => p[0] >= r.x && p[0] <= x1 && p[1] >= r.y && p[1] <= y1;
        for (const o of placed) if (r.x < o.x + o.w + gap && o.x < x1 + gap && r.y < o.y + o.h + gap && o.y < y1 + gap) return true;
        if (Math.max(r.x - sunPx[0], 0, sunPx[0] - x1) ** 2 + Math.max(r.y - sunPx[1], 0, sunPx[1] - y1) ** 2 < sunR * sunR) return true;
        for (const p of linePts) if (inR(p)) return true;
        for (let n = 0; n < pxPolys.length; n++) {
          const pl = pxPolys[n];
          for (const p of pl) if (inR(p)) return true;
          for (let i = 0; i <= 4; i++) for (let j = 0; j <= 2; j++) if (inPoly([r.x + r.w * i / 4, r.y + r.h * j / 2], pl)) return true;
        }
        return false;
      };
      const crosses = (a, b) => {
        const n = Math.max(4, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5));
        for (let i = 1; i < n; i++) {
          const p = [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n];
          for (const pl of solid) if (inPoly(p, pl)) return true;
        }
        return false;
      };
      // priority order: yield, fed in, battery, self-used
      for (const k of ['production', 'fedIn', 'battery', 'selfUsed']) {
        const f = flows[k], lbl = f.label;
        const w = lbl.offsetWidth, h = lbl.offsetHeight;
        if (!f.on || !w) { if (f.leader) f.leader.classList.add('is-off'); continue; }
        const A = edgeAnchor(k), ap = toPx(A.p);
        let best = null;
        for (const side of [A.side, A.side === 'l' ? 'r' : 'l']) {
          const x = side === 'l' ? pad : W - pad - w;
          const yc = Math.max(pad, Math.min(Hh - pad - h, ap[1] - h / 2));
          for (let d = 0; d <= Hh && !best; d += 3) {
            for (const y of d ? [yc - d, yc + d] : [yc]) {
              if (y < pad || y > Hh - pad - h) continue;
              const r = { x, y, w, h };
              const from = [side === 'l' ? x + w : x, y + h / 2];
              if (!hits(r) && !crosses(from, ap)) { best = { r, side, from }; break; }
            }
          }
          if (best) break;
        }
        if (!best) {   // fallback: own side, closest height
          const x = A.side === 'l' ? pad : W - pad - w;
          const y = Math.max(pad, Math.min(Hh - pad - h, ap[1] - h / 2));
          best = { r: { x, y, w, h }, side: A.side, from: [A.side === 'l' ? x + w : x, y + h / 2] };
        }
        placed.push(best.r);
        lbl.style.transform = `translate(${best.r.x.toFixed(1)}px,${best.r.y.toFixed(1)}px)`;
        // leader: from the label edge to the line end (stops at the sun's rim)
        let to = ap;
        if (A.r) {
          const dx = best.from[0] - ap[0], dy = best.from[1] - ap[1], d = Math.hypot(dx, dy) || 1;
          to = [ap[0] + dx / d * A.r * m.k, ap[1] + dy / d * A.r * m.k];
        }
        if (f.leader) {
          f.leader.classList.remove('is-off');
          f.leader.firstChild.setAttribute('d', `M${best.from[0].toFixed(1)} ${best.from[1].toFixed(1)}L${to[0].toFixed(1)} ${to[1].toFixed(1)}`);
          f.leader.lastChild.setAttribute('transform', `translate(${to[0].toFixed(1)} ${to[1].toFixed(1)})`);
        }
      }
    }

    function placeLabels() {
      if (edge) { placeEdgeLabels(); return; }
      // production label sits next to the sun, on the side away from the house
      // (small screens: if it doesn't fit beside the sun, it goes above it)
      const left = inst.sun.x < PROD_TARGET[0] + 40;
      const lbl = flows.production.label, m = inst.metrics;
      const sx = m.ox + (inst.sun.x - V.x) * m.k, gapPx = 27 * m.k, w = lbl ? lbl.offsetWidth : 0;
      const fits = left ? sx - gapPx - w >= 0 : sx + gapPx + w <= el.clientWidth;
      if (fits) placeLabel('production', [inst.sun.x + (left ? -27 : 27), inst.sun.y], left ? 'r' : 'l');
      else placeLabel('production', [inst.sun.x, inst.sun.y - 21], 'b');
      for (const k in LABEL_AT) placeLabel(k, LABEL_AT[k][0], LABEL_AT[k][1]);
    }
    if ('ResizeObserver' in window) {
      new ResizeObserver(() => {
        const w = el.clientWidth, h = el.clientHeight;
        if (!w || !h) return;
        const k = Math.min(w / V.w, h / V.h);
        inst.metrics = { k, ox: (w - V.w * k) / 2, oy: (h - V.h * k) / 2 };
        el.style.setProperty('--k', k.toFixed(3));
        placeLabels();
      }).observe(el);
    }

    /* ---- sun / orientation */
    function placeSun() {
      sunEl.setAttribute('transform', `translate(${r2(inst.sun.x)} ${r2(inst.sun.y)})`);
      const f = flows.production;
      f.pts = prodGeom([inst.sun.x, inst.sun.y]);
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
      relayout = true;   // obstacles (car, heat pump) may have changed
      renderFlows();
    };

    /* ---- flows: labels, widths, visibility (driven by a tween) */
    const amount = (k) => k === 'battery' ? inst.cur.batteryKwh * 250 : k === 'car' ? 2500 : inst.cur[k];
    let relayout = false;
    function setFlowOn(k, on) {
      const f = flows[k];
      if (f.on === on) return;
      f.on = on;
      relayout = true;
      f.g.classList.toggle('is-off', !on);
      if (f.label) f.label.classList.toggle('is-off', !on);
    }
    function setLabel(k, txt) {
      const b = flows[k].label && flows[k].label.firstChild;
      if (b && b.textContent !== txt) {
        if (b.textContent.length !== txt.length) relayout = true;   // width may change
        b.textContent = txt;
      }
    }
    function renderFlows() {
      const c = inst.cur, f = SW.fmt, s = inst.state;
      setLabel('production', f(Math.round(c.production / 10) * 10) + ' kWh');
      setLabel('selfUsed', f(Math.round(c.selfUsed / 10) * 10) + ' kWh');
      setLabel('fedIn', f(Math.round(c.fedIn / 10) * 10) + ' kWh');
      setLabel('battery', f(c.batteryKwh, 1) + ' kWh');
      setFlowOn('production', s.panels > 0 && c.production > 1);
      setFlowOn('selfUsed', s.panels > 0 && c.selfUsed > 1);
      setFlowOn('battery', s.battery && c.batteryKwh > 0.05);
      setFlowOn('fedIn', s.panels > 0 && c.fedIn > 1);
      setFlowOn('car', s.eCar);
      if (relayout) { relayout = false; placeLabels(); }
    }
    inst.renderFlows = renderFlows;
    inst.relayout = () => { relayout = true; renderFlows(); };
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(inst.relayout);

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
    // hold: paused on purpose (flying, ghost) – a still drawing composites for free
    inst.hold = false;
    function updateRunning() {
      inst.running = SW.motion && inst.inView && !inst.hold;
      el.classList.toggle('is-paused', !inst.running);
      if (inst.running) kick();
    }
    inst.setHold = (v) => { if (inst.hold !== v) { inst.hold = v; updateRunning(); } };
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

  SW.onLang(() => instances.forEach((i) => i.relayout()));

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
  // preview: tighter window (≈1.45× the hero framing) and edge labels
  const prev = create(prevEl, {
    id: 'hp', edgeLabels: true,
    vb: { x: -236, y: -160, w: 548, h: 396 },
    tag: document.querySelector('.preview__tag')
  });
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

  /* preview: always the user's inputs */
  let synced = false, pendingSync = false;
  function syncPreview(animate) {
    const L = SW.calcLatest;
    if (!L) { pendingSync = true; return; }
    const t = target(L.input, L.result);
    prev.setState(t.state, animate);
    prev.setFlows(t.flows, animate);
    synced = true;
  }
  SW.onCalc(() => { if (synced || pendingSync) syncPreview(synced); });

  const ST = window.ScrollTrigger;
  if (!SW.motion || !ST) {   // reduced motion / no GSAP: two static houses
    syncPreview(false);
  } else {
    if (SW.onLang) SW.onLang(() => ST.refresh());
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => ST.refresh());
    const mm = gsap.matchMedia();
    mm.add('(min-width: 1024px) and (prefers-reduced-motion: no-preference)', flight);
    mm.add('(max-width: 1023px) and (prefers-reduced-motion: no-preference)', simple);
    mm.add('(prefers-reduced-motion: reduce)', () => { syncPreview(false); });
  }

  /* ---------------------------------------------------------------------
     Desktop: the hero house travels into the preview panel.
     - Scrubbed with scroll: the house's world→screen mapping is interpolated
       between the hero's and the preview's, so at progress 1 it covers the
       preview house pixel for pixel (same drawing, same coordinates).
     - In flight the house is position: fixed (it stays nearly still on screen
       while the page and the panel scroll up to meet it), paused, and without
       labels / flow lines. Transform only, from cached geometry: no layout
       reads while scrolling.
     - The preview is never empty: it shows a faint ghost of the house until the
       traveller lands, then a quick crossfade hands over (and back on the way up).
     --------------------------------------------------------------------- */
  function flight() {
    const slot = heroEl.parentElement;
    const foot = document.querySelector('.hero__footnote');
    const side = document.querySelector('.calc__side');
    const grid = document.querySelector('.calc__grid');
    const VP = prev.V;
    const G = { H: null, P: null, end: 1, stick: 0 };
    let mode = '';   // 'home' | 'flight' | 'landed'

    // offset* chain: ignores transforms and sticky shifts → stable geometry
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
    const fit = (x, y, w, h, V) => {
      const k = Math.min(w / V.w, h / V.h);
      // world point (wx, wy) → doc px: wx * k + ax, wy * k + ay
      return { x, y, w, h, k, ax: x + (w - V.w * k) / 2 - V.x * k, ay: y + (h - V.h * k) / 2 - V.y * k };
    };
    // sub-pixel doc geometry, untouched by the sticky shift and the intro transform
    function measure() {
      const sy = window.scrollY;
      const vis = slot.parentElement;                  // .hero__visual (intro translateY)
      const visShift = vis.getBoundingClientRect().top - (offWithin(vis, null).y - sy);
      const hs = slot.getBoundingClientRect();
      G.H = fit(hs.left, hs.top + sy - (Math.abs(visShift) > 0.5 ? visShift : 0), hs.width, hs.height, VB);
      const gr = grid.getBoundingClientRect(), sr = side.getBoundingClientRect(), pr = prevEl.getBoundingClientRect();
      const gridTop = gr.top + sy;
      // the side's natural top is the grid's top; whatever it sits lower is the sticky shift
      G.P = fit(pr.left, gridTop + (pr.top - sr.top), pr.width, pr.height, VP);
      const top = parseFloat(getComputedStyle(side).top) || 0;
      G.end = Math.max(1, gridTop - top);
      G.stick = Math.max(0, grid.offsetHeight - side.offsetHeight);   // how long the side stays stuck
      if (mode === 'flight' || mode === 'landed') { heroEl.style.width = G.H.w + 'px'; heroEl.style.height = G.H.h + 'px'; }
    }

    function setMode(m) {
      if (m === mode) return;
      const was = mode;
      mode = m;
      const flying = m !== 'home';
      if (flying && SW.heroIntro && SW.heroIntro.isActive()) SW.heroIntro.progress(1);
      if (flying !== (was !== 'home' && was !== '')) {
        heroEl.classList.toggle('is-flying', flying);
        heroEl.style.width = flying ? G.H.w + 'px' : '';
        heroEl.style.height = flying ? G.H.h + 'px' : '';
        if (!flying) heroEl.style.transform = '';
      }
      hero.el.classList.toggle('is-bare', flying);
      hero.setHold(flying);
      heroEl.classList.toggle('is-gone', m === 'landed');
      prev.el.classList.toggle('is-ghost', m !== 'landed');
      prev.el.classList.toggle('is-bare', m !== 'landed');
      prev.setHold(m !== 'landed');
    }

    const lerp = (a, b, t) => a + (b - a) * t;
    let lastFoot = '';
    function render() {
      const y = window.scrollY;
      const H = G.H, P = G.P;
      const p = Math.min(1, Math.max(0, y / G.end));
      setMode(y <= 0 ? 'home' : p >= 1 ? 'landed' : 'flight');
      // the footnote belongs to the hero's numbers: it leaves with the labels,
      // long before the house could reach it
      const fo = Math.max(0, 1 - y / 40).toFixed(2);
      if (fo !== lastFoot) { foot.style.opacity = fo; lastFoot = fo; }
      if (mode === 'home') return;
      const shift = Math.min(Math.max(0, y - G.end), G.stick);   // sticky preview
      const k = lerp(H.k, P.k, p);
      const ax = lerp(H.ax, P.ax, p);
      const ay = lerp(H.ay - y, P.ay - y + shift, p);
      const s = k / H.k;
      // fixed box at (ex, ey), scaled from its top-left: world → ex + s * (wx * H.k + H.ax - H.x)
      const ex = ax - s * (H.ax - H.x), ey = ay - s * (H.ay - H.y);
      heroEl.style.transform = `translate3d(${ex.toFixed(2)}px,${ey.toFixed(2)}px,0) scale(${s.toFixed(5)})`;
    }

    syncPreview(false);   // the panel already shows the user's inputs (as a ghost)
    measure();
    const st = ST.create({
      start: 0, end: () => { measure(); return G.end; },
      onUpdate: render, onRefresh: render
    });
    render();

    // any layout change that moves the endpoints (fonts, language, the calculator
    // growing, viewport-unit changes) → re-measure, not only window resizes
    let roTimer = 0, roFirst = true;
    const ro = 'ResizeObserver' in window ? new ResizeObserver(() => {
      if (roFirst) { roFirst = false; return; }   // initial callback: already measured
      clearTimeout(roTimer);
      roTimer = setTimeout(() => ST.refresh(), 150);
    }) : null;
    if (ro) [slot.closest('.hero'), slot, grid, side, prevEl].forEach((n) => n && ro.observe(n));

    return () => {
      if (ro) ro.disconnect();
      clearTimeout(roTimer);
      st.kill();
      mode = 'home';
      heroEl.classList.remove('is-flying', 'is-gone', 'is-bare');
      heroEl.style.transform = heroEl.style.width = heroEl.style.height = '';
      prev.el.classList.remove('is-ghost', 'is-bare');
      hero.setHold(false); prev.setHold(false);
      foot.style.opacity = ''; lastFoot = '';
    };
  }

  /* Phone / tablet: no flight. The hero house eases back as it scrolls out,
     the preview house fades in when its panel arrives. */
  function simple() {
    const slot = heroEl.parentElement;
    const tween = gsap.fromTo(heroEl, { scale: 1, opacity: 1 }, {
      scale: 0.9, opacity: 0.3, ease: 'none', transformOrigin: '50% 60%',
      scrollTrigger: {
        trigger: slot, start: 'top 35%', end: 'bottom top', scrub: true,
        onToggle: (self) => { heroEl.style.willChange = self.isActive ? 'transform, opacity' : ''; },
        // still drawing while it scrolls away → the layer only composites
        onUpdate: (self) => hero.setHold(self.progress > 0.02)
      }
    });
    let io = null;
    if (!synced && 'IntersectionObserver' in window) {
      prevEl.classList.add('is-pre');
      io = new IntersectionObserver((en) => {
        if (!en[en.length - 1].isIntersecting) return;
        io.disconnect(); io = null;
        prevEl.classList.remove('is-pre');
        syncPreview(true);
      }, { threshold: 0.3 });
      io.observe(prevEl);
    } else {
      syncPreview(false);
    }
    return () => {
      if (io) io.disconnect();
      tween.scrollTrigger && tween.scrollTrigger.kill();
      tween.kill();
      heroEl.style.transform = heroEl.style.opacity = heroEl.style.willChange = '';
      hero.setHold(false);
      prevEl.classList.remove('is-pre');
      if (!synced) syncPreview(false);
    };
  }

  /* phone: tuck the sticky preview away once the result card takes over */
  const previewPanel = document.getElementById('preview');
  const resultEl = document.getElementById('result');
  if (previewPanel && resultEl && 'IntersectionObserver' in window) {
    new IntersectionObserver((en) => {
      previewPanel.classList.toggle('is-tucked', en[0].intersectionRatio > 0.18);
    }, { threshold: [0, 0.18, 0.4] }).observe(resultEl);
  }
})();
