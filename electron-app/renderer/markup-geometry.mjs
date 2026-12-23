// Open PDF Writer — markup geometry, measurement and text helpers.
// Pure functions with no DOM or PDF dependencies, so the same geometry drives
// the on-screen SVG and the shapes burned into the saved PDF.
// All page coordinates are PDF points (1/72 in), origin at the top-left of the
// displayed page, y pointing down.

export const PT_TO_MM = 25.4 / 72;

// ---------- small vector helpers ----------
export const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
export const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function polylineLength(pts, closed = false) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
  if (closed && pts.length > 2) L += dist(pts[pts.length - 1], pts[0]);
  return L;
}

// Shoelace area (always positive) in pt²
export function polygonArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

export function polygonCentroid(pts) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const f = p.x * q.y - q.x * p.y;
    a += f; cx += (p.x + q.x) * f; cy += (p.y + q.y) * f;
  }
  if (Math.abs(a) < 1e-9) {
    const n = pts.length || 1;
    return { x: pts.reduce((s, p) => s + p.x, 0) / n, y: pts.reduce((s, p) => s + p.y, 0) / n };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

// Angle at vertex v between rays v→a and v→b, in degrees (0..180)
export function angleAt(a, v, b) {
  const a1 = Math.atan2(a.y - v.y, a.x - v.x), a2 = Math.atan2(b.y - v.y, b.x - v.x);
  let d = Math.abs(a1 - a2) * 180 / Math.PI;
  if (d > 180) d = 360 - d;
  return d;
}

// Lock p0→p1 to the nearest `step` degrees: p1 is projected onto the locked
// direction, the way AutoCAD's Ortho (90°) and Polar (15°) modes do it
export function snapAngle(p0, p1, step = 15) {
  const dx = p1.x - p0.x, dy = p1.y - p0.y;
  const deg = Math.round(Math.atan2(dy, dx) * 180 / Math.PI / step) * step;
  if (deg % 180 === 0) return { x: p1.x, y: p0.y }; // exactly level, with no rounding error
  if (deg % 90 === 0) return { x: p0.x, y: p1.y };
  const a = deg * Math.PI / 180, L = dx * Math.cos(a) + dy * Math.sin(a);
  return { x: p0.x + Math.cos(a) * L, y: p0.y + Math.sin(a) * L };
}

// ---------- scale & unit formatting ----------
// A page scale is "1:n" (1 unit on paper = n units in reality).
export function paperPtToRealMm(pt, ratio) { return pt * PT_TO_MM * (ratio || 1); }

export const METRIC_SCALES = [1, 2, 5, 10, 20, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000, 1250, 2000, 2500, 5000];
// Architectural / engineering imperial scales expressed as 1:n
export const IMPERIAL_SCALES = [
  { label: '1" = 1\'-0"', ratio: 12 },
  { label: '3/4" = 1\'-0"', ratio: 16 },
  { label: '1/2" = 1\'-0"', ratio: 24 },
  { label: '3/8" = 1\'-0"', ratio: 32 },
  { label: '1/4" = 1\'-0"', ratio: 48 },
  { label: '3/16" = 1\'-0"', ratio: 64 },
  { label: '1/8" = 1\'-0"', ratio: 96 },
  { label: '3/32" = 1\'-0"', ratio: 128 },
  { label: '1/16" = 1\'-0"', ratio: 192 },
  { label: '1" = 10\'', ratio: 120 },
  { label: '1" = 20\'', ratio: 240 },
  { label: '1" = 30\'', ratio: 360 },
  { label: '1" = 40\'', ratio: 480 },
  { label: '1" = 50\'', ratio: 600 },
  { label: '1" = 100\'', ratio: 1200 },
];

export function scaleLabel(ratio) {
  const imp = IMPERIAL_SCALES.find(s => Math.abs(s.ratio - ratio) < 1e-9);
  const r = Math.round(ratio * 1000) / 1000;
  return imp ? `${imp.label} (1:${r})` : `1:${r}`;
}

// Parse "1:100", "100", "1/100" -> 100 ; returns null when invalid
export function parseScale(str) {
  const s = String(str || "").trim();
  let m = s.match(/^1\s*[:/]\s*([\d.]+)$/) || s.match(/^([\d.]+)$/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return n > 0 && isFinite(n) ? n : null;
}

// Nearest common scale within `tol` (relative), else null
export function nearestStandardScale(ratio, tol = 0.02) {
  const all = [...METRIC_SCALES, ...IMPERIAL_SCALES.map(s => s.ratio)];
  let best = null;
  for (const s of all) {
    const err = Math.abs(s - ratio) / s;
    if (err <= tol && (!best || err < best.err)) best = { ratio: s, err };
  }
  return best ? best.ratio : null;
}

// Convert a typed real length to mm. unit: "mm" | "cm" | "m" | "in" | "ft"
export function toMm(value, unit) {
  const f = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }[unit];
  return f ? value * f : NaN;
}

// Imperial text such as 12'-4 3/8" (rounded to 1/16")
export function formatFeetInches(mm) {
  const neg = mm < 0; mm = Math.abs(mm);
  let sixteenths = Math.round(mm / 25.4 * 16);
  const feet = Math.floor(sixteenths / (12 * 16));
  sixteenths -= feet * 12 * 16;
  const inches = Math.floor(sixteenths / 16);
  let frac = sixteenths - inches * 16;
  let fracStr = "";
  if (frac) {
    let num = frac, den = 16;
    while (num % 2 === 0) { num /= 2; den /= 2; }
    fracStr = ` ${num}/${den}`;
  }
  return (neg ? "-" : "") + `${feet}'-${inches}${fracStr}"`;
}

function fmtNum(v, dp) {
  return v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

// Length text for a real length in mm, in the chosen display unit
export function formatLength(mm, unit = "mm") {
  switch (unit) {
    case "m": return fmtNum(mm / 1000, 3) + " m";
    case "cm": return fmtNum(mm / 10, 1) + " cm";
    case "ft-in": return formatFeetInches(mm);
    case "ft": return fmtNum(mm / 304.8, 2) + " ft";
    case "in": return fmtNum(mm / 25.4, 2) + " in";
    default: return fmtNum(mm, mm < 100 ? 1 : 0) + " mm";
  }
}

// Area text for an area in mm²
export function formatArea(mm2, unit = "mm") {
  const imperial = unit === "ft-in" || unit === "ft" || unit === "in";
  if (imperial) return fmtNum(mm2 / (304.8 * 304.8), 2) + " ft²";
  if (unit === "cm") return fmtNum(mm2 / 100, 1) + " cm²";
  return fmtNum(mm2 / 1e6, 3) + " m²";
}

// ---------- measurement labels ----------
// a: annotation, ratio: page scale 1:n, unit: display unit
export function measureValues(a, ratio, unit) {
  const len = (pt) => formatLength(paperPtToRealMm(pt, ratio), unit);
  switch (a.kind) {
    case "dimension": {
      const p1 = { x: a.x, y: a.y }, p2 = { x: a.x2, y: a.y2 };
      const L = dist(p1, p2);
      const dx = paperPtToRealMm(Math.abs(p2.x - p1.x), ratio), dy = paperPtToRealMm(Math.abs(p2.y - p1.y), ratio);
      const ang = Math.atan2(-(p2.y - p1.y), p2.x - p1.x) * 180 / Math.PI;
      return { label: len(L), detail: `Δx ${formatLength(dx, unit)} · Δy ${formatLength(dy, unit)} · ${fmtNum((ang + 360) % 360, 1)}°`, value: paperPtToRealMm(L, ratio) };
    }
    case "perimeter": {
      const L = polylineLength(a.points || []);
      return { label: len(L), detail: `${(a.points || []).length - 1} segments`, value: paperPtToRealMm(L, ratio) };
    }
    case "area": {
      const pts = a.points || [];
      const k = PT_TO_MM * (ratio || 1);
      const A = polygonArea(pts) * k * k;
      const P = paperPtToRealMm(polylineLength(pts, true), ratio);
      return { label: formatArea(A, unit), detail: `Perimeter ${formatLength(P, unit)}`, value: A };
    }
    case "angle": {
      const [p, v, q] = a.points || [];
      if (!q) return { label: "", detail: "", value: 0 };
      const d = angleAt(p, v, q);
      return { label: fmtNum(d, 1) + "°", detail: "", value: d };
    }
    case "mcircle": {
      const r = Math.hypot(a.x2 - a.x, a.y2 - a.y);
      const rmm = paperPtToRealMm(r, ratio);
      const k = PT_TO_MM * (ratio || 1);
      return { label: `R ${formatLength(rmm, unit)}`, detail: `Ø ${formatLength(2 * rmm, unit)} · Area ${formatArea(Math.PI * (r * k) ** 2, unit)}`, value: rmm };
    }
  }
  return { label: "", detail: "", value: 0 };
}

// ---------- SVG path building ----------
const f2 = (n) => (Math.round(n * 100) / 100).toString();

// Path builder. `m` maps local (x, y) to output coordinates.
export function pathBuilder(m = (x, y) => [x, y]) {
  let d = "";
  const P = (x, y) => { const [X, Y] = m(x, y); return f2(X) + " " + f2(Y); };
  const api = {
    M(x, y) { d += "M " + P(x, y) + " "; return api; },
    L(x, y) { d += "L " + P(x, y) + " "; return api; },
    Q(cx, cy, x, y) { d += "Q " + P(cx, cy) + " " + P(x, y) + " "; return api; },
    C(c1x, c1y, c2x, c2y, x, y) { d += "C " + P(c1x, c1y) + " " + P(c2x, c2y) + " " + P(x, y) + " "; return api; },
    Z() { d += "Z "; return api; },
    // ellipse by four cubic Béziers
    ellipse(cx, cy, rx, ry) {
      const k = 0.5522847498;
      api.M(cx + rx, cy).C(cx + rx, cy + ry * k, cx + rx * k, cy + ry, cx, cy + ry)
        .C(cx - rx * k, cy + ry, cx - rx, cy + ry * k, cx - rx, cy)
        .C(cx - rx, cy - ry * k, cx - rx * k, cy - ry, cx, cy - ry)
        .C(cx + rx * k, cy - ry, cx + rx, cy - ry * k, cx + rx, cy).Z();
      return api;
    },
    // the same ellipse drawn the other way round, so inside another one it leaves a hole
    ellipseRev(cx, cy, rx, ry) {
      const k = 0.5522847498;
      api.M(cx + rx, cy).C(cx + rx, cy - ry * k, cx + rx * k, cy - ry, cx, cy - ry)
        .C(cx - rx * k, cy - ry, cx - rx, cy - ry * k, cx - rx, cy)
        .C(cx - rx, cy + ry * k, cx - rx * k, cy + ry, cx, cy + ry)
        .C(cx + rx * k, cy + ry, cx + rx, cy + ry * k, cx + rx, cy).Z();
      return api;
    },
    rect(x, y, w, h) { return api.M(x, y).L(x + w, y).L(x + w, y + h).L(x, y + h).Z(); },
    poly(pts, closed) { pts.forEach((p, i) => i ? api.L(p.x, p.y) : api.M(p.x, p.y)); if (closed) api.Z(); return api; },
    toString() { return d.trim(); },
  };
  return api;
}

// Map for drawing in page points scaled by zoom
export const scaled = (z) => (x, y) => [x * z, y * z];

// Revision cloud along a rectangle (scallops bulge outward)
export function cloudPath(x, y, w, h, z = 1, arc = 8) {
  const b = pathBuilder(scaled(z));
  const perim = 2 * (w + h);
  const steps = Math.max(8, Math.round(perim / (arc * 1.6)));
  const pt = (d) => {
    d = ((d % perim) + perim) % perim;
    if (d < w) return { x: x + d, y };
    if (d < w + h) return { x: x + w, y: y + (d - w) };
    if (d < 2 * w + h) return { x: x + w - (d - w - h), y: y + h };
    return { x, y: y + h - (d - 2 * w - h) };
  };
  // Corners are added as vertices so scallops follow the rectangle exactly
  const ds = new Set();
  for (let i = 0; i < steps; i++) ds.add(i * perim / steps);
  [0, w, w + h, 2 * w + h].forEach(c => ds.add(c));
  const list = [...ds].sort((a, b) => a - b);
  const pts = list.map(pt);
  pts.push(pts[0]);
  b.M(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], q = pts[i];
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    // outward normal for clockwise travel in y-down space
    const nx = q.y - p.y, ny = -(q.x - p.x);
    const L = Math.hypot(nx, ny) || 1;
    const bulge = Math.min(arc, Math.hypot(q.x - p.x, q.y - p.y)) * 0.55;
    b.Q(mx + nx / L * bulge, my + ny / L * bulge, q.x, q.y);
  }
  return b.Z().toString();
}

// Revision cloud around a polygon (used by the polygon cloud tool)
export function cloudPolygonPath(pts, z = 1, arc = 8) {
  if (pts.length < 3) return "";
  const b = pathBuilder(scaled(z));
  const verts = [];
  const ring = [...pts, pts[0]];
  for (let i = 1; i < ring.length; i++) {
    const p = ring[i - 1], q = ring[i], L = dist(p, q);
    const n = Math.max(1, Math.round(L / (arc * 1.6)));
    for (let k = 0; k < n; k++) verts.push({ x: p.x + (q.x - p.x) * k / n, y: p.y + (q.y - p.y) * k / n });
  }
  verts.push(verts[0]);
  // orientation decides which side is "outward"
  let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], c = pts[(i + 1) % pts.length]; s += a.x * c.y - c.x * a.y; }
  const sign = s > 0 ? 1 : -1;
  b.M(verts[0].x, verts[0].y);
  for (let i = 1; i < verts.length; i++) {
    const p = verts[i - 1], q = verts[i];
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    const nx = q.y - p.y, ny = -(q.x - p.x), L = Math.hypot(nx, ny) || 1;
    const bulge = Math.min(arc, dist(p, q)) * 0.55 * sign;
    b.Q(mx + nx / L * bulge, my + ny / L * bulge, q.x, q.y);
  }
  return b.Z().toString();
}

// Filled arrowhead triangle with its tip at `tip`, pointing away from `from`
export function arrowHeadPath(from, tip, size, z = 1) {
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
  const a1 = ang + Math.PI - 0.38, a2 = ang + Math.PI + 0.38;
  return pathBuilder(scaled(z))
    .M(tip.x, tip.y)
    .L(tip.x + Math.cos(a1) * size, tip.y + Math.sin(a1) * size)
    .L(tip.x + Math.cos(a2) * size, tip.y + Math.sin(a2) * size).Z().toString();
}

// Shapes for a line end at `tip`, coming from `from`: [{ d, fill }]
export const LINE_ENDS = { none: "None", arrow: "Arrow", open: "Open arrow", dot: "Dot", slash: "Slash" };
export function lineEndShapes(style, from, tip, size, z = 1) {
  const B = () => pathBuilder(scaled(z));
  switch (style) {
    case "arrow": return [{ d: arrowHeadPath(from, tip, size, z), fill: true }];
    case "dot": return [{ d: B().ellipse(tip.x, tip.y, size * 0.3, size * 0.3).toString(), fill: true }];
    case "open": case "slash": {
      const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
      const at = (t, r) => [tip.x + Math.cos(ang + t) * r, tip.y + Math.sin(ang + t) * r];
      const b = B();
      if (style === "open") b.M(...at(Math.PI - 0.45, size)).L(tip.x, tip.y).L(...at(Math.PI + 0.45, size));
      else b.M(...at(-Math.PI * 0.75, size * 0.6)).L(...at(Math.PI * 0.25, size * 0.6));
      return [{ d: b.toString(), fill: false }];
    }
  }
  return [];
}

// ---------- callout shapes ----------
// A callout's outline fills the box (x, y, w, h): "rect", "ellipse" or
// "triangle" (point up). The text sits in the largest handy rectangle inside.
export function calloutTextRect(shape, x, y, w, h) {
  const k = calloutTextShare(shape);
  if (shape === "triangle") return { x: x + w * 0.25, y: y + h * 0.5, w: w * k, h: h * k };
  return { x: x + w * (1 - k) / 2, y: y + h * (1 - k) / 2, w: w * k, h: h * k };
}
// Part of the box's width and height the text can use
export function calloutTextShare(shape) { return shape === "ellipse" ? Math.SQRT1_2 : shape === "triangle" ? 0.5 : 1; }

export function calloutOutline(shape, x, y, w, h, z = 1) {
  const b = pathBuilder(scaled(z));
  if (shape === "ellipse") b.ellipse(x + w / 2, y + h / 2, w / 2, h / 2);
  else if (shape === "triangle") b.M(x + w / 2, y).L(x + w, y + h).L(x, y + h).Z();
  else b.rect(x, y, w, h);
  return b.toString();
}

// Where the leader from `tip` meets the callout's outline
export function calloutAnchor(shape, x, y, w, h, tip) {
  if (shape === "ellipse") {
    const cx = x + w / 2, cy = y + h / 2, dx = tip.x - cx, dy = tip.y - cy;
    const k = Math.hypot(dx / (w / 2), dy / (h / 2));
    return k ? { x: cx + dx / k, y: cy + dy / k } : { x, y: cy };
  }
  if (shape === "triangle") return nearestOnPolygon([{ x: x + w / 2, y }, { x: x + w, y: y + h }, { x, y: y + h }], tip);
  const inside = tip.x > x && tip.x < x + w && tip.y > y && tip.y < y + h;
  if (inside) return { x, y: y + h / 2 };
  return { x: Math.max(x, Math.min(x + w, tip.x)), y: Math.max(y, Math.min(y + h, tip.y)) };
}

// Closest point to p on a closed polygon's outline
export function nearestOnPolygon(pts, p) {
  let best = pts[0], bd = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L2)) : 0;
    const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, k = dist(p, q);
    if (k < bd) { bd = k; best = q; }
  }
  return best;
}

// Dash pattern (in pt) for a line style and stroke width
export function dashArray(style, w = 1) {
  const s = Math.max(1, w);
  switch (style) {
    case "dashed": return [5 * s, 3 * s];
    case "dotted": return [0.01, 2.5 * s];
    case "dashdot": return [7 * s, 2.5 * s, 0.01, 2.5 * s];
    default: return null;
  }
}

// Text placement for a label that runs along p1→p2, kept upright.
// Returns center point (on the line, offset to the readable "up" side) and the
// angle in degrees (clockwise, y-down screen convention).
export function alongLabel(p1, p2, gap) {
  let ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
  if (ang > Math.PI / 2 || ang <= -Math.PI / 2) ang += Math.PI; // keep text upright
  const m = mid(p1, p2);
  const up = { x: Math.sin(ang), y: -Math.cos(ang) };
  return { x: m.x + up.x * gap, y: m.y + up.y * gap, angle: ang * 180 / Math.PI };
}

// ---------- dimension geometry ----------
// Returns primitives in page points: main line, two oblique ticks and extension stubs
export function dimensionGeometry(a) {
  const p1 = { x: a.x, y: a.y }, p2 = { x: a.x2, y: a.y2 };
  const L = dist(p1, p2) || 1;
  const ux = (p2.x - p1.x) / L, uy = (p2.y - p1.y) / L;   // along
  const nx = -uy, ny = ux;                                  // normal
  const t = Math.max(3, (a.strokeWidth || 1) * 3);
  const tick = (p) => {
    // 45° architectural tick
    const dx = (ux + nx) * t * 0.7071, dy = (uy + ny) * t * 0.7071;
    return [{ x: p.x - dx, y: p.y - dy }, { x: p.x + dx, y: p.y + dy }];
  };
  const ext = (p) => [{ x: p.x - nx * t * 1.2, y: p.y - ny * t * 1.2 }, { x: p.x + nx * t * 1.2, y: p.y + ny * t * 1.2 }];
  return { line: [p1, p2], ticks: [tick(p1), tick(p2)], ext: [ext(p1), ext(p2)] };
}

// ---------- structural symbols ----------
// Each symbol is drawn around an anchor point (the support or load point) and
// rotated by `rot` degrees (clockwise). `s` is the symbol size in points.
// Returns [{ d, fill }] path strings in output coordinates plus text slots.
export const SYMBOLS = {
  pin: "Pinned support",
  roller: "Roller support",
  fixed: "Fixed support",
  pointload: "Point load",
  moment: "Moment",
  north: "North arrow",
  grid: "Grid bubble",
  detail: "Detail mark",
  level: "Level mark",
  revision: "Revision triangle",
  tick: "Checked mark",
  cross: "Wrong mark",
  caret: "Insert text",
  weld: "Weld symbol",
  bolts: "Bolt group",
  count: "Count mark",
  bardot: "Bar in section",
  bardonut: "Bar donut",
};

// Symbols whose label sits inside the shape
export const INNER_LABEL = new Set(["grid", "revision", "count"]);

// Half-size of a symbol's box around its anchor, as [left, top, right, bottom] in units of s
export const SYMBOL_EXTENT = {
  bardot: [0.25, 0.25, 0.25, 0.25], bardonut: [0.25, 0.25, 0.25, 0.25],
  level: [0.6, 0.9, 2.3, 0.1], weld: [0.1, 1.5, 2.5, 0.1], caret: [0.4, 1.3, 0.4, 0.1], bolts: [0.6, 0.6, 0.6, 1.1], detail: [0.7, 0.7, 0.7, 0.7],
};

export function symbolShapes(kind, x, y, rot, s, z = 1) {
  const r = (rot || 0) * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
  const m = (lx, ly) => [(x + lx * c - ly * sn) * z, (y + lx * sn + ly * c) * z];
  const B = () => pathBuilder(m);
  const out = [];
  const hatch = (y0, x0, x1, n) => {
    const b = B();
    b.M(x0, y0).L(x1, y0);
    for (let i = 0; i <= n; i++) {
      const hx = x0 + (x1 - x0) * i / n;
      b.M(hx, y0).L(hx - s * 0.16, y0 + s * 0.16);
    }
    out.push({ d: b.toString(), fill: false });
  };
  switch (kind) {
    case "pin": {
      out.push({ d: B().M(0, 0).L(-s * 0.45, s * 0.75).L(s * 0.45, s * 0.75).Z().toString(), fill: false });
      out.push({ d: B().ellipse(0, 0, s * 0.09, s * 0.09).toString(), fill: true });
      hatch(s * 0.75, -s * 0.65, s * 0.65, 6);
      break;
    }
    case "roller": {
      out.push({ d: B().M(0, 0).L(-s * 0.45, s * 0.6).L(s * 0.45, s * 0.6).Z().toString(), fill: false });
      out.push({ d: B().ellipse(0, 0, s * 0.09, s * 0.09).toString(), fill: true });
      out.push({ d: B().ellipse(-s * 0.22, s * 0.71, s * 0.1, s * 0.1).toString(), fill: false });
      out.push({ d: B().ellipse(s * 0.22, s * 0.71, s * 0.1, s * 0.1).toString(), fill: false });
      hatch(s * 0.82, -s * 0.65, s * 0.65, 6);
      break;
    }
    case "fixed": {
      const b = B().M(0, -s * 0.6).L(0, s * 0.6);
      for (let i = 0; i <= 6; i++) { const hy = -s * 0.6 + s * 1.2 * i / 6; b.M(0, hy).L(-s * 0.2, hy + s * 0.16); }
      out.push({ d: b.toString(), fill: false });
      break;
    }
    case "pointload": {
      out.push({ d: B().M(0, -s * 1.6).L(0, -s * 0.3).toString(), fill: false });
      out.push({ d: B().M(0, 0).L(-s * 0.14, -s * 0.36).L(s * 0.14, -s * 0.36).Z().toString(), fill: true });
      break;
    }
    case "moment": {
      // 270° clockwise arc of radius 0.6 s with an arrowhead at its end
      const R = s * 0.6, b = B();
      const a0 = -Math.PI * 0.75, a1 = Math.PI * 0.75, n = 18;
      for (let i = 0; i <= n; i++) {
        const t = a0 + (a1 - a0) * i / n;
        i ? b.L(Math.cos(t) * R, Math.sin(t) * R) : b.M(Math.cos(t) * R, Math.sin(t) * R);
      }
      out.push({ d: b.toString(), fill: false });
      const ex = Math.cos(a1) * R, ey = Math.sin(a1) * R;
      const tx = -Math.sin(a1), ty = Math.cos(a1); // tangent direction of travel
      const h = s * 0.3, w = s * 0.13;
      out.push({ d: B().M(ex + tx * h * 0.6, ey + ty * h * 0.6).L(ex - tx * h * 0.4 + ty * w, ey - ty * h * 0.4 - tx * w).L(ex - tx * h * 0.4 - ty * w, ey - ty * h * 0.4 + tx * w).Z().toString(), fill: true });
      out.push({ d: B().ellipse(0, 0, s * 0.06, s * 0.06).toString(), fill: true });
      break;
    }
    case "grid": out.push({ d: B().ellipse(0, 0, s * 0.5, s * 0.5).toString(), fill: false }); break;
    case "count": out.push({ d: B().ellipse(0, 0, s * 0.36, s * 0.36).toString(), fill: false }); break;
    case "detail": {
      out.push({ d: B().ellipse(0, 0, s * 0.62, s * 0.62).toString(), fill: false });
      out.push({ d: B().M(-s * 0.62, 0).L(s * 0.62, 0).toString(), fill: false });
      break;
    }
    case "level": {
      out.push({ d: B().M(-s * 0.3, -s * 0.52).L(s * 0.3, -s * 0.52).L(0, 0).Z().toString(), fill: false });
      out.push({ d: B().M(0, 0).L(-s * 0.15, -s * 0.26).L(s * 0.15, -s * 0.26).Z().toString(), fill: true });
      out.push({ d: B().M(-s * 0.55, 0).L(s * 2.2, 0).toString(), fill: false });
      break;
    }
    case "revision": out.push({ d: B().M(0, -s * 0.62).L(s * 0.58, s * 0.38).L(-s * 0.58, s * 0.38).Z().toString(), fill: false }); break;
    case "tick": out.push({ d: B().M(-s * 0.4, 0).L(-s * 0.1, s * 0.33).L(s * 0.45, -s * 0.4).toString(), fill: false }); break;
    case "cross": out.push({ d: B().M(-s * 0.35, -s * 0.35).L(s * 0.35, s * 0.35).M(s * 0.35, -s * 0.35).L(-s * 0.35, s * 0.35).toString(), fill: false }); break;
    // a bar cut in section (filled dot) and a donut (ring), sized from the symbol size
    case "bardot": out.push({ d: B().ellipse(0, 0, s * 0.18, s * 0.18).toString(), fill: true }); break;
    case "bardonut": out.push({ d: B().ellipse(0, 0, s * 0.22, s * 0.22).ellipseRev(0, 0, s * 0.12, s * 0.12).toString(), fill: true }); break;
    case "caret": out.push({ d: B().M(-s * 0.3, 0).L(0, -s * 0.5).L(s * 0.3, 0).toString(), fill: false }); break;
    case "weld": {
      out.push({ d: B().M(0, 0).L(s * 0.9, -s * 0.9).L(s * 2.4, -s * 0.9).toString(), fill: false });
      out.push({ d: B().M(0, 0).L(s * 0.06, -s * 0.3).L(s * 0.3, -s * 0.06).Z().toString(), fill: true });
      out.push({ d: B().M(s * 1.4, -s * 0.9).L(s * 1.4, -s * 0.5).L(s * 1.8, -s * 0.9).Z().toString(), fill: true });
      break;
    }
    case "bolts": {
      for (const [bx, by] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const cx = bx * s * 0.32, cy = by * s * 0.32, r = s * 0.13;
        out.push({ d: B().ellipse(cx, cy, r, r).toString(), fill: false });
        out.push({ d: B().M(cx - r * 1.5, cy).L(cx + r * 1.5, cy).M(cx, cy - r * 1.5).L(cx, cy + r * 1.5).toString(), fill: false });
      }
      break;
    }
    case "north": {
      out.push({ d: B().ellipse(0, 0, s * 0.62, s * 0.62).toString(), fill: false });
      out.push({ d: B().M(0, -s * 0.55).L(s * 0.22, s * 0.4).L(0, s * 0.22).Z().toString(), fill: true });
      out.push({ d: B().M(0, -s * 0.55).L(-s * 0.22, s * 0.4).L(0, s * 0.22).Z().toString(), fill: false });
      break;
    }
  }
  return out;
}

// Where a symbol's text label goes (page points, before zoom)
export function symbolLabelPos(kind, x, y, rot, s) {
  const r = (rot || 0) * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
  const local = { pin: [0, s * 1.25], roller: [0, s * 1.3], fixed: [-s * 0.45, -s * 0.8], pointload: [0, -s * 1.8], moment: [0, -s * 0.85], north: [0, -s * 0.85],
    grid: [0, 0], revision: [0, s * 0.06], count: [0, 0], level: [s * 0.5, -s * 0.5], caret: [0, -s * 0.9], weld: [s * 1.65, -s * 1.22], bolts: [0, s * 0.85], bardot: [s * 0.55, -s * 0.35], bardonut: [s * 0.6, -s * 0.4] }[kind] || [0, s];
  return { x: x + local[0] * c - local[1] * sn, y: y + local[0] * sn + local[1] * c };
}

// ---------- reinforcement bars and review lines ----------
// A bar from p1 to p2. shape: straight, lbend (90° bend at p2), hook135 (135°
// hook at p2), ubar (90° bends at both ends, same side) or lap (two bars
// overlapping between p1 and p2). side (1 or -1) picks which way bends turn.
export function barGeometry(a) {
  const p1 = { x: a.x, y: a.y }, p2 = { x: a.x2, y: a.y2 };
  const L = dist(p1, p2) || 1;
  const u = { x: (p2.x - p1.x) / L, y: (p2.y - p1.y) / L };
  const side = a.side === -1 ? -1 : 1;
  const n = { x: -u.y * side, y: u.x * side };
  const h = a.hook || 14;
  const at = (p, d, k) => ({ x: p.x + d.x * k, y: p.y + d.y * k });
  const lines = [], dots = [];
  switch (a.shape) {
    case "lbend": lines.push([p1, p2, at(p2, n, h)]); break;
    case "hook135": { const d = { x: (-u.x + n.x) * Math.SQRT1_2, y: (-u.y + n.y) * Math.SQRT1_2 }; lines.push([p1, p2, at(p2, d, h)]); break; }
    case "ubar": lines.push([at(p1, n, h), p1, p2, at(p2, n, h)]); break;
    case "lap": {
      const g = Math.max(1.5, (a.strokeWidth || 2.5) * 0.9), ext = Math.min(h * 2, L);
      lines.push([at(at(p1, u, -ext), n, g), at(p2, n, g)]);
      lines.push([at(p1, n, -g), at(at(p2, u, ext), n, -g)]);
      break;
    }
    default: lines.push([p1, p2]); dots.push(p1, p2);
  }
  return { lines, dots, u, n, p1, p2 };
}

// Section cut line: thin line with view arrows and letters at both ends
export function sectionGeometry(a, s) {
  const p1 = { x: a.x, y: a.y }, p2 = { x: a.x2, y: a.y2 };
  const L = dist(p1, p2) || 1;
  const u = { x: (p2.x - p1.x) / L, y: (p2.y - p1.y) / L };
  const side = a.side === -1 ? -1 : 1;
  const n = { x: -u.y * side, y: u.x * side };
  const arrow = (p) => {
    const tip = { x: p.x + n.x * s * 0.8, y: p.y + n.y * s * 0.8 };
    return { stem: [p, tip], head: [tip, { x: tip.x - n.x * s * 0.3 + u.x * s * 0.14, y: tip.y - n.y * s * 0.3 + u.y * s * 0.14 }, { x: tip.x - n.x * s * 0.3 - u.x * s * 0.14, y: tip.y - n.y * s * 0.3 - u.y * s * 0.14 }] };
  };
  return {
    line: [p1, p2],
    ends: [[{ x: p1.x - u.x * s * 0.2, y: p1.y - u.y * s * 0.2 }, { x: p1.x + u.x * s * 0.5, y: p1.y + u.y * s * 0.5 }], [{ x: p2.x - u.x * s * 0.5, y: p2.y - u.y * s * 0.5 }, { x: p2.x + u.x * s * 0.2, y: p2.y + u.y * s * 0.2 }]],
    arrows: [arrow(p1), arrow(p2)],
    labels: [{ x: p1.x - u.x * s * 0.6, y: p1.y - u.y * s * 0.6 }, { x: p2.x + u.x * s * 0.6, y: p2.y + u.y * s * 0.6 }],
  };
}

// Diagonal hatch lines inside a rectangle (45°, spacing in points)
export function hatchLines(x, y, w, h, spacing) {
  const out = [];
  for (let c = spacing; c < w + h; c += spacing) {
    // line x' + y' = c in box coordinates, clipped to the box
    const a = { x: Math.max(0, c - h), y: Math.min(h, c) }, b = { x: Math.min(w, c), y: Math.max(0, c - w) };
    out.push([{ x: x + a.x, y: y + a.y }, { x: x + b.x, y: y + b.y }]);
  }
  return out;
}

// Uniformly distributed load between p1 and p2 (arrows on the "up" side)
export function udlShapes(a, s, z = 1) {
  const p1 = { x: a.x, y: a.y }, p2 = { x: a.x2, y: a.y2 };
  const L = dist(p1, p2) || 1;
  const ux = (p2.x - p1.x) / L, uy = (p2.y - p1.y) / L;
  let nx = uy, ny = -ux; // left normal in y-down space
  if (ny > 0) { nx = -nx; ny = -ny; } // keep arrows above the member
  const h = s * 0.9;
  const out = [];
  const top = pathBuilder(scaled(z)).M(p1.x + nx * h, p1.y + ny * h).L(p2.x + nx * h, p2.y + ny * h);
  out.push({ d: top.toString(), fill: false });
  const n = Math.max(2, Math.round(L / (s * 0.6)));
  for (let i = 0; i <= n; i++) {
    const bx = p1.x + (p2.x - p1.x) * i / n, by = p1.y + (p2.y - p1.y) * i / n;
    out.push({ d: pathBuilder(scaled(z)).M(bx + nx * h, by + ny * h).L(bx + nx * s * 0.25, by + ny * s * 0.25).toString(), fill: false });
    out.push({ d: arrowHeadPath({ x: bx + nx * h, y: by + ny * h }, { x: bx, y: by }, s * 0.25, z), fill: true });
  }
  const m = mid(p1, p2);
  return { shapes: out, label: { x: m.x + nx * (h + s * 0.35), y: m.y + ny * (h + s * 0.35) } };
}

// ---------- text for standard PDF fonts ----------
// The standard Helvetica font only covers WinAnsi (Latin-1 plus a few extras).
// Common engineering symbols outside it are spelled out instead of failing.
const WIN_ANSI_EXTRA = new Set([0x20AC, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017D, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x017E, 0x0178]);
const REPLACE = {
  "≥": ">=", "≤": "<=", "≠": "!=", "≈": "~", "→": "->", "←": "<-", "↑": "^", "↓": "v", "⇒": "=>", "√": "sqrt", "∞": "inf", "∑": "Sum", "∆": "Delta", "Δ": "Delta", "δ": "delta",
  "α": "alpha", "β": "beta", "γ": "gamma", "ε": "eps", "θ": "theta", "λ": "lambda", "μ": "µ", "π": "pi", "ρ": "rho", "σ": "sigma", "τ": "tau", "φ": "phi", "ϕ": "phi", "Φ": "Ø", "ψ": "psi", "ω": "omega", "Ω": "Ohm",
  "⌀": "Ø", "∅": "Ø", "′": "'", "″": "\"", "−": "-", "‐": "-", "‑": "-", "\u00A0": " ", "\t": "    ", "✓": "OK", "✔": "OK", "✗": "X", "✘": "X", "·": "·",
};

export function isWinAnsiChar(ch) {
  const c = ch.codePointAt(0);
  return (c >= 0x20 && c <= 0x7E) || (c >= 0xA0 && c <= 0xFF) || WIN_ANSI_EXTRA.has(c);
}

// Returns { text, replaced } where replaced counts substituted characters
export function toWinAnsi(str) {
  let out = "", replaced = 0;
  for (const ch of String(str ?? "")) {
    if (ch === "\n" || ch === "\r") { out += ch; continue; }
    if (isWinAnsiChar(ch)) { out += ch; continue; }
    const r = REPLACE[ch];
    replaced++;
    out += r !== undefined ? r : "?";
  }
  return { text: out, replaced };
}
