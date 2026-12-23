// Open PDF Writer Pro — renderer application.
// Annotations are kept in "display points": PDF points measured from the
// top-left corner of the page as it is displayed at zoom 1 with no extra view
// rotation (the page's own /Rotate and crop box are already applied).
// The same geometry (see prims()) draws the screen SVG and the saved PDF.
import * as pdfjsLib from "./pdf.min.mjs";
import * as G from "./markup-geometry.mjs";
import * as DA from "./drawing-audit.mjs";
pdfjsLib.GlobalWorkerOptions.workerSrc = "./pdf.worker.min.mjs";

const pdfLibScript = document.createElement("script");
pdfLibScript.src = "./pdf-lib.min.js";
document.head.appendChild(pdfLibScript);
await new Promise((resolve, reject) => { pdfLibScript.onload = resolve; pdfLibScript.onerror = reject; });

const APP_VERSION = "2.6.0";

const State = {
  pdf: null, pdfBytes: null, fileName: "", filePath: null,
  formValues: {},
  docVersion: 0, dirty: false,
  currentPage: 1, zoom: 1.0, viewRotation: 0,
  activeTab: "home", activeTool: "select",
  toolColor: "#ef4444", toolStrokeWidth: 2, toolOpacity: 1.0,
  toolFontSize: 12, toolFill: false, toolDash: "solid", toolSymbolSize: 28,
  toolFillColor: "", toolFillOpacity: 0.2, toolTextColor: "", // empty colours follow the line colour
  toolBold: false, toolNoBorder: false, toolLineStart: "none", toolLineEnd: "none",
  lockMode: localStorage.getItem("opdf-lock") || "", // "ortho", "polar" or "" (free)
  snapMarkups: localStorage.getItem("opdf-snap-markups") !== "0",
  snapDrawing: localStorage.getItem("opdf-snap-drawing") !== "0",
  annotations: {}, comments: {},
  selectedAnnotationId: null,
  sidebarTab: "thumbs",
  nextIssueNumber: 1,
  pageScales: {},
  measureUnit: localStorage.getItem("opdf-unit") || "mm",
  bookmarks: [],
  author: localStorage.getItem("opdf-author") || "You",
  darkMode: localStorage.getItem("opdf-dark") === "1",
  recent: JSON.parse(localStorage.getItem("opdf-recent") || "[]"),
  textCache: {},
  search: null,
  ocConfig: null, layers: [],
  markupFilter: { type: "all", q: "" },
};
window.State = State;

// Design review: status colors for review cloud badges
const REVIEW_STATUS_COLORS = { open: "#ea580c", accepted: "#16a34a", rejected: "#dc2626", completed: "#0891b2" };
window.REVIEW_STATUS_COLORS = REVIEW_STATUS_COLORS;

const KIND_LABELS = {
  highlight: "Highlight", underline: "Underline", strike: "Strikethrough", freehand: "Pen",
  rect: "Rectangle", ellipse: "Ellipse", cloud: "Cloud", cloud_review: "Review cloud", cloudpoly: "Cloud (polygon)",
  line: "Line", arrow: "Arrow", polyline: "Polyline", polygon: "Polygon", callout: "Callout",
  dimension: "Length", perimeter: "Perimeter", area: "Area", angle: "Angle", mcircle: "Circle",
  text: "Text box", sticky: "Sticky note", stamp: "Stamp", symbol: "Symbol", udl: "Distributed load",
  rebar: "Rebar", section: "Section cut", dimq: "Missing dimension", movetext: "Move text", textsize: "Text size",
  opening: "Opening", deletebox: "Delete mark", stirrup: "Stirrup / tie",
  image: "Image", form_text: "Text field", form_check: "Checkbox", form_radio: "Radio button", form_signature: "Signature box",
};
const MEASURE_KINDS = new Set(["dimension", "perimeter", "area", "angle", "mcircle"]);
const BOX_KINDS = new Set(["rect", "ellipse", "cloud", "cloud_review", "textsize", "opening", "deletebox", "stirrup", "text", "image", "form_text", "form_check", "form_radio", "form_signature"]);
const TWO_POINT_KINDS = new Set(["line", "arrow", "dimension", "mcircle", "udl", "rebar", "section", "dimq"]);
const BAR_TOOLS = { bar_straight: "straight", bar_l: "lbend", bar_135: "hook135", bar_u: "ubar", bar_lap: "lap" };
const BAR_LABELS = { straight: "T16", lbend: "T16", hook135: "T16", ubar: "T12", lap: "Lap 50d" };
// Callout tools: the shape of the text balloon, and what marks the spot: an arrow, a cloud box or a cloud polygon
const CALLOUT_TOOLS = {
  callout: { shape: "rect" }, callout_ellipse: { shape: "ellipse" }, callout_triangle: { shape: "triangle" },
  callout_cloud: { shape: "rect", cloud: "box" }, callout_cloud_ellipse: { shape: "ellipse", cloud: "box" }, callout_cloud_triangle: { shape: "triangle", cloud: "box" },
  callout_poly: { shape: "rect", cloud: "poly" }, callout_poly_ellipse: { shape: "ellipse", cloud: "poly" }, callout_poly_triangle: { shape: "triangle", cloud: "poly" },
};
const calloutToolsBy = (cloud) => Object.keys(CALLOUT_TOOLS).filter(t => CALLOUT_TOOLS[t].cloud === cloud);
const toolLabel = (tool) => KIND_LABELS[tool] || (CALLOUT_TOOLS[tool] ? "Callout" : tool);
const POLY_KINDS = new Set(["polyline", "polygon", "cloudpoly", "perimeter", "area", "angle"]);
const TEXT_MARKUP = new Set(["highlight", "underline", "strike"]);

function toast(msg, duration = 2600) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), duration);
}
window.toast = toast;

function setStatus(msg) { const el = document.getElementById("status"); if (el) el.textContent = msg; }
function makeId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function nowIso() { return new Date().toISOString(); }
function escHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
window.escHtml = escHtml;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- font metrics (shared by the screen and the saved PDF) ----------
const Metrics = await (async () => {
  const { PDFDocument, StandardFonts } = window.PDFLib;
  const d = await PDFDocument.create();
  return {
    regular: await d.embedFont(StandardFonts.Helvetica),
    bold: await d.embedFont(StandardFonts.HelveticaBold),
    italic: await d.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await d.embedFont(StandardFonts.HelveticaBoldOblique),
  };
})();
function fontKey(bold, italic) { return bold && italic ? "boldItalic" : bold ? "bold" : italic ? "italic" : "regular"; }
function textWidth(text, size, bold = false, italic = false) {
  const t = G.toWinAnsi(text).text.replace(/[\r\n]/g, "");
  try { return Metrics[fontKey(bold, italic)].widthOfTextAtSize(t, size); } catch { return t.length * size * 0.55; }
}
// Word wrap to a width (points). Long words are broken by character.
function wrapLines(text, size, maxWidth, bold = false, italic = false) {
  const out = [];
  const W = (t) => textWidth(t, size, bold, italic);
  for (const para of String(text ?? "").split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(" ")) {
      const cand = line ? line + " " + word : word;
      if (W(cand) <= maxWidth) { line = cand; continue; }
      if (line) out.push(line);
      line = "";
      let chunk = "";
      for (const ch of word) {
        if (chunk && W(chunk + ch) > maxWidth) { out.push(chunk); chunk = ch; } else chunk += ch;
      }
      line = chunk;
    }
    out.push(line);
  }
  return out;
}
const LINE_H = 1.2, BASELINE = 0.87;

// ---------- colors ----------
function parseColor(hex) {
  const c = String(hex || "#000000").replace("#", "");
  const full = c.length === 3 ? c.split("").map(ch => ch + ch).join("") : c;
  const r = parseInt(full.slice(0, 2), 16), g = parseInt(full.slice(2, 4), 16), b = parseInt(full.slice(4, 6), 16);
  const a = full.length >= 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1;
  return { r: isNaN(r) ? 0 : r, g: isNaN(g) ? 0 : g, b: isNaN(b) ? 0 : b, a: isNaN(a) ? 1 : a, hex: "#" + full.slice(0, 6) };
}
function pdfRgb(hex) { const c = parseColor(hex); return window.PDFLib.rgb(c.r / 255, c.g / 255, c.b / 255); }

// ---------- page geometry helpers ----------
const pageInfoCache = new Map(); // pageNumber -> { w, h, rotate }
async function getPageInfo(n) {
  const key = State.docVersion + ":" + n;
  if (pageInfoCache.has(key)) return pageInfoCache.get(key);
  const page = await State.pdf.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const info = { w: vp.width, h: vp.height, rotate: page.rotate, transform: vp.transform.slice() };
  pageInfoCache.set(key, info);
  return info;
}
function invertTransform(m) {
  const [a, b, c, d, e, f] = m; const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
function applyT(m, x, y) { return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }; }

// =====================================================================
// Annotation geometry → drawing primitives
// =====================================================================
// prims(a, z) returns what to draw, in output units (page points × z):
//   { t:"path", d, stroke, sw, fill, so, fo, dash, cap, blend }
//   { t:"text", x, y, angle, lines, size, bold, italic, color, opacity, align, bg, bgOpacity }
//      align "center": (x, y) is the centre of the text block, rotated by angle (deg, clockwise)
//      align "left":   (x, y) is the top-left of the text block
//   { t:"image", x, y, w, h, src }
//   { t:"hit", d, sw, fill }   screen-only hit area
// Screen and saved PDF both draw from these, so they match.

function pageScale(pageNumber) { return State.pageScales[pageNumber] || 1; }
function measureOf(a) { return G.measureValues(a, pageScale(a.pageNumber), State.measureUnit); }

function rotMapper(cx, cy, deg, z) {
  const r = (deg || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return (x, y) => { const dx = x - cx, dy = y - cy; return [(cx + dx * c - dy * s) * z, (cy + dx * s + dy * c) * z]; };
}
function rotPoint(px, py, cx, cy, deg) {
  const r = (deg || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const dx = px - cx, dy = py - cy;
  return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
}

function stampSize(text, sub, fontSize = 12) {
  const tw = textWidth(String(text).toUpperCase(), fontSize, true);
  const sw = sub ? textWidth(sub, fontSize * 0.6) : 0;
  return { width: Math.max(tw, sw) + fontSize * 1.6, height: fontSize * (sub ? 2.55 : 1.9) };
}

function prims(a, z, opts = {}) {
  const P = [];
  const B = () => G.pathBuilder(G.scaled(z));
  const color = a.color || "#ef4444";
  const op = a.opacity ?? 1;
  const swPt = a.strokeWidth ?? 2;
  const sw = swPt * z;
  const dashPt = G.dashArray(a.dash, swPt);
  const dash = dashPt ? dashPt.map(v => v * z) : null;
  const fillC = a.fill ? parseColor(a.fill) : null;
  const stroke = (d, extra = {}) => P.push({ t: "path", d, stroke: color, sw, so: op, dash, cap: "round", ...extra });
  const label = (x, y, text, angle = 0, extra = {}) => {
    if (!text) return;
    const size = (a.fontSize || 10) * z;
    P.push({ t: "text", x, y, angle, lines: [text], size, bold: false, color, opacity: 1, align: "center", bg: "#ffffff", bgOpacity: 0.85, ...extra });
  };
  const lineEnd = (style, from, tip) => {
    for (const e of G.lineEndShapes(style, from, tip, Math.max(6, swPt * 3.5), z)) {
      if (e.fill) P.push({ t: "path", d: e.d, fill: color, fo: op }); else stroke(e.d, { dash: null, join: "miter" });
    }
  };
  const border = !(a.noBorder && fillC); // a shape with no fill keeps its outline, or it would vanish
  const blend = a.marker ? "multiply" : undefined; // highlighter pen and box
  const hitPath = (d, fill = false) => P.push({ t: "hit", d, sw: Math.max(10, sw + 6), fill });

  switch (a.kind) {
    case "highlight": case "underline": case "strike": {
      for (const q of a.quads || []) {
        if (a.kind === "highlight") {
          const d = B().rect(q.x, q.y, q.width, q.height).toString();
          P.push({ t: "path", d, fill: color, fo: op, blend: "multiply" });
          hitPath(d, true);
        } else {
          const yy = a.kind === "underline" ? q.y + q.height * 0.9 : q.y + q.height * 0.58;
          const d = B().M(q.x, yy).L(q.x + q.width, yy).toString();
          P.push({ t: "path", d, stroke: color, sw: Math.max(1, q.height * 0.07) * z, so: op, cap: "butt" });
          hitPath(B().rect(q.x, q.y, q.width, q.height).toString(), true);
        }
      }
      break;
    }
    case "freehand": case "polyline": case "polygon": {
      const closed = a.kind === "polygon";
      const d = B().poly(a.points || [], closed).toString();
      const fill = closed && fillC ? { fill: fillC.hex, fo: fillC.a * op } : {};
      if (border) stroke(d, { join: "round", blend, ...fill }); else P.push({ t: "path", d, ...fill });
      const pts = a.points || [], n = pts.length;
      if (a.kind === "polyline" && n > 1) { lineEnd(a.startCap, pts[1], pts[0]); lineEnd(a.endCap, pts[n - 2], pts[n - 1]); }
      hitPath(d, closed && !!fillC);
      break;
    }
    case "rect": case "ellipse": case "cloud": case "cloud_review": {
      const poly = a.kind === "cloud_review" && a.points; // review cloud drawn around any outline
      const { x, y, width: w, height: h } = poly ? (() => { const b = bbox(a); return { x: b.x, y: b.y, width: b.w, height: b.h }; })() : a;
      const review = a.kind === "cloud_review";
      const strokeC = review ? (REVIEW_STATUS_COLORS[a.reviewStatus] || color) : color;
      const arc = clamp(Math.min(w, h) / 4, 5, 12) + swPt * 0.5;
      let d;
      if (a.kind === "rect") d = B().rect(x, y, w, h).toString();
      else if (a.kind === "ellipse") d = B().ellipse(x + w / 2, y + h / 2, w / 2, h / 2).toString();
      else if (poly) d = G.cloudPolygonPath(a.points, z, 8 + swPt * 0.5);
      else d = G.cloudPath(x, y, w, h, z, arc);
      const fill = fillC ? { fill: fillC.hex, fo: fillC.a * op } : {};
      if (swPt > 0 && border) P.push({ t: "path", d, stroke: strokeC, sw, so: op, dash, cap: "round", join: "round", blend, ...fill });
      else if (fillC) P.push({ t: "path", d, blend, ...fill });
      hitPath(d, !!fillC);
      if (review) {
        const r = 8, bx = x + w, by = y;
        const sc = REVIEW_STATUS_COLORS[a.reviewStatus] || "#ea580c";
        P.push({ t: "path", d: B().ellipse(bx, by, r, r).toString(), fill: sc, fo: 1, stroke: "#ffffff", sw: 1.5 * z, so: 1 });
        P.push({ t: "text", x: bx * z, y: by * z, angle: 0, lines: [String(a.issueNumber ?? "?")], size: 9 * z, bold: true, color: "#ffffff", opacity: 1, align: "center" });
        hitPath(B().ellipse(bx, by, r, r).toString(), true);
        if (a.body) {
          const size = 8, maxW = Math.max(w, 140);
          const lines = wrapLines(`#${a.issueNumber}: ${a.body}`, size, maxW).slice(0, 3);
          P.push({ t: "text", x: x * z, y: (y + h + 3) * z, angle: 0, lines, size: size * z, bold: false, color: sc, opacity: 1, align: "left" });
        }
      }
      break;
    }
    case "cloudpoly": {
      const d = G.cloudPolygonPath(a.points || [], z, 8 + swPt * 0.5);
      const fill = fillC ? { fill: fillC.hex, fo: fillC.a * op } : {};
      if (border) stroke(d, { join: "round", ...fill }); else P.push({ t: "path", d, ...fill });
      hitPath(d, !!fillC);
      break;
    }
    case "line": case "arrow": {
      const p1 = { x: a.x, y: a.y }, p2 = { x: a.x2, y: a.y2 };
      const d = B().M(p1.x, p1.y).L(p2.x, p2.y).toString();
      const endCap = a.endCap || (a.kind === "arrow" ? "arrow" : "none");
      stroke(d, { cap: endCap === "arrow" || a.startCap === "arrow" ? "butt" : "round" });
      lineEnd(a.startCap, p2, p1); lineEnd(endCap, p1, p2);
      hitPath(d);
      break;
    }
    case "callout": {
      const tip = { x: a.x, y: a.y };
      const bx = a.bx, by = a.by, bw = a.bw, bh = a.bh;
      if (a.style === "bar") { // rebar callout: dot on the bar, leader to a line with the bar text on it
        const right = bx + bw / 2 >= tip.x;
        const j = { x: right ? bx : bx + bw, y: by + bh };
        const d = B().M(tip.x, tip.y).L(j.x, j.y).L(right ? bx + bw : bx, by + bh).toString();
        stroke(d, { cap: "round", join: "round", dash: null });
        P.push({ t: "path", d: B().ellipse(tip.x, tip.y, Math.max(1.1, swPt * 1.1), Math.max(1.1, swPt * 1.1)).toString(), fill: color, fo: op });
        const size = a.fontSize || 11, pad = 3;
        const lines = wrapLines(a.text || "", size, Math.max(10, bw - pad * 2));
        if (a.text || opts.screen) P.push({ t: "text", x: (bx + pad) * z, y: (by + pad) * z, angle: 0, lines: a.text ? lines : ["2-T16"], size: size * z, bold: !!a.bold, color: a.text ? color : "#9ca3af", opacity: 1, align: "left", editId: a.id });
        hitPath(d); hitPath(B().rect(bx, by, bw, bh).toString(), true);
        break;
      }
      // the leader joins the balloon's outline to the tip, or to the cloud around the spot
      const shape = a.shape || "rect";
      const c = { x: bx + bw / 2, y: by + bh / 2 };
      let to = a.points ? G.nearestOnPolygon(a.points, c) : tip;
      const j = G.calloutAnchor(shape, bx, by, bw, bh, to);
      if (a.points) {
        to = G.nearestOnPolygon(a.points, j);
        const cd = G.cloudPolygonPath(a.points, z, 8 + swPt * 0.5);
        stroke(cd, { join: "round" }); hitPath(cd);
      }
      const leader = B().M(j.x, j.y).L(to.x, to.y).toString();
      stroke(leader, { cap: "butt", dash: null });
      if (!a.points) lineEnd(a.endCap || "arrow", j, to);
      const boxD = G.calloutOutline(shape, bx, by, bw, bh, z);
      const back = fillC ? { fill: fillC.hex, fo: fillC.a * op } : { fill: "#ffffff", fo: 0.9 };
      P.push({ t: "path", d: boxD, ...(a.noBorder ? {} : { stroke: color, sw, so: op }), ...back, join: "miter" });
      const size = a.fontSize || 11, r = editRect(a);
      const lines = a.text ? wrapLines(a.text, size, Math.max(10, r.w - r.pad * 2), a.bold, a.italic) : ["Type callout text"];
      const mid = shape !== "rect"; // text is centred in a circle or triangle
      if (a.text || opts.screen) P.push({
        t: "text", x: (mid ? r.x + r.w / 2 : r.x + r.pad) * z, y: (r.y + r.pad + (mid ? lines.length * size * LINE_H / 2 : 0)) * z, angle: 0, lines, size: size * z,
        bold: !!a.bold, italic: !!a.italic, color: a.text ? a.textColor || color : "#9ca3af", opacity: 1, align: mid ? "center" : "left", editId: a.id,
      });
      hitPath(leader); hitPath(boxD, true);
      break;
    }
    case "dimension": {
      const g = G.dimensionGeometry(a);
      const b = B().M(g.line[0].x, g.line[0].y).L(g.line[1].x, g.line[1].y);
      for (const [s, e] of [...g.ticks, ...g.ext]) b.M(s.x, s.y).L(e.x, e.y);
      const d = b.toString();
      stroke(d, { cap: "butt", dash: null });
      const m = measureOf(a);
      const L = G.alongLabel(g.line[0], g.line[1], (a.fontSize || 10) * 0.85);
      label(L.x * z, L.y * z, a.labelOverride || m.label, L.angle);
      hitPath(d);
      break;
    }
    case "perimeter": case "area": {
      const pts = a.points || [];
      const closed = a.kind === "area";
      const d = B().poly(pts, closed).toString();
      const fill = closed ? { fill: color, fo: 0.12 } : {};
      stroke(d, { join: "round", ...fill });
      for (const p of pts) P.push({ t: "path", d: B().ellipse(p.x, p.y, 1.6, 1.6).toString(), fill: color, fo: op });
      const m = measureOf(a);
      if (closed && pts.length > 2) {
        const c = G.polygonCentroid(pts);
        label(c.x * z, c.y * z, m.label);
      } else if (pts.length > 1) {
        let best = 1, bl = -1;
        for (let i = 1; i < pts.length; i++) { const l = G.dist(pts[i - 1], pts[i]); if (l > bl) { bl = l; best = i; } }
        const L = G.alongLabel(pts[best - 1], pts[best], (a.fontSize || 10) * 0.85);
        label(L.x * z, L.y * z, m.label, L.angle);
      }
      hitPath(d, closed);
      break;
    }
    case "angle": {
      const [p, v, q] = a.points || [];
      if (!p || !v) break;
      const b = B().M(p.x, p.y).L(v.x, v.y);
      if (q) b.L(q.x, q.y);
      const d = b.toString();
      stroke(d, { join: "miter" });
      if (q) {
        const r = Math.min(24, 0.4 * Math.min(G.dist(p, v), G.dist(q, v)));
        let a1 = Math.atan2(p.y - v.y, p.x - v.x), a2 = Math.atan2(q.y - v.y, q.x - v.x);
        let da = a2 - a1; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
        const arc = B();
        for (let i = 0; i <= 16; i++) { const t = a1 + da * i / 16; i ? arc.L(v.x + Math.cos(t) * r, v.y + Math.sin(t) * r) : arc.M(v.x + Math.cos(t) * r, v.y + Math.sin(t) * r); }
        stroke(arc.toString(), { dash: null, sw: Math.max(1, swPt * 0.6) * z });
        const mid = a1 + da / 2, lr = r + (a.fontSize || 10) * 1.3;
        label((v.x + Math.cos(mid) * lr) * z, (v.y + Math.sin(mid) * lr) * z, measureOf(a).label);
      }
      hitPath(d);
      break;
    }
    case "mcircle": {
      const R = Math.hypot(a.x2 - a.x, a.y2 - a.y);
      const d = B().ellipse(a.x, a.y, R, R).toString();
      stroke(d, { fill: color, fo: 0.06 });
      const rd = B().M(a.x, a.y).L(a.x2, a.y2).toString();
      stroke(rd, { dash: null, cap: "butt" });
      P.push({ t: "path", d: B().ellipse(a.x, a.y, 1.8, 1.8).toString(), fill: color, fo: op });
      const L = G.alongLabel({ x: a.x, y: a.y }, { x: a.x2, y: a.y2 }, (a.fontSize || 10) * 0.85);
      label(L.x * z, L.y * z, measureOf(a).label, L.angle);
      hitPath(d); hitPath(rd);
      break;
    }
    case "text": {
      const size = a.fontSize || 12, pad = 2;
      if (a.fill) { const fc = parseColor(a.fill), ct = a.coverTop || 0; P.push({ t: "path", d: B().rect(a.x, a.y - ct, a.width, a.height + ct).toString(), fill: fc.hex, fo: fc.a * op }); }
      if (a.border) P.push({ t: "path", d: B().rect(a.x, a.y, a.width, a.height).toString(), stroke: color, sw: Math.max(0.5, swPt * 0.5) * z, so: op });
      const lines = wrapLines(a.text || "", size, Math.max(10, a.width - pad * 2), a.bold, a.italic);
      if (a.text) P.push({ t: "text", x: (a.x + pad) * z, y: (a.y + pad) * z, angle: 0, lines, size: size * z, bold: !!a.bold, italic: !!a.italic, color, opacity: op, align: "left", editId: a.id });
      else if (opts.screen) P.push({ t: "text", x: (a.x + pad) * z, y: (a.y + pad) * z, angle: 0, lines: ["Type text"], size: size * z, color: "#9ca3af", opacity: 1, align: "left", editId: a.id });
      hitPath(B().rect(a.x, a.y, a.width, a.height).toString(), true);
      break;
    }
    case "sticky": {
      const s = 20, x = a.x, y = a.y;
      const d = B().M(x, y).L(x + s, y).L(x + s, y + s * 0.7).L(x + s * 0.7, y + s).L(x, y + s).Z().toString();
      P.push({ t: "path", d, fill: color, fo: 1, stroke: "#92400e", sw: 0.8 * z, so: 0.8 });
      const lines = B();
      for (let i = 0; i < 3; i++) lines.M(x + 4, y + 5 + i * 4).L(x + s - 5, y + 5 + i * 4);
      P.push({ t: "path", d: lines.toString(), stroke: "#78350f", sw: 0.9 * z, so: 0.7 });
      hitPath(B().rect(x, y, s, s).toString(), true);
      break;
    }
    case "stamp": {
      const cx = a.x + a.width / 2, cy = a.y + a.height / 2, r = a.rotation || 0;
      const fs = a.fontSize || 12;
      const box = G.pathBuilder(rotMapper(cx, cy, r, z)).rect(a.x, a.y, a.width, a.height);
      P.push({ t: "path", d: box.toString(), stroke: color, sw: 2.2 * z, so: op, fill: "#ffffff", fo: 0.75, join: "miter" });
      const inner = G.pathBuilder(rotMapper(cx, cy, r, z)).rect(a.x + 2.5, a.y + 2.5, a.width - 5, a.height - 5);
      P.push({ t: "path", d: inner.toString(), stroke: color, sw: 0.7 * z, so: op });
      const titleY = a.sub ? a.y + a.height * 0.36 : cy;
      const tp = rotPoint(cx, titleY, cx, cy, r);
      P.push({ t: "text", x: tp.x * z, y: tp.y * z, angle: r, lines: [String(a.text).toUpperCase()], size: fs * z, bold: true, color, opacity: op, align: "center" });
      if (a.sub) {
        const sp = rotPoint(cx, a.y + a.height * 0.74, cx, cy, r);
        P.push({ t: "text", x: sp.x * z, y: sp.y * z, angle: r, lines: [a.sub], size: fs * 0.6 * z, bold: false, color, opacity: op, align: "center" });
      }
      hitPath(box.toString(), true);
      break;
    }
    case "symbol": {
      const s = a.size || 28;
      for (const sh of G.symbolShapes(a.sym, a.x, a.y, a.rotation, s, z)) {
        P.push(sh.fill ? { t: "path", d: sh.d, fill: color, fo: op, stroke: color, sw: Math.max(0.5, swPt * 0.6) * z, so: op } : { t: "path", d: sh.d, stroke: color, sw: Math.max(0.6, swPt * 0.75) * z, so: op, cap: "round", join: "round" });
      }
      if (a.label && a.sym === "detail") { // detail number over sheet number
        const [top, bottom] = a.label.split("/");
        const fsz = Math.min(a.fontSize || 10, s * 0.4) * z;
        P.push({ t: "text", x: a.x * z, y: (a.y - s * 0.28) * z, angle: 0, lines: [top.trim()], size: fsz, bold: true, color, opacity: 1, align: "center" });
        if (bottom) P.push({ t: "text", x: a.x * z, y: (a.y + s * 0.3) * z, angle: 0, lines: [bottom.trim()], size: fsz * 0.85, color, opacity: 1, align: "center" });
      } else if (a.label) {
        const lp = G.symbolLabelPos(a.sym, a.x, a.y, a.rotation, s);
        const inner = G.INNER_LABEL.has(a.sym);
        const fsz = inner ? Math.min(a.fontSize || 10, s * (a.sym === "count" ? 0.4 : 0.45)) : (a.fontSize || 10);
        P.push({ t: "text", x: lp.x * z, y: lp.y * z, angle: 0, lines: [a.label], size: fsz * z, bold: a.sym === "north" || inner, color, opacity: 1, align: a.sym === "level" && !a.rotation ? "left" : "center" });
      }
      { const e = symbolExtent(a); hitPath(B().rect(e.x, e.y, e.w, e.h).toString(), true); }
      break;
    }
    case "rebar": {
      const g = G.barGeometry(a);
      for (const ln of g.lines) { const d = B().poly(ln, false).toString(); stroke(d, { cap: "round", join: "miter", dash: null }); hitPath(d); }
      for (const p of g.dots) P.push({ t: "path", d: B().ellipse(p.x, p.y, swPt * 0.9, swPt * 0.9).toString(), fill: color, fo: op });
      if (a.label) { const L = G.alongLabel(g.p1, g.p2, (a.fontSize || 10) * 0.75 + swPt); label(L.x * z, L.y * z, a.label, L.angle, { bg: null }); }
      break;
    }
    case "section": {
      const s = a.size || 24, g = G.sectionGeometry(a, s);
      stroke(B().poly(g.line, false).toString(), { dash: G.dashArray("dashdot", Math.max(0.5, swPt * 0.5)).map(v => v * z), sw: Math.max(0.5, swPt * 0.5) * z });
      for (const e of g.ends) stroke(B().poly(e, false).toString(), { dash: null, sw: Math.max(1.5, swPt * 1.4) * z, cap: "butt" });
      for (const ar of g.arrows) { stroke(B().poly(ar.stem, false).toString(), { dash: null }); P.push({ t: "path", d: B().poly(ar.head, true).toString(), fill: color, fo: op }); }
      for (const lp of g.labels) P.push({ t: "text", x: lp.x * z, y: lp.y * z, angle: 0, lines: [a.label || "A"], size: (a.fontSize || 14) * z, bold: true, color, opacity: op, align: "center" });
      hitPath(B().poly(g.line, false).toString());
      break;
    }
    case "dimq": {
      const g = G.dimensionGeometry(a);
      stroke(B().poly(g.line, false).toString());
      for (const t of [...g.ticks, ...g.ext]) stroke(B().poly(t, false).toString(), { dash: null });
      const L = G.alongLabel(g.line[0], g.line[1], (a.fontSize || 10) * 0.75 + swPt);
      label(L.x * z, L.y * z, a.label || "Dimension missing", L.angle, { bold: true });
      hitPath(B().poly(g.line, false).toString());
      break;
    }
    case "movetext": {
      // dashed box around the text, arrow to where it should go, ghost box there
      const bx = a.bx, by = a.by, bw = a.bw, bh = a.bh, tip = { x: a.x, y: a.y };
      const c = { x: bx + bw / 2, y: by + bh / 2 };
      const edge = (cx, cy, tx, ty) => { // where the ray from the centre leaves the box
        const dx = tx - cx, dy = ty - cy;
        const k = Math.min(dx ? (bw / 2) / Math.abs(dx) : Infinity, dy ? (bh / 2) / Math.abs(dy) : Infinity, 1);
        return { x: cx + dx * k, y: cy + dy * k };
      };
      const dsh = G.dashArray("dashed", swPt).map(v => v * z);
      const srcD = B().rect(bx, by, bw, bh).toString();
      P.push({ t: "path", d: srcD, stroke: color, sw, so: op, dash: dsh, join: "miter" });
      P.push({ t: "path", d: B().rect(tip.x - bw / 2, tip.y - bh / 2, bw, bh).toString(), stroke: color, sw: sw * 0.7, so: op * 0.6, dash: dsh, join: "miter" });
      const from = edge(c.x, c.y, tip.x, tip.y), to = edge(tip.x, tip.y, c.x, c.y);
      if (G.dist(from, to) > 2) {
        stroke(B().M(from.x, from.y).L(to.x, to.y).toString(), { dash: null, cap: "butt" });
        P.push({ t: "path", d: G.arrowHeadPath(from, to, Math.max(6, swPt * 3.5), z), fill: color, fo: op });
        const L = G.alongLabel(from, to, (a.fontSize || 9) * 0.8);
        label(L.x * z, L.y * z, a.label || "Move text", L.angle, { size: (a.fontSize || 9) * z });
      }
      hitPath(srcD, true); hitPath(B().M(from.x, from.y).L(to.x, to.y).toString());
      break;
    }
    case "textsize": case "opening": case "deletebox": case "stirrup": {
      const { x, y, width: w, height: h } = a;
      const fs = a.fontSize || 9;
      if (a.kind === "stirrup") {
        const r = Math.min(w, h) * 0.12;
        const d = B().M(x + r, y).L(x + w - r, y).Q(x + w, y, x + w, y + r).L(x + w, y + h - r).Q(x + w, y + h, x + w - r, y + h)
          .L(x + r, y + h).Q(x, y + h, x, y + h - r).L(x, y + r).Q(x, y, x + r, y).Z().toString();
        stroke(d, { join: "round" });
        const k = Math.min(w, h) * 0.28; // 135° hooks at the top-left corner, turned into the core
        stroke(B().M(x + r, y).L(x + r + k * 0.7071, y + k * 0.7071).M(x, y + r).L(x + k * 0.7071, y + r + k * 0.7071).toString(), { dash: null });
        if (a.label) label((x + w / 2) * z, (y + h + fs * 0.9) * z, a.label, 0, { size: fs * z });
        hitPath(d, false);
        break;
      }
      const d = B().rect(x, y, w, h).toString();
      stroke(d, { join: "miter" });
      if (a.kind === "opening") stroke(B().M(x, y).L(x + w, y + h).M(x + w, y).L(x, y + h).toString(), { dash: null });
      if (a.kind === "deletebox") {
        const b = B();
        for (const [p, q] of G.hatchLines(x, y, w, h, Math.max(4, Math.min(w, h) / 6))) b.M(p.x, p.y).L(q.x, q.y);
        P.push({ t: "path", d: b.toString(), stroke: color, sw: Math.max(0.5, swPt * 0.5) * z, so: op * 0.8 });
      }
      if (a.label) {
        if (a.kind === "textsize") P.push({ t: "text", x: x * z, y: (y - fs * 1.25) * z, angle: 0, lines: [a.label], size: fs * z, bold: true, color, opacity: op, align: "left", bg: "#ffffff", bgOpacity: 0.85 });
        else label((x + w / 2) * z, (y + h / 2) * z, a.label, 0, { size: fs * z, bold: true });
      }
      hitPath(d, true);
      break;
    }
    case "udl": {
      const s = a.size || 24;
      const u = G.udlShapes(a, s, z);
      for (const sh of u.shapes) P.push(sh.fill ? { t: "path", d: sh.d, fill: color, fo: op } : { t: "path", d: sh.d, stroke: color, sw: Math.max(0.6, swPt * 0.75) * z, so: op, cap: "round" });
      if (a.label) P.push({ t: "text", x: u.label.x * z, y: u.label.y * z, angle: 0, lines: [a.label], size: (a.fontSize || 10) * z, color, opacity: 1, align: "center" });
      const bb = bbox(a);
      hitPath(B().rect(bb.x, bb.y, bb.w, bb.h).toString(), true);
      break;
    }
    case "image": {
      P.push({ t: "image", x: a.x * z, y: a.y * z, w: a.width * z, h: a.height * z, src: a.src, opacity: op });
      hitPath(B().rect(a.x, a.y, a.width, a.height).toString(), true);
      break;
    }
    case "form_text": case "form_check": case "form_radio": case "form_signature": {
      const { x, y, width: w, height: h } = a;
      if (a.kind === "form_signature" || opts.screen) {
        const d = a.kind === "form_radio" ? B().ellipse(x + w / 2, y + h / 2, w / 2, h / 2).toString() : B().rect(x, y, w, h).toString();
        P.push({ t: "path", d, stroke: color, sw: 1 * z, so: 1, fill: "#ffffff", fo: 0.6 });
        if (a.kind === "form_signature") {
          P.push({ t: "path", d: B().M(x + 6, y + h - 8).L(x + w - 6, y + h - 8).toString(), stroke: "#374151", sw: 0.8 * z, so: 1 });
          P.push({ t: "text", x: (x + 6) * z, y: (y + h - 7) * z, angle: 0, lines: ["Sign here"], size: 6.5 * z, color: "#6b7280", opacity: 1, align: "left" });
          P.push({ t: "text", x: (x + 6) * z, y: (y + h - 20) * z, angle: 0, lines: ["X"], size: 10 * z, bold: true, color: "#374151", opacity: 1, align: "left" });
        } else if (a.kind === "form_text") {
          P.push({ t: "text", x: (x + 3) * z, y: (y + h / 2 - 4) * z, angle: 0, lines: [a.name || "Text field"], size: 7 * z, color: "#9ca3af", opacity: 1, align: "left" });
        } else if (a.kind === "form_check") {
          P.push({ t: "path", d: B().M(x + w * 0.22, y + h * 0.52).L(x + w * 0.42, y + h * 0.74).L(x + w * 0.8, y + h * 0.28).toString(), stroke: "#d1d5db", sw: 1.4 * z, so: 1 });
        }
      }
      hitPath(B().rect(x, y, w, h).toString(), true);
      break;
    }
  }
  return P;
}
window.prims = prims;

// ---------- bounding boxes, moving and handles ----------
function bbox(a) {
  let xs = [], ys = [];
  const add = (x, y) => { xs.push(x); ys.push(y); };
  switch (a.kind) {
    case "highlight": case "underline": case "strike":
      for (const q of a.quads || []) { add(q.x, q.y); add(q.x + q.width, q.y + q.height); } break;
    case "line": case "arrow": case "dimension": case "udl": add(a.x, a.y); add(a.x2, a.y2);
      if (a.kind === "udl") { const s = a.size || 24; const u = G.udlShapes(a, s, 1); add(u.label.x, u.label.y); }
      break;
    case "mcircle": { const R = Math.hypot(a.x2 - a.x, a.y2 - a.y); add(a.x - R, a.y - R); add(a.x + R, a.y + R); break; }
    case "callout": if (a.points) for (const p of a.points) add(p.x, p.y); else add(a.x, a.y);
      add(a.bx, a.by); add(a.bx + a.bw, a.by + a.bh); break;
    case "sticky": add(a.x, a.y); add(a.x + 20, a.y + 20); break;
    case "symbol": { const e = symbolExtent(a); add(e.x, e.y); add(e.x + e.w, e.y + e.h); break; }
    case "rebar": { const g = G.barGeometry(a); for (const ln of g.lines) for (const p of ln) add(p.x, p.y); break; }
    case "section": { const sz = a.size || 24, g = G.sectionGeometry(a, sz); for (const p of [...g.line, ...g.arrows.map(r => r.stem[1]), ...g.labels]) add(p.x, p.y); break; }
    case "dimq": add(a.x, a.y); add(a.x2, a.y2); break;
    case "movetext": add(a.bx, a.by); add(a.bx + a.bw, a.by + a.bh); add(a.x - a.bw / 2, a.y - a.bh / 2); add(a.x + a.bw / 2, a.y + a.bh / 2); break;
    case "stamp": {
      const cx = a.x + a.width / 2, cy = a.y + a.height / 2;
      for (const [px, py] of [[a.x, a.y], [a.x + a.width, a.y], [a.x, a.y + a.height], [a.x + a.width, a.y + a.height]]) { const p = rotPoint(px, py, cx, cy, a.rotation); add(p.x, p.y); }
      break;
    }
    default:
      if (a.points) for (const p of a.points) add(p.x, p.y);
      else { add(a.x, a.y); add(a.x + (a.width || 0), a.y + (a.height || 0)); }
  }
  if (!xs.length) return { x: a.x || 0, y: a.y || 0, w: 0, h: 0 };
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
window.bbox = bbox;

// Box a symbol covers, unrotated symbols use their own shape extents
function symbolExtent(a) {
  const s = a.size || 28, e = G.SYMBOL_EXTENT[a.sym];
  if (!e || a.rotation) { const r = s * (e ? Math.max(...e) : 0.9); return { x: a.x - r, y: a.y - r, w: r * 2, h: r * 2 }; }
  return { x: a.x - e[0] * s, y: a.y - e[1] * s, w: (e[0] + e[2]) * s, h: (e[1] + e[3]) * s };
}

function translateAnn(a, dx, dy) {
  for (const k of ["x", "bx"]) if (typeof a[k] === "number") a[k] += dx;
  for (const k of ["y", "by"]) if (typeof a[k] === "number") a[k] += dy;
  if (typeof a.x2 === "number") { a.x2 += dx; a.y2 += dy; }
  if (a.points) for (const p of a.points) { p.x += dx; p.y += dy; }
  if (a.quads) for (const q of a.quads) { q.x += dx; q.y += dy; }
}
function canMove(a) { return !TEXT_MARKUP.has(a.kind); }

function handlesOf(a) {
  const H = [];
  const box = (x, y, w, h, pre = "") => {
    H.push({ id: pre + "nw", x, y }, { id: pre + "n", x: x + w / 2, y }, { id: pre + "ne", x: x + w, y },
      { id: pre + "e", x: x + w, y: y + h / 2 }, { id: pre + "se", x: x + w, y: y + h },
      { id: pre + "s", x: x + w / 2, y: y + h }, { id: pre + "sw", x, y: y + h }, { id: pre + "w", x, y: y + h / 2 });
  };
  if (a.kind === "cloud_review" && a.points) a.points.forEach((p, i) => H.push({ id: "v" + i, x: p.x, y: p.y }));
  else if (BOX_KINDS.has(a.kind)) box(a.x, a.y, a.width, a.height);
  else if (a.kind === "callout" || a.kind === "movetext") { 
    box(a.bx, a.by, a.bw, a.bh, "b");
    if (a.points) a.points.forEach((p, i) => H.push({ id: "v" + i, x: p.x, y: p.y })); else H.push({ id: "tip", x: a.x, y: a.y });
  }
  else if (TWO_POINT_KINDS.has(a.kind)) H.push({ id: "p1", x: a.x, y: a.y }, { id: "p2", x: a.x2, y: a.y2 });
  else if (POLY_KINDS.has(a.kind)) (a.points || []).forEach((p, i) => H.push({ id: "v" + i, x: p.x, y: p.y }));
  return H;
}

function applyHandle(a, hid, px, py, orig) {
  if (hid === "p1") { a.x = px; a.y = py; return; }
  if (hid === "p2") { a.x2 = px; a.y2 = py; return; }
  if (hid === "tip") { a.x = px; a.y = py; return; }
  if (hid[0] === "v") { const i = +hid.slice(1); if (a.points[i]) { a.points[i].x = px; a.points[i].y = py; } return; }
  const isB = hid[0] === "b" && (a.kind === "callout" || a.kind === "movetext");
  const h = isB ? hid.slice(1) : hid;
  const o = isB ? { x: orig.bx, y: orig.by, w: orig.bw, h: orig.bh } : { x: orig.x, y: orig.y, w: orig.width, h: orig.height };
  let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
  if (h.includes("w")) x0 = px; if (h.includes("e")) x1 = px;
  if (h.includes("n")) y0 = py; if (h.includes("s")) y1 = py;
  const nx = Math.min(x0, x1), ny = Math.min(y0, y1), nw = Math.max(4, Math.abs(x1 - x0)), nh = Math.max(4, Math.abs(y1 - y0));
  if (isB) { a.bx = nx; a.by = ny; a.bw = nw; a.bh = nh; } else { a.x = nx; a.y = ny; a.width = nw; a.height = nh; }
}

// Points on the page's own drawing, in display points, sorted into 20 pt squares for quick lookup
const SNAP_CELL = 20;
const drawingPoints = new Map(); // docVersion:page -> Map of squares, or null while loading
async function loadDrawingPoints(pageNum) {
  const key = State.docVersion + ":" + pageNum;
  if (drawingPoints.has(key)) return;
  for (const k of drawingPoints.keys()) if (!k.startsWith(State.docVersion + ":")) drawingPoints.delete(k);
  drawingPoints.set(key, null);
  try {
    const page = await State.pdf.getPage(pageNum);
    const info = await getPageInfo(pageNum);
    const cells = new Map();
    for (const p of DA.drawingSnapPoints(await page.getOperatorList(), pdfjsLib.OPS)) {
      const q = { ...applyT(info.transform, p.x, p.y), layer: p.layer };
      const c = Math.floor(q.x / SNAP_CELL) + "," + Math.floor(q.y / SNAP_CELL);
      if (cells.has(c)) cells.get(c).push(q); else cells.set(c, [q]);
    }
    if (drawingPoints.has(key)) drawingPoints.set(key, cells);
  } catch (err) { console.warn("Drawing snap points", err); }
}
function drawingPointsNear(pageNum, p, tol) {
  const cells = drawingPoints.get(State.docVersion + ":" + pageNum);
  if (!cells) { loadDrawingPoints(pageNum); return []; }
  const out = [], at = (v) => Math.floor(v / SNAP_CELL);
  for (let i = at(p.x - tol); i <= at(p.x + tol); i++) for (let j = at(p.y - tol); j <= at(p.y + tol); j++) out.push(...(cells.get(i + "," + j) || []));
  return out.filter(q => !q.layer || State.ocConfig?.getGroup?.(q.layer)?.visible !== false);
}

// Points on markups that the drawing and measuring tools snap to
function snapPoints(pageNumber, excludeId) {
  const pts = [];
  for (const a of Object.values(State.annotations)) {
    if (a.pageNumber !== pageNumber || a.id === excludeId) continue;
    if (typeof a.x2 === "number") pts.push({ x: a.x, y: a.y }, { x: a.x2, y: a.y2 });
    if (a.points) pts.push(...a.points);
    if (BOX_KINDS.has(a.kind)) pts.push({ x: a.x, y: a.y }, { x: a.x + a.width, y: a.y }, { x: a.x, y: a.y + a.height }, { x: a.x + a.width, y: a.y + a.height });
    if (a.kind === "symbol") pts.push({ x: a.x, y: a.y });
  }
  return pts;
}

// =====================================================================
// Page view: one page, continuous scrolling, two pages, or two pages
// continuous. Pages are laid out as empty slots of the right size and
// drawn when they scroll near the screen.
// =====================================================================
const VIEW_MODES = {
  single: "Single page", continuous: "Continuous scrolling",
  two: "Two pages", "two-continuous": "Two pages, continuous",
};
State.viewMode = VIEW_MODES[localStorage.getItem("opdf-view")] ? localStorage.getItem("opdf-view") : "continuous";
const isContinuous = () => State.viewMode === "continuous" || State.viewMode === "two-continuous";
const isTwoUp = () => State.viewMode === "two" || State.viewMode === "two-continuous";
const spreadStart = (n) => (n % 2 === 1 ? n : n - 1); // pages side by side: 1-2, 3-4, …

const slots = new Map();      // pageNum -> page-wrap element in the view
const drawn = new Map();      // pageNum -> { key, task }
let viewKey = "";             // what the current slots were built for
let lazyObserver = null;
let suppressScrollSync = false;

function pagesInView() {
  const n = State.pdf.numPages, cur = State.currentPage;
  if (isContinuous()) return Array.from({ length: n }, (_, i) => i + 1);
  if (isTwoUp()) { const s = spreadStart(cur); return s + 1 <= n ? [s, s + 1] : [s]; }
  return [cur];
}

function slotSize(info) {
  const z = State.zoom, w = info.w * z, h = info.h * z;
  return State.viewRotation % 180 ? { w: h, h: w } : { w, h };
}

async function buildView() {
  const vc = document.getElementById("viewerContent");
  const pages = pagesInView();
  const infos = await Promise.all(pages.map(p => getPageInfo(p)));
  for (const d of drawn.values()) try { d.task?.cancel(); } catch {}
  drawn.clear(); slots.clear();
  lazyObserver?.disconnect();
  const frag = document.createDocumentFragment();
  let row = null;
  pages.forEach((p, i) => {
    if (!isTwoUp() || !row || spreadStart(p) === p) {
      row = document.createElement("div");
      row.className = "page-row";
      frag.appendChild(row);
    }
    const { w, h } = slotSize(infos[i]);
    const wrap = document.createElement("div");
    wrap.className = "page-wrap";
    wrap.dataset.pageNum = p;
    wrap.style.width = w + "px"; wrap.style.height = h + "px";
    row.appendChild(wrap);
    slots.set(p, wrap);
  });
  vc.classList.toggle("two-up", isTwoUp());
  vc.replaceChildren(frag);
  const viewer = document.getElementById("viewer");
  lazyObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const p = +e.target.dataset.pageNum;
      if (e.isIntersecting) drawPage(p);
      else if (Math.abs(p - State.currentPage) > 6) releasePage(p);
    }
  }, { root: viewer, rootMargin: "800px 400px" });
  for (const wrap of slots.values()) lazyObserver.observe(wrap);
}

function releasePage(p) {
  const d = drawn.get(p), wrap = slots.get(p);
  if (!d || !wrap) return;
  if (State.draft?.pageNum === p || (State.editingId && State.annotations[State.editingId]?.pageNumber === p)) return;
  try { d.task?.cancel(); } catch {}
  drawn.delete(p);
  wrap.replaceChildren();
}

// Draw one page into its slot (canvas, text layer, markups, search highlights)
async function drawPage(pageNum) {
  const wrap = slots.get(pageNum);
  if (!wrap || !State.pdf) return;
  const key = viewKey;
  if (drawn.get(pageNum)?.key === key) return drawn.get(pageNum).done;
  const entry = { key, task: null };
  entry.done = (async () => {
    let page;
    try { page = await State.pdf.getPage(pageNum); } catch (err) { console.error(err); return; }
    if (drawn.get(pageNum) !== entry) return;
    const z = State.zoom;
    const vp = page.getViewport({ scale: z });
    const w = vp.width, h = vp.height, rot = State.viewRotation;
    const container = document.createElement("div");
    container.className = "page-container";
    container.dataset.pageNum = pageNum;
    container.style.width = w + "px"; container.style.height = h + "px";
    container.style.transformOrigin = "0 0";
    container.style.transform = rot === 90 ? `translate(${h}px,0) rotate(90deg)` : rot === 180 ? `translate(${w}px,${h}px) rotate(180deg)` : rot === 270 ? `translate(0,${w}px) rotate(270deg)` : "";
    // Sharp on high-DPI screens, but keep the canvas within memory limits
    let scale = window.devicePixelRatio || 1;
    const maxPixels = 32e6;
    if (w * h * scale * scale > maxPixels) scale = Math.sqrt(maxPixels / (w * h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(w * scale); canvas.height = Math.floor(h * scale);
    canvas.style.width = w + "px"; canvas.style.height = h + "px";
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const params = { canvasContext: ctx, viewport: vp };
    if (scale !== 1) params.transform = [scale, 0, 0, scale, 0, 0];
    if (State.ocConfig) params.optionalContentConfigPromise = Promise.resolve(State.ocConfig);
    entry.task = page.render(params);
    try { await entry.task.promise; }
    catch (err) { if (err?.name !== "RenderingCancelledException") console.error(err); return; }
    if (drawn.get(pageNum) !== entry) return;
    container.appendChild(canvas);
    const badge = document.createElement("div");
    badge.className = "page-num-badge"; badge.textContent = "Page " + pageNum;
    container.appendChild(badge);
    const textDiv = document.createElement("div");
    textDiv.className = "textLayer";
    container.style.setProperty("--total-scale-factor", z);
    container.appendChild(textDiv);
    const annLayer = document.createElement("div");
    annLayer.className = "annotation-layer"; annLayer.dataset.pageNum = pageNum;
    container.appendChild(annLayer);
    wrap.replaceChildren(container);
    renderAnnotationsForPage(pageNum);
    attachToolHandlers(container, pageNum);
    renderSearchHighlights(container, pageNum, vp);
    loadPageLinks(pageNum);
    renderFormLayer(container, pageNum);
    try {
      const tl = new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent({ includeMarkedContent: true, disableNormalization: true }), container: textDiv, viewport: vp });
      await tl.render();
      const end = document.createElement("div"); end.className = "endOfContent"; textDiv.appendChild(end);
      enableTextDrag(textDiv);
    } catch (err) { if (err?.name !== "AbortException") console.warn("Text layer", err); }
  })();
  drawn.set(pageNum, entry);
  return entry.done;
}

// Show pageNum: rebuilds the view when the document, zoom, rotation or
// layout changed, then scrolls to the page. Keeps the scroll position on
// a rebuild that shows the same page.
async function renderPage(pageNum = State.currentPage, { keepScroll = true } = {}) {
  if (!State.pdf) return;
  pageNum = clamp(pageNum | 0, 1, State.pdf.numPages);
  const viewer = document.getElementById("viewer");
  const samePage = pageNum === State.currentPage;
  const anchor = keepScroll && samePage ? scrollAnchor() : null;
  State.currentPage = pageNum;
  const pages = isContinuous() ? "all" : pagesInView().join(",");
  const key = [State.docVersion, State.zoom, State.viewRotation, State.viewMode, pages, State.pdf.numPages].join("|");
  suppressScrollSync = true;
  if (key !== viewKey || !slots.size) {
    viewKey = key;
    await buildView();
  }
  if (anchor && anchor.page === pageNum) restoreScrollAnchor(anchor);
  else if (isContinuous()) scrollToPage(pageNum);
  else viewer.scrollTop = 0;
  updatePageUI();
  await drawPage(pageNum);
  requestAnimationFrame(() => { suppressScrollSync = false; });
  savePosition();
}
window.renderPage = renderPage;

// Rebuild the view from scratch (after zoom, rotation or layout changes)
async function rebuildView() { viewKey = ""; await renderPage(State.currentPage); }
window.rebuildView = rebuildView;

function scrollToPage(p, offsetY = 0) {
  const wrap = slots.get(p), viewer = document.getElementById("viewer");
  if (!wrap || !viewer) return;
  const vr = viewer.getBoundingClientRect(), r = wrap.getBoundingClientRect();
  viewer.scrollTop += r.top - vr.top - 12 + offsetY;
}

// Where in which page the top of the screen is, so it can be restored
function scrollAnchor() {
  const viewer = document.getElementById("viewer");
  const wrap = slots.get(State.currentPage);
  if (!viewer || !wrap) return null;
  const vr = viewer.getBoundingClientRect(), r = wrap.getBoundingClientRect();
  return { page: State.currentPage, fy: (vr.top - r.top) / (r.height || 1), fx: viewer.scrollLeft / Math.max(1, viewer.scrollWidth) };
}
function restoreScrollAnchor(a) {
  const viewer = document.getElementById("viewer");
  const wrap = slots.get(a.page);
  if (!viewer || !wrap) return;
  const vr = viewer.getBoundingClientRect(), r = wrap.getBoundingClientRect();
  viewer.scrollTop += r.top - vr.top + a.fy * r.height;
  viewer.scrollLeft = a.fx * viewer.scrollWidth;
}

// In continuous views the current page follows the scrolling
function syncCurrentPageFromScroll() {
  if (suppressScrollSync || !isContinuous() || !slots.size) return;
  const viewer = document.getElementById("viewer");
  const vr = viewer.getBoundingClientRect();
  const probe = vr.top + Math.min(vr.height * 0.35, 240);
  let best = null, bestDist = Infinity;
  for (const [p, wrap] of slots) {
    const r = wrap.getBoundingClientRect();
    if (r.bottom < vr.top - 2000 || r.top > vr.bottom + 2000) continue;
    const d = probe < r.top ? r.top - probe : probe > r.bottom ? probe - r.bottom : 0;
    if (d < bestDist || (d === bestDist && Math.abs(r.left + r.width / 2 - (vr.left + vr.width / 2)) < 50)) { bestDist = d; best = p; }
    if (d === 0 && !isTwoUp()) break;
  }
  if (best && best !== State.currentPage) {
    State.currentPage = best;
    updatePageUI();
    if (State.activeTab === "measure" || State.activeTab === "markup") UI.renderRibbon();
    savePosition();
  }
}
{
  let raf = 0;
  document.getElementById("viewer").addEventListener("scroll", () => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; syncCurrentPageFromScroll(); });
  }, { passive: true });
}

window.setViewMode = async (mode) => {
  if (!VIEW_MODES[mode]) return;
  State.viewMode = mode;
  localStorage.setItem("opdf-view", mode);
  renderViewControls();
  if (State.activeTab === "view") UI.renderRibbon();
  if (State.pdf) { viewKey = ""; await renderPage(State.currentPage, { keepScroll: false }); }
  setStatus(VIEW_MODES[mode]);
};

// Remember the page and zoom of each file
let posTimer = null;
function savePosition() {
  if (!State.pdf) return;
  clearTimeout(posTimer);
  posTimer = setTimeout(() => {
    try { localStorage.setItem("opdf-pos:" + fileKey(), JSON.stringify({ page: State.currentPage, zoom: State.zoom })); } catch {}
  }, 400);
}
function savedPosition() {
  try { return JSON.parse(localStorage.getItem("opdf-pos:" + fileKey()) || "null"); } catch { return null; }
}


// ---------- blank pages ----------
const PAGE_SIZES = { a4: [595.28, 841.89], a3: [841.89, 1190.55], letter: [612, 792], legal: [612, 1008] };
window.showBlankPageDialog = () => {
  if (!State.pdf) return;
  showModal(`<h3>Insert blank pages</h3>
    <label>Size</label><select id="bpSize"><option value="same">Same as page ${State.currentPage}</option><option value="a4">A4</option><option value="a3">A3</option><option value="letter">Letter</option><option value="legal">Legal</option></select>
    <label>Orientation</label><select id="bpOrient"><option value="auto">As the size above</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select>
    <label>How many</label><input type="number" id="bpCount" min="1" max="100" value="1" />
    <label>Where</label><select id="bpPos"><option value="after">After page ${State.currentPage}</option><option value="before">Before page ${State.currentPage}</option><option value="end">At the end</option></select>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="insertBlankPages()">Insert</button></div>`);
};
window.insertBlankPages = async () => {
  const sizeKey = document.getElementById("bpSize").value, orient = document.getElementById("bpOrient").value;
  const n = clamp(parseInt(document.getElementById("bpCount").value, 10) || 1, 1, 100), pos = document.getElementById("bpPos").value;
  closeModal();
  try {
    let [w, h] = PAGE_SIZES[sizeKey] || [0, 0];
    if (sizeKey === "same") { const info = await getPageInfo(State.currentPage); w = info.w; h = info.h; }
    if (orient === "portrait" && w > h) [w, h] = [h, w];
    if (orient === "landscape" && h > w) [w, h] = [h, w];
    const at = pos === "after" ? State.currentPage : pos === "before" ? State.currentPage - 1 : State.pdf.numPages;
    snapshot();
    await withPdfLib(async (doc) => { for (let i = 0; i < n; i++) doc.insertPage(at + i, [w, h]); });
    remapPages(p => p > at ? p + n : p);
    State.currentPage = at + 1;
    await renderPage(State.currentPage, { keepScroll: false }); UI.renderSidebar();
    toast(`Inserted ${n} blank page${n > 1 ? "s" : ""}`);
  } catch (err) { console.error(err); toast("Insert failed: " + err.message); }
};

// ---------- images to PDF ----------
async function imageFileToPng(file) {
  // PNG and JPEG go in as they are; other images (WebP, BMP, GIF) are converted to PNG
  const buf = new Uint8Array(await file.arrayBuffer());
  if (/^image\/(png|jpeg)$/.test(file.type)) return { bytes: buf, type: file.type };
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error(file.name + " can't be read as an image")); im.src = url; });
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext("2d").drawImage(img, 0, 0);
    const blob = await new Promise(r => c.toBlob(r, "image/png"));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), type: "image/png" };
  } finally { URL.revokeObjectURL(url); }
}
window.showImagesToPdfDialog = () => {
  showModal(`<h3>Images to PDF</h3><p class="side-note">Each image becomes a page, in the order you pick them. PNG, JPEG, WebP, BMP and GIF work.</p>
    <input type="file" id="i2pFiles" accept="image/*" multiple style="width:100%;padding:6px;" />
    <label>Page size</label><select id="i2pSize"><option value="image">Same as each image</option><option value="a4">A4, image fitted with a margin</option><option value="letter">Letter, image fitted with a margin</option></select>
    <label>Where</label><select id="i2pWhere"><option value="new">A new PDF</option>${State.pdf ? `<option value="append">At the end of ${escHtml(State.fileName)}</option>` : ""}</select>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="imagesToPdf()">Make PDF</button></div>`);
};
window.imagesToPdf = async () => {
  const files = [...(document.getElementById("i2pFiles").files || [])];
  const size = document.getElementById("i2pSize").value, where = document.getElementById("i2pWhere").value;
  if (!files.length) { toast("Choose one or more images first"); return; }
  closeModal();
  setStatus(`Adding ${files.length} image${files.length > 1 ? "s" : ""}…`);
  try {
    const addAll = async (doc) => {
      for (const f of files) {
        const { bytes, type } = await imageFileToPng(f);
        const img = type === "image/jpeg" ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
        // 96 dpi, the usual screen resolution, sets the size of an image page
        const iw = img.width * 0.75, ih = img.height * 0.75;
        if (size === "image") { doc.addPage([iw, ih]).drawImage(img, { x: 0, y: 0, width: iw, height: ih }); continue; }
        let [pw, ph] = PAGE_SIZES[size];
        if (iw > ih) [pw, ph] = [ph, pw]; // landscape images on landscape pages
        const m = 28, s = Math.min((pw - 2 * m) / iw, (ph - 2 * m) / ih, 1);
        doc.addPage([pw, ph]).drawImage(img, { x: (pw - iw * s) / 2, y: (ph - ih * s) / 2, width: iw * s, height: ih * s });
      }
    };
    if (where === "append" && State.pdf) {
      const at = State.pdf.numPages;
      snapshot();
      await withPdfLib(addAll);
      State.currentPage = at + 1;
      await renderPage(State.currentPage, { keepScroll: false }); UI.renderSidebar();
      toast(`Added ${files.length} image page${files.length > 1 ? "s" : ""}`);
    } else {
      const doc = await window.PDFLib.PDFDocument.create();
      await addAll(doc);
      const bytes = await doc.save();
      const name = (files.length === 1 ? files[0].name.replace(/\.[^.]+$/, "") : "images") + ".pdf";
      await loadPdfBytes(bytes, name, null);
      State.dirty = true; State.newDocument = true; updateTitle();
      toast(`Made a ${files.length}-page PDF. Save it to keep it.`, 4000);
    }
  } catch (err) { console.error(err); toast("Images to PDF failed: " + err.message, 5000); }
  setStatus("Ready");
};

// ---------- signatures ----------
// Draw, type or load your signature once; it is kept on this computer only
// and placed on the page as an image wherever you click.
window.showSignatureDialog = () => {
  if (!State.pdf) { toast("Open a PDF first"); return; }
  const saved = localStorage.getItem("opdf-signature");
  showModal(`<h3>Your signature</h3>
    <div class="sig-tabs"><button data-sig="draw" class="on">Draw</button><button data-sig="type">Type</button><button data-sig="image">Image</button></div>
    <div class="sig-pane" data-pane="draw"><canvas id="sigPad" width="520" height="160"></canvas><div class="sig-row"><span class="side-note">Draw with the mouse or a pen.</span><button onclick="clearSigPad()">Clear</button></div></div>
    <div class="sig-pane" data-pane="type" hidden><input type="text" id="sigName" placeholder="Type your name" style="width:100%" /><select id="sigFont"><option value="'Segoe Script', 'Brush Script MT', cursive">Script</option><option value="'Lucida Handwriting', 'Segoe Print', cursive">Handwriting</option><option value="Georgia, serif">Serif italic</option></select><canvas id="sigTyped" width="520" height="120"></canvas></div>
    <div class="sig-pane" data-pane="image" hidden><input type="file" id="sigFile" accept="image/png,image/jpeg" style="width:100%" /><p class="side-note">A scan or photo of your signature on white paper works best. The white is made see-through.</p><canvas id="sigImg" width="520" height="160"></canvas></div>
    ${saved ? `<p class="side-note">Saved signature: <img src="${saved}" style="height:34px;vertical-align:middle;background:#fff;border:1px solid #e5e7eb"> <a href="#" onclick="useSavedSignature();return false;">use it</a> · <a href="#" onclick="forgetSignature();return false;">forget it</a></p>` : ""}
    <label class="inline"><input type="checkbox" id="sigRemember" ${saved ? "checked" : ""}/> Keep it on this computer for next time</label>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="useSignature()">Place on the page</button></div>`, { wide: true });
  let mode = "draw";
  document.querySelectorAll(".sig-tabs button").forEach(b => b.onclick = () => {
    mode = b.dataset.sig;
    document.querySelectorAll(".sig-tabs button").forEach(x => x.classList.toggle("on", x === b));
    document.querySelectorAll(".sig-pane").forEach(p => { p.hidden = p.dataset.pane !== mode; });
  });
  window.__sigMode = () => mode;
  const pad = document.getElementById("sigPad"), ctx = pad.getContext("2d");
  ctx.lineWidth = 2.4; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#0b1f66";
  let drawing = false, last = null;
  const pos = (e) => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height]; };
  pad.onpointerdown = (e) => { drawing = true; last = pos(e); pad.setPointerCapture(e.pointerId); pad.dataset.used = "1"; };
  pad.onpointermove = (e) => { if (!drawing) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(...last); ctx.lineTo(...p); ctx.stroke(); last = p; };
  pad.onpointerup = () => { drawing = false; };
  const typed = () => {
    const c = document.getElementById("sigTyped"), t = c.getContext("2d");
    t.clearRect(0, 0, c.width, c.height);
    const name = document.getElementById("sigName").value.trim();
    if (!name) return;
    const font = document.getElementById("sigFont").value;
    let fs = 64; t.font = `italic ${fs}px ${font}`;
    while (t.measureText(name).width > c.width - 20 && fs > 16) { fs -= 2; t.font = `italic ${fs}px ${font}`; }
    t.fillStyle = "#0b1f66"; t.textBaseline = "middle"; t.fillText(name, 10, c.height / 2);
  };
  document.getElementById("sigName").oninput = typed; document.getElementById("sigFont").onchange = typed;
  document.getElementById("sigFile").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const url = URL.createObjectURL(f);
    const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
    const c = document.getElementById("sigImg"), t = c.getContext("2d");
    const s = Math.min(c.width / img.naturalWidth, c.height / img.naturalHeight);
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    t.drawImage(img, 0, 0, c.width, c.height);
    const d = t.getImageData(0, 0, c.width, c.height); // white paper -> transparent
    for (let i = 0; i < d.data.length; i += 4) { const lum = (d.data[i] + d.data[i + 1] + d.data[i + 2]) / 3; if (lum > 200) d.data[i + 3] = 0; else if (lum > 150) d.data[i + 3] = Math.round((200 - lum) / 50 * 255); }
    t.putImageData(d, 0, 0);
    c.dataset.used = "1";
    URL.revokeObjectURL(url);
  };
};
window.clearSigPad = () => { const pad = document.getElementById("sigPad"); pad.getContext("2d").clearRect(0, 0, pad.width, pad.height); delete pad.dataset.used; };
// Crop a canvas to what was drawn on it
function trimCanvas(c) {
  const t = c.getContext("2d"), { data, width, height } = t.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const pad = 4, out = document.createElement("canvas");
  out.width = x1 - x0 + 1 + pad * 2; out.height = y1 - y0 + 1 + pad * 2;
  out.getContext("2d").drawImage(c, x0 - pad, y0 - pad, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}
window.useSignature = () => {
  const mode = window.__sigMode?.() || "draw";
  const c = document.getElementById(mode === "draw" ? "sigPad" : mode === "type" ? "sigTyped" : "sigImg");
  const t = c && trimCanvas(c);
  if (!t) { toast(mode === "draw" ? "Draw your signature first" : mode === "type" ? "Type your name first" : "Choose an image first"); return; }
  const src = t.toDataURL("image/png");
  if (document.getElementById("sigRemember")?.checked) localStorage.setItem("opdf-signature", src); else localStorage.removeItem("opdf-signature");
  startPlacingSignature(src, t.width / t.height);
};
window.useSavedSignature = () => {
  const src = localStorage.getItem("opdf-signature"); if (!src) return;
  const im = new Image(); im.onload = () => startPlacingSignature(src, im.naturalWidth / im.naturalHeight); im.src = src;
};
window.forgetSignature = () => { localStorage.removeItem("opdf-signature"); closeModal(); toast("Saved signature removed from this computer"); };
function startPlacingSignature(src, ratio) {
  closeModal();
  State.pendingSignature = { src, ratio: ratio || 3 };
  setActiveTool("place_signature");
  setStatus("Click where the signature goes. Drag its corners afterwards to resize it.");
}

// ---------- filling form fields in a received PDF ----------
// The PDF's own fields get inputs over the page. What you type is kept in
// State.formValues (by field name) and written into the fields when saving,
// so the saved copy stays fillable.
const pageFields = new Map(); // `${docVersion}:${page}` -> [{ name, type, ... }]
async function loadPageFields(pageNum) {
  const key = State.docVersion + ":" + pageNum;
  if (pageFields.has(key)) return pageFields.get(key);
  const out = [];
  try {
    const page = await State.pdf.getPage(pageNum);
    const vp = page.getViewport({ scale: 1 });
    for (const a of await page.getAnnotations({ intent: "display" })) {
      if (a.subtype !== "Widget" || !a.rect || !a.fieldName || a.hidden) continue;
      let type = null;
      if (a.fieldType === "Tx") type = "text";
      else if (a.fieldType === "Ch") type = "choice";
      else if (a.fieldType === "Btn" && a.checkBox) type = "checkbox";
      else if (a.fieldType === "Btn" && a.radioButton) type = "radio";
      if (!type) continue;
      const p1 = applyT(vp.transform, a.rect[0], a.rect[1]), p2 = applyT(vp.transform, a.rect[2], a.rect[3]);
      out.push({
        id: a.id, name: a.fieldName, type, readOnly: !!a.readOnly, multiline: !!a.multiLine, maxLen: a.maxLen || 0,
        value: a.fieldValue, on: type === "checkbox" ? a.exportValue : a.buttonValue, options: (a.options || []).map(o => ({ v: o.exportValue, l: o.displayValue })),
        fontSize: a.defaultAppearanceData?.fontSize || 0, align: ["left", "center", "right"][a.textAlignment || 0],
        x: Math.min(p1.x, p2.x), y: Math.min(p1.y, p2.y), w: Math.abs(p2.x - p1.x), h: Math.abs(p2.y - p1.y),
      });
    }
  } catch (err) { console.warn("Form fields", err); }
  pageFields.set(key, out);
  if (out.length && !State.formHintShown) { State.formHintShown = true; setStatus("This PDF has form fields. Click a field to fill it in, then Save."); }
  return out;
}
const fieldValue = (f) => (f.name in State.formValues ? State.formValues[f.name] : f.value);
async function renderFormLayer(container, pageNum) {
  const fields = await loadPageFields(pageNum);
  container.querySelector(".form-layer")?.remove();
  if (!fields.length) return;
  const z = State.zoom;
  const layer = document.createElement("div");
  layer.className = "form-layer";
  for (const f of fields) {
    let el;
    const v = fieldValue(f);
    if (f.type === "text") {
      el = document.createElement(f.multiline ? "textarea" : "input");
      el.value = v == null ? "" : String(v);
      if (f.maxLen) el.maxLength = f.maxLen;
      el.style.fontSize = Math.max(6, Math.min(f.fontSize || 11, f.multiline ? 12 : 14, f.multiline ? 99 : f.h * 0.7) * z) + "px";
      el.style.textAlign = f.align;
      el.oninput = () => setFieldValue(f.name, el.value);
    } else if (f.type === "choice") {
      el = document.createElement("select");
      el.innerHTML = `<option value=""></option>` + f.options.map(o => `<option value="${escHtml(o.v)}">${escHtml(o.l)}</option>`).join("");
      el.value = Array.isArray(v) ? v[0] || "" : v || "";
      el.style.fontSize = Math.max(6, Math.min(f.h * 0.6, 12) * z) + "px";
      el.onchange = () => setFieldValue(f.name, el.value);
    } else {
      el = document.createElement("button");
      el.type = "button";
      el.className = "ff-check" + (f.type === "radio" ? " ff-radio" : "");
      const isOn = () => { const cur = fieldValue(f); return f.type === "checkbox" ? (cur && cur !== "Off") : cur === f.on; };
      const paint = () => { el.textContent = isOn() ? (f.type === "radio" ? "●" : "✓") : ""; el.setAttribute("aria-pressed", isOn() ? "true" : "false"); };
      paint();
      el.style.fontSize = Math.max(6, f.h * 0.8 * z) + "px";
      el.onclick = () => {
        if (f.type === "checkbox") setFieldValue(f.name, isOn() ? "Off" : (f.on || "Yes"));
        else setFieldValue(f.name, f.on);
        document.querySelectorAll(`.form-layer [data-field="${CSS.escape(f.name)}"]`).forEach(b => b._paint?.());
      };
      el._paint = paint;
    }
    el.dataset.field = f.name;
    el.title = f.name;
    if (f.readOnly) el.disabled = true;
    Object.assign(el.style, { left: f.x * z + "px", top: f.y * z + "px", width: f.w * z + "px", height: f.h * z + "px" });
    el.addEventListener("pointerdown", (e) => e.stopPropagation());
    layer.appendChild(el);
  }
  container.appendChild(layer);
}
function setFieldValue(name, value) {
  State.formValues[name] = value;
  markDirty();
}
window.fillFormDebug = () => ({ values: State.formValues });

// ---------- links inside the PDF ----------
const pageLinks = new Map(); // `${docVersion}:${page}` -> [{ x, y, w, h, url, dest }]
async function loadPageLinks(pageNum) {
  const key = State.docVersion + ":" + pageNum;
  if (pageLinks.has(key)) return pageLinks.get(key);
  const out = [];
  try {
    const page = await State.pdf.getPage(pageNum);
    const vp = page.getViewport({ scale: 1 });
    for (const a of await page.getAnnotations({ intent: "display" })) {
      if (a.subtype !== "Link" || !a.rect) continue;
      const url = a.url || a.unsafeUrl || null;
      const dest = a.dest || null;
      if (!url && !dest) continue;
      const p1 = applyT(vp.transform, a.rect[0], a.rect[1]), p2 = applyT(vp.transform, a.rect[2], a.rect[3]);
      out.push({ x: Math.min(p1.x, p2.x), y: Math.min(p1.y, p2.y), w: Math.abs(p2.x - p1.x), h: Math.abs(p2.y - p1.y), url, dest });
    }
  } catch (err) { console.warn("Links", err); }
  pageLinks.set(key, out);
  return out;
}
function linkAt(pageNum, x, y) {
  const links = pageLinks.get(State.docVersion + ":" + pageNum) || [];
  return links.find(l => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h) || null;
}
async function followLink(link) {
  if (link.dest) {
    try {
      const dest = typeof link.dest === "string" ? await State.pdf.getDestination(link.dest) : link.dest;
      const ref = Array.isArray(dest) ? dest[0] : null;
      const idx = ref && typeof ref === "object" ? await State.pdf.getPageIndex(ref) : Number.isInteger(ref) ? ref : null;
      if (idx != null) { await goToPage(idx + 1); return; }
    } catch (err) { console.warn("Link", err); }
    toast("That link's target isn't in this document");
    return;
  }
  if (link.url) {
    let u;
    try { u = new URL(link.url); } catch { toast("This link isn't a web address"); return; }
    if (!/^(https?|mailto):$/.test(u.protocol)) { toast("Only web and mail links can be opened"); return; }
    if (confirm(`Open this link in your browser?\n\n${u.href}`)) window.open(u.href, "_blank");
  }
}

// ---------- the PDF's own table of contents ----------
async function loadOutline() {
  State.outline = [];
  try { State.outline = (await State.pdf.getOutline()) || []; } catch (err) { console.warn("Outline", err); }
}
window.openOutlineItem = async (path) => {
  let items = State.outline, item = null;
  for (const i of String(path).split(".").map(Number)) { item = items?.[i]; items = item?.items; }
  if (!item) return;
  if (item.url) return followLink({ url: item.url });
  if (item.dest) return followLink({ dest: item.dest });
};

// ---------- status bar view controls ----------
const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const zoomToSlider = (z) => Math.round(Math.log(z / 0.25) / Math.log(6 / 0.25) * 1000);
const sliderToZoom = (v) => 0.25 * Math.pow(6 / 0.25, v / 1000);
const VIEW_ICONS = {
  single: '<svg viewBox="0 0 16 16" width="16" height="16"><rect x="4" y="2" width="8" height="12" rx="1" fill="none" stroke="currentColor"/><path d="M6 5h4M6 7h4M6 9h4" stroke="currentColor"/></svg>',
  continuous: '<svg viewBox="0 0 16 16" width="16" height="16"><rect x="4" y="1" width="8" height="6" rx="1" fill="none" stroke="currentColor"/><rect x="4" y="9" width="8" height="6" rx="1" fill="none" stroke="currentColor"/></svg>',
  two: '<svg viewBox="0 0 16 16" width="16" height="16"><rect x="1.5" y="3" width="6" height="10" rx="1" fill="none" stroke="currentColor"/><rect x="8.5" y="3" width="6" height="10" rx="1" fill="none" stroke="currentColor"/></svg>',
  "two-continuous": '<svg viewBox="0 0 16 16" width="16" height="16"><rect x="1.5" y="1" width="6" height="6" rx="1" fill="none" stroke="currentColor"/><rect x="8.5" y="1" width="6" height="6" rx="1" fill="none" stroke="currentColor"/><rect x="1.5" y="9" width="6" height="6" rx="1" fill="none" stroke="currentColor"/><rect x="8.5" y="9" width="6" height="6" rx="1" fill="none" stroke="currentColor"/></svg>',
};
function renderViewControls() {
  const box = document.getElementById("viewControls");
  if (!box) return;
  const z = State.zoom;
  box.innerHTML = Object.keys(VIEW_MODES).map(m => `<button class="vc-btn${State.viewMode === m ? " on" : ""}" title="${VIEW_MODES[m]}" aria-label="${VIEW_MODES[m]}" onclick="setViewMode('${m}')">${VIEW_ICONS[m]}</button>`).join("")
    + `<span class="vc-sep"></span><button class="vc-btn" title="Zoom out (Ctrl −)" onclick="zoomOut()">−</button>`
    + `<input type="range" id="zoomSlider" min="0" max="1000" value="${zoomToSlider(z)}" title="Zoom" />`
    + `<button class="vc-btn" title="Zoom in (Ctrl +)" onclick="zoomIn()">+</button>`
    + `<select id="zoomSelect" title="Zoom">${ZOOM_PRESETS.includes(z) ? "" : `<option value="${z}" selected>${Math.round(z * 100)}%</option>`}${ZOOM_PRESETS.map(p => `<option value="${p}" ${p === z ? "selected" : ""}>${Math.round(p * 100)}%</option>`).join("")}<option value="width">Fit width</option><option value="page">Fit page</option></select>`
    + `<button class="vc-btn" title="Full screen (F11)" aria-label="Full screen" onclick="toggleFullScreen()"><svg viewBox="0 0 16 16" width="16" height="16"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button>`;
  const slider = document.getElementById("zoomSlider");
  slider.oninput = () => { document.getElementById("zoomSelect").options[0].text = Math.round(sliderToZoom(+slider.value) * 100) + "%"; };
  slider.onchange = () => setZoom(sliderToZoom(+slider.value));
  document.getElementById("zoomSelect").onchange = (e) => {
    const v = e.target.value;
    if (v === "width") window.fitWidth(); else if (v === "page") window.fitPage(); else setZoom(+v);
  };
}
window.renderViewControls = renderViewControls;

// Text selection. The browser's own drag selection jumps to the end of the page
// when the mouse starts or passes over empty space between lines, so the drag is
// done here: each end of the selection snaps to the nearest character.
function caretNear(tl, x, y) {
  const hit = document.caretRangeFromPoint?.(x, y);
  if (hit && hit.startContainer.nodeType === Node.TEXT_NODE && tl.contains(hit.startContainer)) {
    const r = hit.startContainer.parentElement.getBoundingClientRect();
    if (y >= r.top - 1 && y <= r.bottom + 1 && x >= r.left - 1 && x <= r.right + 1) return { node: hit.startContainer, offset: hit.startOffset };
  }
  let best = null, bestScore = Infinity;
  for (const span of tl.querySelectorAll("span")) {
    const t = span.firstChild;
    if (!t || t.nodeType !== Node.TEXT_NODE || !t.length) continue;
    const r = span.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    const score = dy * 4 + dx; // prefer the same line
    if (score < bestScore) { bestScore = score; best = { t, r }; }
  }
  if (!best) return null;
  const { t, r } = best;
  if (x <= r.left) return { node: t, offset: 0 };
  if (x >= r.right) return { node: t, offset: t.length };
  const inLine = document.caretRangeFromPoint?.(x, (r.top + r.bottom) / 2);
  if (inLine && inLine.startContainer === t) return { node: t, offset: inLine.startOffset };
  return { node: t, offset: Math.round(t.length * (x - r.left) / r.width) };
}
function enableTextDrag(tl) {
  tl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.detail >= 2) return; // a double or triple click selects a word or line as usual
    const start = caretNear(tl, e.clientX, e.clientY);
    if (!start) return;
    e.preventDefault();
    const sel = document.getSelection();
    if (e.shiftKey && sel.rangeCount && tl.contains(sel.anchorNode)) sel.extend(start.node, start.offset);
    else sel.setBaseAndExtent(start.node, start.offset, start.node, start.offset);
    tl.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const f = caretNear(tl, ev.clientX, ev.clientY);
      if (f) sel.extend(f.node, f.offset);
    };
    const up = () => { tl.removeEventListener("pointermove", move); tl.removeEventListener("pointerup", up); tl.removeEventListener("pointercancel", up); };
    tl.addEventListener("pointermove", move);
    tl.addEventListener("pointerup", up);
    tl.addEventListener("pointercancel", up);
  });
}

// Full screen: hides the ribbon and panels for reading
window.toggleFullScreen = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch (err) { console.warn(err); document.body.classList.toggle("reading"); }
};
document.addEventListener("fullscreenchange", () => {
  document.body.classList.toggle("reading", !!document.fullscreenElement);
  if (State.pdf) setTimeout(() => rebuildView(), 60);
});

function updatePageUI() {
  const pi = document.getElementById("pageInput"); if (pi) pi.value = State.currentPage;
  const pc = document.getElementById("pageCount"); if (pc) pc.textContent = "/ " + (State.pdf ? State.pdf.numPages : 0);
  const zl = document.getElementById("zoomLabel"); if (zl) zl.textContent = Math.round(State.zoom * 100) + "%";
  const zs = document.getElementById("zoomSlider");
  if (!zs || zs.dataset.zoom !== String(State.zoom)) { renderViewControls(); const s2 = document.getElementById("zoomSlider"); if (s2) s2.dataset.zoom = String(State.zoom); }
  document.querySelectorAll(".thumb").forEach(t => t.classList.toggle("active", Number(t.dataset.page) === State.currentPage));
  const sc = document.getElementById("scaleLabel"); if (sc) sc.textContent = scaleText(State.currentPage);
  const active = document.querySelector(".thumb.active"); if (active && State.sidebarTab === "thumbs") active.scrollIntoView({ block: "nearest" });
}

function scaleText(n) {
  const r = State.pageScales[n];
  return r ? G.scaleLabel(r) : "Not set (1:1)";
}

function annotationsForPage(pageNum) {
  return Object.values(State.annotations).filter(a => a.pageNumber === pageNum);
}

// =====================================================================
// Annotation layer (SVG)
// =====================================================================
const SVG_NS = "http://www.w3.org/2000/svg";
function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, v);
  return el;
}

function drawPrim(g, p) {
  if (p.t === "path") {
    const el = svgEl("path", {
      d: p.d,
      stroke: p.stroke || "none", "stroke-width": p.stroke ? p.sw : undefined, "stroke-opacity": p.stroke ? (p.so ?? 1) : undefined,
      fill: p.fill || "none", "fill-opacity": p.fill ? (p.fo ?? 1) : undefined,
      "stroke-dasharray": p.dash ? p.dash.join(" ") : undefined,
      "stroke-linecap": p.cap || "butt", "stroke-linejoin": p.join || "round",
    });
    if (p.blend) el.style.mixBlendMode = p.blend;
    el.style.pointerEvents = "none";
    g.appendChild(el);
  } else if (p.t === "hit") {
    const el = svgEl("path", { d: p.d, stroke: "transparent", "stroke-width": p.sw, fill: p.fill ? "transparent" : "none", class: "hit" });
    el.style.pointerEvents = p.fill ? "all" : "stroke";
    g.appendChild(el);
  } else if (p.t === "image") {
    const el = svgEl("image", { x: p.x, y: p.y, width: p.w, height: p.h, preserveAspectRatio: "none", opacity: p.opacity ?? 1 });
    el.setAttribute("href", p.src);
    el.style.pointerEvents = "none";
    g.appendChild(el);
  } else if (p.t === "text") {
    const L = textLayout(p);
    const tg = svgEl("g", { transform: `translate(${p.x} ${p.y}) rotate(${p.angle || 0})` });
    tg.style.pointerEvents = "none";
    if (p.bg) tg.appendChild(svgEl("rect", { x: L.ox - L.pad, y: L.oy, width: L.W + L.pad * 2, height: L.H, rx: 1.5, fill: p.bg, "fill-opacity": p.bgOpacity ?? 1 }));
    const t = svgEl("text", { fill: p.color, "fill-opacity": p.opacity ?? 1, "font-size": p.size, "font-family": "Helvetica, Arial, sans-serif", "font-weight": p.bold ? 700 : 400, "font-style": p.italic ? "italic" : "normal" });
    t.style.whiteSpace = "pre";
    L.lines.forEach((ln) => { const s = svgEl("tspan", { x: ln.x, y: ln.y }); s.textContent = ln.text; t.appendChild(s); });
    tg.appendChild(t);
    g.appendChild(tg);
  }
}

// Line positions for a text primitive, relative to its anchor (x, y)
function textLayout(p) {
  const widths = p.lines.map(l => textWidth(l, p.size, p.bold, p.italic));
  const W = Math.max(0, ...widths), H = p.lines.length * p.size * LINE_H;
  const ox = p.align === "center" ? -W / 2 : 0, oy = p.align === "center" ? -H / 2 : 0;
  const lines = p.lines.map((text, i) => ({
    text, w: widths[i],
    x: ox + (p.align === "center" ? (W - widths[i]) / 2 : 0),
    y: oy + p.size * BASELINE + i * p.size * LINE_H,
  }));
  return { W, H, ox, oy, pad: p.bg ? p.size * 0.3 : 0, lines };
}

function renderAnnotationsForPage(pageNum = State.currentPage) {
  const layer = document.querySelector(`.annotation-layer[data-page-num="${pageNum}"]`);
  if (!layer) return;
  const z = State.zoom;
  const keepEditor = layer.querySelector(".text-editor");
  layer.replaceChildren();
  const svg = svgEl("svg", { width: "100%", height: "100%", class: "ann-svg" });
  svg.style.cssText = "position:absolute;inset:0;overflow:visible;pointer-events:none";
  const order = (k) => TEXT_MARKUP.has(k) ? 0 : k === "image" ? 1 : k === "sticky" ? 3 : 2;
  const anns = annotationsForPage(pageNum).sort((a, b) => order(a.kind) - order(b.kind));
  for (const a of anns) {
    if (a.hidden) continue;
    const g = svgEl("g", { "data-ann-id": a.id, class: "ann" + (State.selectedAnnotationId === a.id ? " selected" : "") });
    const tip = [KIND_LABELS[a.kind] || a.kind, a.author ? "by " + a.author : "", a.body || ""].filter(Boolean).join(" · ");
    const title = svgEl("title"); title.textContent = tip; g.appendChild(title);
    for (const p of prims(a, z, { screen: true })) {
      if (p.t === "text" && p.editId && State.editingId === a.id) continue;
      drawPrim(g, p);
    }
    svg.appendChild(g);
  }
  // selection frame and handles
  const sel = State.selectedAnnotationId && State.annotations[State.selectedAnnotationId];
  if (sel && sel.pageNumber === pageNum) {
    const bb = bbox(sel);
    const sg = svgEl("g", { class: "sel" });
    sg.appendChild(svgEl("rect", { x: bb.x * z - 4, y: bb.y * z - 4, width: bb.w * z + 8, height: bb.h * z + 8, fill: "none", stroke: "#ea580c", "stroke-width": 1, "stroke-dasharray": "4 3" }));
    for (const hd of handlesOf(sel)) {
      const r = svgEl("rect", { x: hd.x * z - 4.5, y: hd.y * z - 4.5, width: 9, height: 9, fill: "#ffffff", stroke: "#ea580c", "stroke-width": 1.5, "data-handle": hd.id, class: "handle" });
      r.style.pointerEvents = "all"; r.style.cursor = handleCursor(hd.id);
      sg.appendChild(r);
    }
    svg.appendChild(sg);
  }
  layer.appendChild(svg);
  if (State.editingId && State.annotations[State.editingId]?.pageNumber === pageNum) {
    if (keepEditor && keepEditor.dataset.annId === State.editingId) { positionEditor(keepEditor, State.annotations[State.editingId]); layer.appendChild(keepEditor); }
    else openTextEditor(State.editingId, layer);
  }
}
window.renderAnnotationsForPage = renderAnnotationsForPage;
function refreshAnnotations() { document.querySelectorAll(".annotation-layer").forEach(l => renderAnnotationsForPage(+l.dataset.pageNum)); }
window.refreshAnnotations = refreshAnnotations;

function handleCursor(id) {
  const h = id.replace(/^b/, "");
  if (h === "n" || h === "s") return "ns-resize";
  if (h === "e" || h === "w") return "ew-resize";
  if (h === "nw" || h === "se") return "nwse-resize";
  if (h === "ne" || h === "sw") return "nesw-resize";
  return "move";
}

// ---------- in-place text editing (text boxes and callouts) ----------
function editRect(a) {
  return a.kind === "callout" ? { ...G.calloutTextRect(a.shape, a.bx, a.by, a.bw, a.bh), pad: a.style === "bar" ? 3 : 4 } : { x: a.x, y: a.y, w: a.width, h: a.height, pad: 2 };
}
function positionEditor(ta, a) {
  const z = State.zoom, r = editRect(a);
  ta.style.left = r.x * z + "px"; ta.style.top = r.y * z + "px";
  ta.style.width = r.w * z + "px"; ta.style.height = r.h * z + "px";
  ta.style.padding = r.pad * z + "px";
  ta.style.fontSize = (a.fontSize || 12) * z + "px";
  ta.style.lineHeight = String(LINE_H);
  ta.style.color = a.textColor || a.color;
  ta.style.textAlign = a.kind === "callout" && a.shape && a.shape !== "rect" ? "center" : "left";
  ta.style.fontWeight = a.bold ? 700 : 400; ta.style.fontStyle = a.italic ? "italic" : "normal";
}
function openTextEditor(id, layer) {
  const a = State.annotations[id]; if (!a) return;
  const ta = document.createElement("textarea");
  ta.className = "text-editor"; ta.dataset.annId = id;
  ta.spellcheck = true;
  ta.placeholder = a.kind === "callout" ? (a.style === "bar" ? "Bars, e.g. 2-T16" : "Type callout text") : "Type text";
  ta.value = a.text || "";
  positionEditor(ta, a);
  let snapped = false;
  ta.addEventListener("input", () => {
    if (!snapped) { snapshot(); snapped = true; }
    a.text = ta.value;
    fitTextHeight(a);
    positionEditor(ta, a);
    markDirty();
  });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); ta.blur(); }
    e.stopPropagation();
  });
  ta.addEventListener("pointerdown", (e) => e.stopPropagation());
  ta.addEventListener("blur", () => setTimeout(() => { if (State.editingId === id) stopEditing(); }, 0));
  layer.appendChild(ta);
  setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
}
function fitTextHeight(a) {
  // a rebar callout's line is as long as its text
  if (a.kind === "callout" && a.style === "bar") {
    const longest = Math.max(20, ...String(a.text || "").split("\n").map(l => textWidth(l, a.fontSize || 11, a.bold)));
    const right = a.bx + a.bw / 2 >= a.x, w = longest + 3 * 2 + 2;
    if (!right) a.bx = a.bx + a.bw - w;
    a.bw = w;
  }
  // an edited line of the PDF grows sideways, like the line it replaces, instead of wrapping
  if (a.editOf) {
    const longest = Math.max(0, ...String(a.text || "").split("\n").map(l => textWidth(l, a.fontSize || 12, a.bold, a.italic)));
    a.width = Math.max(a.width, longest + 2 * 2 + 3);
  }
  const r = editRect(a), size = a.fontSize || 12;
  const n = Math.max(1, wrapLines(a.text || "", size, Math.max(10, r.w - r.pad * 2), a.bold, a.italic).length);
  const need = n * size * LINE_H + r.pad * 2 + 1;
  if (a.kind === "callout") a.bh = Math.max(a.bh, need / G.calloutTextShare(a.shape)); else a.height = Math.max(a.height, need);
}
function startEditing(id) {
  const a = State.annotations[id];
  if (!a || (a.kind !== "text" && a.kind !== "callout")) return;
  State.editingId = id; State.selectedAnnotationId = id;
  refreshAnnotations();
}
window.startEditing = startEditing;
function stopEditing() {
  const id = State.editingId; if (!id) return;
  State.editingId = null;
  const a = State.annotations[id];
  if (a && a.kind === "callout" && a.style === "bar" && (a.text || "").trim()) State.lastBarText = a.text.trim(); // the next bar callout starts with it
  if (a && a.kind === "text" && !a.editOf && !(a.text || "").trim()) { delete State.annotations[id]; if (State.selectedAnnotationId === id) State.selectedAnnotationId = null; }
  refreshAnnotations();
  UI.renderSidebarIfList();
}

// =====================================================================
// Creating, selecting and deleting annotations
// =====================================================================
function markDirty() {
  if (!State.dirty) { State.dirty = true; updateTitle(); }
}
function updateTitle() {
  const name = State.fileName || "No document";
  const el = document.getElementById("fileName");
  if (el) el.textContent = (State.dirty ? "• " : "") + name;
  document.title = (State.dirty ? "• " : "") + (State.fileName ? State.fileName + " — " : "") + "Open PDF Writer Pro";
}
window.markDirty = markDirty;

function toolFill() {
  return State.toolFill ? parseColor(State.toolFillColor || State.toolColor).hex + alphaHex(State.toolFillOpacity) : null;
}
function alphaHex(v) { return Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, "0"); }
// Yellow unless another colour was picked, since red is the starting colour of every tool
function highlightColor() { return State.toolColor === "#ef4444" ? "#facc15" : State.toolColor; }
function newAnn(kind, pageNumber, extra = {}) {
  return {
    id: makeId(), kind, pageNumber,
    color: State.toolColor, opacity: State.toolOpacity,
    strokeWidth: State.toolStrokeWidth, dash: State.toolDash,
    author: State.author, createdAt: nowIso(), ...(kind === "text" && State.toolTextColor ? { color: State.toolTextColor } : {}), ...extra,
  };
}

function addAnnotation(a, { select = true, edit = false } = {}) {
  snapshot();
  State.annotations[a.id] = a;
  markDirty();
  if (select) State.selectedAnnotationId = a.id;
  if (edit) { startEditing(a.id); }
  else refreshAnnotations();
  if (select) UI.showProperties(a.id);
  UI.renderSidebarIfList();
  return a;
}
window.addAnnotation = addAnnotation;

function selectAnnotation(id, { panel = true } = {}) {
  if (State.activeTool === "eraser" && id) { deleteAnnotation(id); return; }
  if (State.editingId && State.editingId !== id) stopEditing();
  State.selectedAnnotationId = id || null;
  refreshAnnotations();
  if (id && panel) UI.showProperties(id);
  else if (!id) UI.closePropertiesIfAnnotation();
  UI.markListSelection();
}
window.selectAnnotation = selectAnnotation;

function deleteAnnotation(id) {
  if (!State.annotations[id]) return;
  snapshot();
  delete State.annotations[id];
  for (const [cid, c] of Object.entries(State.comments)) if (c.annotationId === id) delete State.comments[cid];
  if (State.selectedAnnotationId === id) { State.selectedAnnotationId = null; UI.closePropertiesIfAnnotation(); }
  if (State.editingId === id) State.editingId = null;
  markDirty();
  refreshAnnotations();
  UI.renderSidebarIfList();
}
window.deleteAnnotation = deleteAnnotation;

// Add a copy of markup `a`, moved by (dx, dy)
function addCopy(a, dx, dy, pageNumber = a.pageNumber) {
  const b = JSON.parse(JSON.stringify(a));
  b.id = makeId(); b.createdAt = nowIso(); b.author = State.author;
  if (b.kind === "cloud_review") { b.issueNumber = State.nextIssueNumber++; b.reviewStatus = "open"; }
  b.pageNumber = pageNumber;
  translateAnn(b, dx, dy);
  addAnnotation(b);
}
function duplicateAnnotation(id) {
  const a = State.annotations[id]; if (a) addCopy(a, 12, 12);
}
window.duplicateAnnotation = duplicateAnnotation;

// Cut, copy and paste markups. Pasting on the same page steps down and right each time.
let clip = null; // { ann, pastes: { page: count } }
function copyMarkup() {
  const a = State.annotations[State.selectedAnnotationId];
  if (!a) { toast("Select a markup first"); return false; }
  clip = { ann: JSON.parse(JSON.stringify(a)), pastes: { [a.pageNumber]: 1 } };
  setStatus(`${KIND_LABELS[a.kind] || a.kind} copied. Ctrl+V pastes it on the current page.`);
  return true;
}
function cutMarkup() {
  if (!copyMarkup()) return false;
  clip.pastes = {}; // the original is gone, so the first paste goes back to the same place
  UI.deleteAnnotation(clip.ann.id);
  return true;
}
function pasteMarkup() {
  if (!State.pdf) return;
  if (!clip) { toast("Copy a markup first"); return; }
  const p = State.currentPage, n = clip.pastes[p] || 0;
  clip.pastes[p] = n + 1;
  addCopy(clip.ann, 12 * n, 12 * n, p);
}
Object.assign(window, { copyMarkup, cutMarkup, pasteMarkup });

function setActiveTool(tool) {
  if (State.draft) cancelDraft();
  State.moveTip = null;
  cancelCalloutPlacing();
  if (State.editingId) stopEditing();
  State.activeTool = tool;
  UI.renderRibbon();
  renderFloatBar();
  const v = document.getElementById("viewer");
  if (v) v.style.cursor = tool === "hand" ? "grab" : "";
  document.querySelectorAll(".annotation-layer").forEach(l => l.style.cursor = cursorFor(tool));
  document.body.classList.toggle("tool-textselect", tool === "textselect");
  document.body.classList.toggle("tool-select", tool === "select");
  if (tool !== "textselect") window.getSelection()?.removeAllRanges();
  setStatus(TOOL_HINTS[tool] || (State.pdf ? "Ready" : "Open a PDF to start"));
}
window.setActiveTool = setActiveTool;

function cursorFor(tool) {
  if (tool === "hand") return "grab";
  if (tool === "select") return "default";
  if (tool === "eraser") return "not-allowed";
  if (tool === "text" || tool === "textselect" || tool === "edittext") return "text";
  return "crosshair";
}

const TOOL_HINTS = {
  select: "Click a markup to select it. Drag to move, use the square handles to resize, double-click text to edit.",
  hand: "Drag to scroll the page.",
  textselect: "Drag over text to select it, then press Ctrl+C to copy. Links can't be clicked with this tool.",
  eraser: "Click a markup to delete it.",
  copytext: "Drag over text to copy it. Works on scans after OCR.",
  highlight: "Drag over text to highlight it.", underline: "Drag over text to underline it.", strike: "Drag over text to strike it through.",
  text: "Click to place a text box, or drag to size it.",
  barcallout: "Press on the bar and drag to where the text goes, then type the bars. Click on its own puts the text above right. The tool stays on for the next bars.",
  sym_bardot: "Click each bar cut in the section. The Symbol size slider sets the dot size.",
  sym_bardonut: "Click each bar to mark it with a donut. The Symbol size slider sets the size.",
  edittext: "Click a line of text on the page to change it. The old words are covered in white and your new text goes on top.", callout: "Press at the point to mark and drag to where the text box goes.",
  callout_ellipse: "Press at the point to mark and drag to where the circle goes.", callout_triangle: "Press at the point to mark and drag to where the triangle goes.",
  ...Object.fromEntries(calloutToolsBy("box").map(t => [t, "Drag a cloud around the spot, then click where the text goes."])),
  ...Object.fromEntries(calloutToolsBy("poly").map(t => [t, "Click around the spot, right-click or press Enter to close the cloud, then click where the text goes."])),
  hlpen: "Drag to highlight freehand. Hold Shift for a straight stroke.", hlbox: "Drag a highlighted box.",
  sticky: "Click to place a sticky note.",
  freehand: "Drag to draw. Hold Shift for a straight stroke.", rect: "Drag to draw a rectangle.", ellipse: "Drag to draw an ellipse.", cloud: "Drag to draw a cloud.",
  cloud_review: "Drag a cloud around the issue, then type the comment.",
  line: "Drag to draw a line. Hold Shift for a straight level or upright line, or turn on Ortho (F8).", arrow: "Drag to draw an arrow. Hold Shift for a straight level or upright line, or turn on Ortho (F8).",
  polyline: "Click to add points. Shift or Ortho (F8) keeps segments straight. Right-click, double-click or press Enter to finish, Backspace removes the last point.",
  polygon: "Click to add corners. Right-click, double-click or press Enter to finish.",
  cloudpoly: "Click to add corners of the cloud. Right-click, double-click or press Enter to finish.",
  cloudpoly_review: "Click around the issue. Right-click to finish, then type the comment.",
  dimension: "Click two points to measure a length. Points snap to the drawing and to markups; Shift or Ortho (F8) keeps it level or upright.",
  perimeter: "Click points along the path. Right-click, double-click or press Enter to finish.",
  area: "Click the corners of the area. Right-click, double-click or press Enter to finish.",
  angle: "Click three points: start, corner, end.",
  mcircle: "Click the centre, then a point on the circle.",
  calibrate: "Click both ends of a line whose real length you know.",
  udl: "Click the start and end of the distributed load.",
  place_signature: "Click where the signature goes.",
  bar_straight: "Click both ends of the bar.", bar_l: "Click the start of the bar, then the end where it bends. Flip the bend in the panel.",
  bar_135: "Click the start of the bar, then the end with the 135° hook.", bar_u: "Click both ends of the U bar.",
  bar_lap: "Click both ends of the lap.", stirrup: "Drag to draw the stirrup or tie around the bars.",
  section: "Click both ends of the section cut. Flip the view arrows in the panel.",
  dimq: "Click both ends where a dimension is missing.",
  movetext: "Drag a box around the text to move, then click where it should go.",
  textsize: "Drag a box around the text whose size is wrong, then type the size it should be.",
  notetext: "Click or drag to place an instruction note, then type it.",
  opening: "Drag the slab or wall opening.", deletebox: "Drag over what should be removed.",
  sym_revision: "Click to place the next revision triangle.", sym_count: "Click each item to count it. The total shows below.",
  sym_tick: "Click to mark an item as checked.", sym_cross: "Click to mark an item as wrong.",
  sym_caret: "Click where text is missing, then type the text in the panel. Use Strikethrough (S) on text to remove.",
};

// =====================================================================
// Pointer interaction
// =====================================================================
const TWO_CLICK_TOOLS = new Set(["line", "arrow", "dimension", "mcircle", "udl", "calibrate", ...Object.keys(BAR_TOOLS), "section", "dimq"]);
const MULTI_CLICK_TOOLS = new Set([...calloutToolsBy("poly"), "polyline", "polygon", "cloudpoly", "cloudpoly_review", "perimeter", "area", "angle"]);
const SNAP_TOOLS = new Set(["dimension", "perimeter", "area", "angle", "mcircle", "calibrate", "line", "arrow", "polyline", "polygon", "udl", ...Object.keys(BAR_TOOLS), "section", "dimq"]);
const DRAG_BOX_TOOLS = new Set(["hlbox", "rect", "ellipse", "cloud", "cloud_review", "textsize", "opening", "deletebox", "stirrup", "form_text", "form_check", "form_radio", "form_signature"]);

const STAMPS = {
  approved: { text: "Approved", color: "#16a34a", sub: true },
  reviewed: { text: "Reviewed", color: "#ca8a04", sub: true },
  received: { text: "Received", color: "#1d4ed8", sub: true },
  completed: { text: "Completed", color: "#0891b2", sub: true },
  draft: { text: "Draft", color: "#6b7280" },
  final: { text: "Final", color: "#9333ea" },
  confidential: { text: "Confidential", color: "#b91c1c" },
  void: { text: "Void", color: "#dc2626" },
  net: { text: "No exceptions taken", color: "#16a34a", sub: true },
  mcn: { text: "Make corrections noted", color: "#ca8a04", sub: true },
  rr: { text: "Revise and resubmit", color: "#ea580c", sub: true },
  rejected: { text: "Rejected", color: "#dc2626", sub: true },
  forcon: { text: "For construction", color: "#1d4ed8", sub: true },
  prelim: { text: "Preliminary", color: "#6b7280", sub: true },
  aan: { text: "Approved as noted", color: "#65a30d", sub: true },
  na: { text: "Not approved", color: "#dc2626", sub: true },
  fyi: { text: "For information", color: "#0284c7", sub: true },
};
window.STAMPS = STAMPS;

const SYMBOL_DEFAULTS = { pin: "", roller: "", fixed: "", pointload: "P = 10 kN", moment: "M = 5 kNm", north: "N",
  grid: "A", detail: "1/S-201", level: "FFL +3.000", caret: "insert text", weld: "6", bolts: "4-M20" };
const symbolsOf = (sym, pageNum) => Object.values(State.annotations).filter(a => a.kind === "symbol" && a.sym === sym && (!pageNum || a.pageNumber === pageNum));
const countOnPage = (pageNum) => symbolsOf("count", pageNum).length;
const nextRevisionNumber = () => 1 + Math.max(0, ...symbolsOf("revision").map(a => parseInt(a.label, 10) || 0));
function nextSectionLetter() {
  const used = new Set(Object.values(State.annotations).filter(a => a.kind === "section").map(a => a.label));
  for (let i = 0; i < 26; i++) { const c = String.fromCharCode(65 + i); if (!used.has(c)) return c; }
  return "A";
}

// Map a pointer event to display points on the page
function eventPoint(e, container) {
  const wrap = container.parentElement.getBoundingClientRect();
  const u = e.clientX - wrap.left, v = e.clientY - wrap.top;
  const w = parseFloat(container.style.width), h = parseFloat(container.style.height);
  let x, y;
  switch (State.viewRotation) {
    case 90: x = v; y = h - u; break;
    case 180: x = w - u; y = h - v; break;
    case 270: x = w - v; y = u; break;
    default: x = u; y = v;
  }
  return { x: x / State.zoom, y: y / State.zoom };
}

// Ortho (F8) keeps lines level or upright and Polar (F10) keeps them on 15° steps.
// As in AutoCAD, holding Shift switches Ortho on for the moment, or off while Ortho is on.
function lockStep(e) {
  const mode = e?.shiftKey ? (State.lockMode === "ortho" ? "" : "ortho") : State.lockMode;
  return mode === "ortho" ? 90 : mode === "polar" ? 15 : 0;
}

// Where a click really lands: on a nearby snap point, and in line with `prev` when the direction is
// locked. A locked line stays straight and takes only its length from the snap point.
// excludeId is set when a handle of that markup is dragged.
function snapPoint(p, pageNum, prev, e, excludeId) {
  let best = null;
  if ((excludeId || SNAP_TOOLS.has(State.activeTool)) && !e?.altKey) {
    const tol = 8 / State.zoom;
    let bd = tol;
    const near = [...(State.snapMarkups ? snapPoints(pageNum, excludeId) : []), ...(State.snapDrawing ? drawingPointsNear(pageNum, p, tol) : [])];
    for (const q of near) {
      const d = G.dist(p, q);
      if (d < bd) { bd = d; best = q; }
    }
  }
  const target = best || p, step = prev ? lockStep(e) : 0;
  const r = step ? G.snapAngle(prev, target, step) : target;
  return { x: r.x, y: r.y, snapped: !!best && G.dist(r, best) < 0.05 };
}

const saveDraftModes = () => {
  localStorage.setItem("opdf-lock", State.lockMode);
  localStorage.setItem("opdf-snap-markups", State.snapMarkups ? "1" : "0");
  localStorage.setItem("opdf-snap-drawing", State.snapDrawing ? "1" : "0");
};
// mode: "ortho", "polar", "snapMarkups", "snapDrawing", or "snap" for both kinds of snapping
window.toggleDraftMode = (mode) => {
  const names = { ortho: "Ortho", polar: "Polar 15°", snapMarkups: "Snap to markups", snapDrawing: "Snap to drawing", snap: "Snap" };
  let on;
  if (mode === "ortho" || mode === "polar") { State.lockMode = State.lockMode === mode ? "" : mode; on = !!State.lockMode; }
  else if (mode === "snap") { on = !(State.snapMarkups || State.snapDrawing); State.snapMarkups = State.snapDrawing = on; }
  else on = State[mode] = !State[mode];
  saveDraftModes(); renderDraftModes(); UI.renderRibbon(); refreshDraft();
  setStatus(names[mode] + (on ? " on" : " off") + (mode === "ortho" && on ? ": lines stay level or upright. Hold Shift to draw freely." : ""));
};
function renderDraftModes() {
  const box = document.getElementById("draftModes"); if (!box) return;
  const b = (mode, on, text, title) => `<button class="dm-btn${on ? " on" : ""}" aria-pressed="${on}" title="${title}" onclick="toggleDraftMode('${mode}')">${text}</button>`;
  box.innerHTML = b("ortho", State.lockMode === "ortho", "ORTHO", "Ortho: only level or upright lines (F8, or hold Shift)")
    + b("polar", State.lockMode === "polar", "POLAR", "Polar: lines on 15° steps (F10)")
    + b("snap", State.snapMarkups || State.snapDrawing, "SNAP", "Snap to ends and corners (hold Alt to turn off for one point)");
}

// Redraw the line being drawn at the last pointer position, when Shift or a mode changes without the pointer moving
function refreshDraft(e = {}) {
  const d = State.draft;
  if (!d?.last) return;
  const layer = document.querySelector(`.annotation-layer[data-page-num="${d.pageNum}"]`);
  if (!layer) return;
  const p = snapPoint(d.last, d.pageNum, d.points[d.points.length - 1], e);
  drawPreview(layer, draftAnn(d.tool, d.pageNum, [...d.points, p]), p);
}

function previewSvg(layer) {
  let svg = layer.querySelector(".preview-svg");
  if (!svg) {
    svg = svgEl("svg", { width: "100%", height: "100%", class: "preview-svg" });
    svg.style.cssText = "position:absolute;inset:0;overflow:visible;pointer-events:none;z-index:20";
    layer.appendChild(svg);
  }
  return svg;
}
function drawPreview(layer, tmp, cursor) {
  const svg = previewSvg(layer);
  svg.replaceChildren();
  const z = State.zoom;
  if (tmp) for (const p of prims(tmp, z, { screen: true })) if (p.t !== "hit") drawPrim(svg, p);
  if (cursor && cursor.snapped) svg.appendChild(svgEl("circle", { cx: cursor.x * z, cy: cursor.y * z, r: 5, fill: "none", stroke: "#0ea5e9", "stroke-width": 1.5 }));
  if (tmp && (MEASURE_KINDS.has(tmp.kind) || tmp.kind === "calibrate")) {
    const m = tmp.kind === "calibrate" ? null : measureOf(tmp);
    if (m) setStatus(KIND_LABELS[tmp.kind] + ": " + m.label + (m.detail ? "   (" + m.detail + ")" : ""));
  }
}
function clearPreview(layer) { layer?.querySelector(".preview-svg")?.remove(); }

// Temporary annotation used for previews and then committed
function draftAnn(tool, pageNum, pts) {
  const p0 = pts[0], p1 = pts[pts.length - 1];
  const fs = 10;
  if (BAR_TOOLS[tool]) {
    const shape = BAR_TOOLS[tool];
    return newAnn("rebar", pageNum, { x: p0.x, y: p0.y, x2: p1.x, y2: p1.y, shape, side: 1, hook: 14, label: BAR_LABELS[shape], fontSize: 9, strokeWidth: Math.max(State.toolStrokeWidth, 2.5), dash: "solid" });
  }
  switch (tool) {
    case "section": return newAnn("section", pageNum, { x: p0.x, y: p0.y, x2: p1.x, y2: p1.y, side: 1, size: State.toolSymbolSize * 0.8, label: nextSectionLetter(), fontSize: 14, strokeWidth: Math.min(State.toolStrokeWidth, 1.5), dash: "solid" });
    case "dimq": return newAnn("dimq", pageNum, { x: p0.x, y: p0.y, x2: p1.x, y2: p1.y, label: "Dimension missing", fontSize: 9, strokeWidth: 1, dash: "solid" });
    case "line": return newAnn(tool, pageNum, { x: p0.x, y: p0.y, x2: p1.x, y2: p1.y, startCap: State.toolLineStart, endCap: State.toolLineEnd });
    case "arrow": return newAnn(tool, pageNum, { x: p0.x, y: p0.y, x2: p1.x, y2: p1.y });
    case "dimension": return newAnn("dimension", pageNum, { x: p0.x, y: p0.y, x2: p1.x, y2: p1.y, offset: 0, fontSize: fs, dash: "solid", strokeWidth: Math.min(State.toolStrokeWidth, 1.5) });
    case "mcircle": return newAnn("mcircle", pageNum, { x: p0.x, y: p0.y, x2: p1.x, y2: p1.y, fontSize: fs });
    case "udl": return newAnn("udl", pageNum, { x: p0.x, y: p0.y, x2: p1.x, y2: p1.y, size: State.toolSymbolSize * 0.8, label: "w = 5 kN/m", fontSize: fs, dash: "solid" });
    case "calibrate": return newAnn("line", pageNum, { x: p0.x, y: p0.y, x2: p1.x, y2: p1.y, color: "#0ea5e9", strokeWidth: 1.5, dash: "dashed" });
    case "cloudpoly_review": return newAnn("cloud_review", pageNum, { points: pts.map(p => ({ x: p.x, y: p.y })), fill: null, issueNumber: State.nextIssueNumber, reviewStatus: "open", body: "", color: REVIEW_STATUS_COLORS.open });
    case "polyline": case "polygon": case "cloudpoly": return newAnn(tool, pageNum, { points: pts.map(p => ({ x: p.x, y: p.y })), ...(tool === "polyline" ? { fill: null, startCap: State.toolLineStart, endCap: State.toolLineEnd } : { fill: toolFill(), noBorder: State.toolNoBorder }) });
    case "hlpen": return newAnn("freehand", pageNum, { points: pts.map(p => ({ x: p.x, y: p.y })), dash: "solid", marker: true, color: highlightColor(), strokeWidth: Math.max(10, State.toolStrokeWidth), opacity: 0.5 });
    case "perimeter": case "area": case "angle": return newAnn(tool, pageNum, { points: pts.map(p => ({ x: p.x, y: p.y })), fontSize: fs, dash: "solid", strokeWidth: Math.min(State.toolStrokeWidth, 1.5) });
    case "callout_poly": case "callout_poly_ellipse": case "callout_poly_triangle": return newAnn("cloudpoly", pageNum, { points: pts.map(p => ({ x: p.x, y: p.y })) });
    case "freehand": return newAnn("freehand", pageNum, { points: pts.map(p => ({ x: p.x, y: p.y })), dash: "solid" });
  }
  return null;
}
function boxAnn(tool, pageNum, x, y, w, h) {
  if (tool === "cloud_review") {
    return newAnn("cloud_review", pageNum, { x, y, width: w, height: h, fill: null, issueNumber: State.nextIssueNumber, reviewStatus: "open", body: "", color: REVIEW_STATUS_COLORS.open });
  }
  const review = { textsize: { label: "Text size: 2.5 mm", dash: "dashed", strokeWidth: 1.2 }, opening: { label: "OPENING", strokeWidth: 1.2 }, deletebox: { label: "DELETE", color: "#dc2626", strokeWidth: 1.2 }, stirrup: { label: "T10 @150", strokeWidth: Math.max(2, State.toolStrokeWidth) } }[tool];
  if (review) return newAnn(tool, pageNum, { x, y, width: w, height: h, fill: null, fontSize: 9, ...review });
  if (tool.startsWith("form_")) {
    const sq = tool === "form_check" || tool === "form_radio";
    return newAnn(tool, pageNum, { x, y, width: sq ? Math.max(w, 14) : w, height: sq ? Math.max(w, 14) : h, color: "#3b82f6", opacity: 1, strokeWidth: 1, dash: "solid", name: "" });
  }
  if (tool === "hlbox") return newAnn("rect", pageNum, { x, y, width: w, height: h, marker: true, color: highlightColor(), fill: parseColor(highlightColor()).hex + "80", strokeWidth: 0, dash: "solid", opacity: 1 });
  return newAnn(tool, pageNum, { x, y, width: w, height: h, fill: toolFill(), noBorder: State.toolNoBorder });
}

function cancelDraft() {
  if (!State.draft) return;
  const layer = document.querySelector(`.annotation-layer[data-page-num="${State.draft.pageNum}"]`);
  clearPreview(layer);
  State.draft = null;
  setStatus(TOOL_HINTS[State.activeTool] || "Ready");
  syncDraftBar();
}
window.cancelDraft = cancelDraft;

// While a polyline, polygon, cloud or area is being drawn: Finish, Undo point and Cancel buttons,
// for touch screens and pens that have no right button, double-click or Esc key
function syncDraftBar() {
  let bar = document.getElementById("draftBar");
  const d = State.draft;
  const show = d && MULTI_CLICK_TOOLS.has(d.tool) && d.tool !== "angle"; // an angle finishes by itself at its third point
  if (!show) { if (bar) bar.hidden = true; return; }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "draftBar"; bar.className = "draft-bar";
    bar.innerHTML = `<span id="draftBarText"></span><button id="draftUndo" title="Remove the last point">Undo point</button><button id="draftCancel">Cancel</button><button id="draftFinish" class="primary">Finish</button>`;
    document.body.appendChild(bar);
    for (const b of bar.querySelectorAll("button")) b.addEventListener("pointerdown", (e) => e.stopPropagation());
    bar.querySelector("#draftFinish").onclick = () => finishDraft();
    bar.querySelector("#draftCancel").onclick = () => cancelDraft();
    bar.querySelector("#draftUndo").onclick = () => {
      const dr = State.draft; if (!dr) return;
      dr.points.pop();
      if (!dr.points.length) { cancelDraft(); return; }
      const layer = document.querySelector(`.annotation-layer[data-page-num="${dr.pageNum}"]`);
      const last = dr.points[dr.points.length - 1];
      if (layer) drawPreview(layer, draftAnn(dr.tool, dr.pageNum, [...dr.points, last]), last);
      syncDraftBar();
    };
  }
  bar.hidden = false;
  const n = d.points.length;
  bar.querySelector("#draftBarText").textContent = `${toolLabel(d.tool)}: ${n} point${n === 1 ? "" : "s"}`;
}

function finishDraft() {
  const d = State.draft; if (!d) return;
  const pts = d.points.slice();
  const tool = d.tool, pageNum = d.pageNum;
  cancelDraft();
  const min = { polyline: 2, perimeter: 2, polygon: 3, cloudpoly: 3, cloudpoly_review: 3, area: 3, angle: 3 }[tool] || (CALLOUT_TOOLS[tool] ? 3 : 2);
  // a double-click adds a duplicate last point; drop near-duplicates
  const clean = pts.filter((p, i) => i === 0 || G.dist(p, pts[i - 1]) > 0.5);
  if (clean.length < min) { toast(`${toolLabel(tool)} needs at least ${min} points`); return; }
  if (CALLOUT_TOOLS[tool]) { startCalloutPlacing(pageNum, clean, tool); return; }
  if (tool === "calibrate") { showCalibrateDialog(pageNum, clean[0], clean[clean.length - 1]); return; }
  const a = draftAnn(tool, pageNum, TWO_CLICK_TOOLS.has(tool) ? [clean[0], clean[clean.length - 1]] : clean);
  if (a.kind === "cloud_review") {
    State.nextIssueNumber++;
    addAnnotation(a, { select: true });
    setTimeout(() => document.getElementById("annBody")?.focus(), 30);
    toast("Issue #" + a.issueNumber + " added. Type the comment in the panel.");
    return;
  }
  addAnnotation(a, { select: false });
  if (MEASURE_KINDS.has(a.kind)) setStatus(KIND_LABELS[a.kind] + ": " + measureOf(a).label + " — " + scaleText(pageNum));
}
window.finishDraft = finishDraft;

// A callout with a cloud: once the cloud is drawn, the next click sets where the text goes
function startCalloutPlacing(pageNum, points, tool) {
  State.placeCallout = { pageNum, points, shape: CALLOUT_TOOLS[tool].shape };
  const layer = document.querySelector(`.annotation-layer[data-page-num="${pageNum}"]`);
  if (layer) drawPreview(layer, newAnn("cloudpoly", pageNum, { points }));
  setStatus("Now click where the text goes. Esc cancels.");
}
function cancelCalloutPlacing() {
  const c = State.placeCallout; if (!c) return false;
  State.placeCallout = null;
  clearPreview(document.querySelector(`.annotation-layer[data-page-num="${c.pageNum}"]`));
  setStatus(TOOL_HINTS[State.activeTool] || "Ready");
  return true;
}

function attachToolHandlers(container, pageNum) {
  const layer = container.querySelector(".annotation-layer");
  if (!layer) return;
  layer.style.pointerEvents = "auto";
  layer.style.cursor = cursorFor(State.activeTool);
  let drag = null;

  layer.addEventListener("contextmenu", (e) => {
    if (State.draft || MULTI_CLICK_TOOLS.has(State.activeTool)) e.preventDefault();
  });
  layer.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "pen") notePen();
    if (e.pointerType === "touch" && (Touch.count > 1 || Touch.pinching)) { drag = null; return; }
    if (e.button === 1 || (e.button === 0 && State.activeTool === "hand") || (e.pointerType === "touch" && fingerScrolls())) {
      const v = document.getElementById("viewer");
      drag = { mode: "pan", sx: e.clientX, sy: e.clientY, sl: v.scrollLeft, st: v.scrollTop };
      layer.setPointerCapture(e.pointerId); layer.style.cursor = "grabbing";
      e.preventDefault(); return;
    }
    if (e.button === 2) { // right click finishes a polyline, polygon, cloud polygon, area or perimeter
      if (State.draft && State.draft.pageNum === pageNum && MULTI_CLICK_TOOLS.has(State.draft.tool)) {
        e.preventDefault(); finishDraft();
      }
      return;
    }
    if (e.button !== 0) return;
    if (e.target.closest(".text-editor")) return;
    if (State.editingId) { stopEditing(); }
    if (State.moveTip) { // second step of Move text: this click sets where the text goes
      const m = State.annotations[State.moveTip.id];
      const same = State.moveTip.pageNum === pageNum;
      State.moveTip = null;
      if (m && same) { const raw0 = eventPoint(e, container); m.x = raw0.x; m.y = raw0.y; renderAnnotationsForPage(pageNum); markDirty(); setStatus(TOOL_HINTS[State.activeTool] || "Ready"); return; }
    }
    if (State.placeCallout) {
      const c = State.placeCallout;
      cancelCalloutPlacing();
      if (c.pageNum === pageNum) {
        e.preventDefault(); // keep the keyboard in the text box that opens now
        const a = calloutAnn(pageNum, G.polygonCentroid(c.points), eventPoint(e, container), c);
        setActiveTool("select");
        addAnnotation(a, { edit: true });
        return;
      }
    }
    if (pageNum !== State.currentPage) { // working on another page of a multi-page view
      State.currentPage = pageNum; updatePageUI(); savePosition();
      if (State.activeTab === "measure" || State.activeTab === "markup") UI.renderRibbon();
    }
    if (State.draft && State.draft.pageNum !== pageNum) cancelDraft();
    const tool = State.activeTool;
    const raw = eventPoint(e, container);
    const annEl = e.target.closest("[data-ann-id]");
    const annId = annEl?.dataset.annId;
    const handle = e.target.closest("[data-handle]")?.dataset.handle;

    if (tool === "eraser") { if (annId) deleteAnnotation(annId); return; }

    if (tool === "select") {
      const selId = State.selectedAnnotationId;
      if (handle && selId) {
        drag = { mode: "handle", id: selId, handle, orig: JSON.parse(JSON.stringify(State.annotations[selId])), moved: false, start: raw };
      } else if (annId) {
        if (selId !== annId) selectAnnotation(annId);
        const a = State.annotations[annId];
        if (e.detail >= 2 && (a.kind === "text" || a.kind === "callout")) { startEditing(annId); return; }
        if (canMove(a)) drag = { mode: "move", id: annId, orig: JSON.parse(JSON.stringify(a)), moved: false, start: raw };
      } else {
        if (selId) selectAnnotation(null);
        const link = linkAt(pageNum, raw.x, raw.y);
        if (link) followLink(link);
        return;
      }
      layer.setPointerCapture(e.pointerId);
      return;
    }

    // multi-click drawing tools
    if (MULTI_CLICK_TOOLS.has(tool) || TWO_CLICK_TOOLS.has(tool)) {
      const d = State.draft;
      if (d && d.pageNum === pageNum) {
        const p = snapPoint(raw, pageNum, d.points[d.points.length - 1], e);
        if (e.detail >= 2 && MULTI_CLICK_TOOLS.has(tool)) { finishDraft(); return; }
        d.points.push({ x: p.x, y: p.y });
        if (TWO_CLICK_TOOLS.has(tool) || (tool === "angle" && d.points.length >= 3)) { finishDraft(); return; }
        drawPreview(layer, draftAnn(tool, pageNum, [...d.points, p]), p);
        syncDraftBar();
        return;
      }
      const p = snapPoint(raw, pageNum, null, e);
      State.draft = { tool, pageNum, points: [{ x: p.x, y: p.y }], downAt: p, pressed: true };
      layer.setPointerCapture(e.pointerId);
      drag = { mode: "draft" };
      syncDraftBar();
      return;
    }

    if (tool === "freehand" || tool === "hlpen") {
      drag = { mode: "free", tool, pts: [raw] };
      layer.setPointerCapture(e.pointerId);
      return;
    }
    if (tool === "edittext") {
      editTextAnnAt(pageNum, raw).then(a => {
        if (!a) { toast("No text there. Click on a line of text in the PDF. On a scan, run OCR first."); return; }
        setActiveTool("select");
        addAnnotation(a, { edit: true });
      });
      return;
    }
    if (tool === "sticky") {
      const a = newAnn("sticky", pageNum, { x: raw.x - 10, y: raw.y - 10, color: "#fbbf24", opacity: 1, body: "" });
      addAnnotation(a);
      setActiveTool("select");
      setTimeout(() => document.getElementById("annBody")?.focus(), 30);
      return;
    }
    if (tool === "place_signature" && State.pendingSignature) {
      const { src, ratio } = State.pendingSignature;
      const w = 150, h = w / ratio;
      addAnnotation(newAnn("image", pageNum, { x: raw.x - w / 2, y: raw.y - h / 2, width: w, height: h, src, opacity: 1, signature: true }));
      State.pendingSignature = null;
      setActiveTool("select");
      return;
    }
    if (tool.startsWith("stamp_")) {
      const key = tool.slice(6), def = STAMPS[key] || { text: "Stamp", color: State.toolColor };
      const sub = def.sub ? `${State.author} · ${new Date().toLocaleDateString()}` : "";
      const fs = 12, sz = stampSize(def.text, sub, fs);
      addAnnotation(newAnn("stamp", pageNum, { x: raw.x - sz.width / 2, y: raw.y - sz.height / 2, width: sz.width, height: sz.height, text: def.text, sub, fontSize: fs, rotation: 0, color: def.color }));
      setActiveTool("select");
      return;
    }
    if (tool.startsWith("sym_")) {
      const sym = tool.slice(4);
      const extra = sym === "tick" ? { color: "#16a34a" } : sym === "cross" ? { color: "#dc2626" } : {};
      let label = SYMBOL_DEFAULTS[sym] || "";
      if (sym === "revision") label = String(nextRevisionNumber());
      if (sym === "count") label = String(countOnPage(pageNum) + 1);
      const sa = newAnn("symbol", pageNum, { sym, x: raw.x, y: raw.y, rotation: 0, size: State.toolSymbolSize * (sym === "count" ? 0.8 : 1), label, fontSize: 10, dash: "solid", ...extra });
      addAnnotation(sa, { select: sym === "caret" || sym === "revision" });
      if (sym === "count") setStatus(`Count on page ${pageNum}: ${countOnPage(pageNum)}. Total in this file: ${countOnPage()}.`);
      if (sym === "caret") setTimeout(() => { const f = document.querySelector('#propsBody [data-prop="label"], [data-prop="label"]'); if (f) { f.focus(); f.select(); } }, 30);
      return;
    }
    if (TEXT_MARKUP.has(tool) || DRAG_BOX_TOOLS.has(tool) || tool === "text" || CALLOUT_TOOLS[tool] || tool === "barcallout" || tool === "copytext" || tool === "movetext" || tool === "notetext") {
      drag = { mode: "box", tool, p0: raw, p1: raw };
      layer.setPointerCapture(e.pointerId);
    }
  });

  layer.addEventListener("pointermove", (e) => {
    const raw = eventPoint(e, container);
    if (!drag && State.activeTool === "select") {
      const overLink = !e.target.closest("[data-ann-id],[data-handle]") && linkAt(pageNum, raw.x, raw.y);
      layer.style.cursor = overLink ? "pointer" : cursorFor("select");
    }
    if (!drag && State.moveTip && State.moveTip.pageNum === pageNum) {
      const m = State.annotations[State.moveTip.id];
      if (m) { m.x = raw.x; m.y = raw.y; renderAnnotationsForPage(pageNum); }
      return;
    }
    if (!drag && State.placeCallout?.pageNum === pageNum) {
      const c = State.placeCallout;
      drawPreview(layer, calloutAnn(pageNum, G.polygonCentroid(c.points), raw, c));
      return;
    }
    const d = State.draft;
    if (d && d.pageNum === pageNum) d.last = raw;
    if (!drag && d && d.pageNum === pageNum) {
      const p = snapPoint(raw, pageNum, d.points[d.points.length - 1], e);
      drawPreview(layer, draftAnn(d.tool, pageNum, [...d.points, p]), p);
      return;
    }
    if (Touch.pinching && drag) { // a second finger turned this into a pinch: drop what the first finger started
      if (drag.mode === "draft" && State.draft && State.draft.points.length === 1) cancelDraft();
      else if (drag.mode !== "pan") clearPreview(layer);
      drag = null; return;
    }
    if (!drag) {
      if (SNAP_TOOLS.has(State.activeTool) && !State.draft) {
        const p = snapPoint(raw, pageNum, null, e);
        if (p.snapped) drawPreview(layer, null, p); else clearPreview(layer);
      }
      return;
    }
    if (drag.mode === "pan") {
      const v = document.getElementById("viewer");
      v.scrollLeft = drag.sl - (e.clientX - drag.sx);
      v.scrollTop = drag.st - (e.clientY - drag.sy);
      return;
    }
    if (drag.mode === "draft") {
      const p = snapPoint(raw, pageNum, d.points[0], e);
      drawPreview(layer, draftAnn(d.tool, pageNum, [...d.points, p]), p);
      return;
    }
    if (drag.mode === "move" || drag.mode === "handle") {
      const a = State.annotations[drag.id]; if (!a) return;
      const dx = raw.x - drag.start.x, dy = raw.y - drag.start.y;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) * State.zoom < 3) return;
        snapshot(); drag.moved = true;
      }
      const o = JSON.parse(JSON.stringify(drag.orig));
      Object.assign(a, o);
      if (drag.mode === "move") {
        const m = lockStep(e) === 90 ? G.snapAngle({ x: 0, y: 0 }, { x: dx, y: dy }, 90) : { x: dx, y: dy };
        translateAnn(a, m.x, m.y);
      }
      else {
        let p = raw;
        if (/^(p1|p2|v\d+|tip)$/.test(drag.handle)) {
          const i = drag.handle[0] === "v" ? +drag.handle.slice(1) : -1; // a corner lines up with the one before it
          const anchor = drag.handle === "p2" ? { x: o.x, y: o.y } : drag.handle === "p1" ? { x: o.x2, y: o.y2 } : i >= 0 ? o.points[i ? i - 1 : 1] : null;
          p = snapPoint(raw, pageNum, anchor, e, a.id);
        }
        applyHandle(a, drag.handle, p.x, p.y, o);
        if (a.kind === "text" || a.kind === "callout") fitTextHeight(a);
      }
      refreshAnnotations();
      if (MEASURE_KINDS.has(a.kind)) setStatus(KIND_LABELS[a.kind] + ": " + measureOf(a).label);
      return;
    }
    if (drag.mode === "free") {
      if (e.shiftKey) { // a straight stroke from where Shift went down
        drag.from ??= drag.pts.length - 1;
        drag.pts = [...drag.pts.slice(0, drag.from + 1), G.snapAngle(drag.pts[drag.from], raw, 90)];
      } else {
        drag.from = null;
        const last = drag.pts[drag.pts.length - 1];
        if (G.dist(last, raw) * State.zoom < 1.5) return;
        drag.pts.push(raw);
      }
      drawPreview(layer, draftAnn(drag.tool, pageNum, drag.pts));
      return;
    }
    if (drag.mode === "box") {
      drag.p1 = raw;
      const x = Math.min(drag.p0.x, raw.x), y = Math.min(drag.p0.y, raw.y), w = Math.abs(raw.x - drag.p0.x), h = Math.abs(raw.y - drag.p0.y);
      let tmp;
      if (TEXT_MARKUP.has(drag.tool) || drag.tool === "copytext") tmp = newAnn("rect", pageNum, { x, y, width: w, height: h, color: "#0ea5e9", strokeWidth: 1, dash: "dashed", fill: "#0ea5e91a" });
      else if (drag.tool === "text" || drag.tool === "notetext") tmp = newAnn("rect", pageNum, { x, y, width: w, height: h, color: "#9ca3af", strokeWidth: 1, dash: "dashed" });
      else if (drag.tool === "movetext") tmp = newAnn("rect", pageNum, { x, y, width: w, height: h, color: State.toolColor, strokeWidth: 1, dash: "dashed" });
      else if (CALLOUT_TOOLS[drag.tool]?.cloud) tmp = newAnn("cloud", pageNum, { x, y, width: w, height: h });
      else if (CALLOUT_TOOLS[drag.tool]) tmp = calloutAnn(pageNum, drag.p0, raw, CALLOUT_TOOLS[drag.tool]);
      else if (drag.tool === "barcallout") tmp = calloutAnn(pageNum, drag.p0, raw, { bar: true });
      else tmp = boxAnn(drag.tool, pageNum, x, y, w, h);
      drawPreview(layer, tmp);
    }
  });

  const end = async (e) => {
    const dr = drag; drag = null;
    if (!dr) return;
    try { layer.releasePointerCapture(e.pointerId); } catch {}
    if (dr.mode === "pan") { layer.style.cursor = cursorFor(State.activeTool); return; }
    if (dr.mode === "move" || dr.mode === "handle") {
      if (dr.moved) { markDirty(); UI.refreshProperties(); UI.renderSidebarIfList(); }
      return;
    }
    if (dr.mode === "draft") {
      const d = State.draft; if (!d) return;
      const raw = eventPoint(e, container);
      const p = snapPoint(raw, pageNum, d.points[0], e);
      // press-drag-release finishes a two-point tool; a click waits for the next click
      if (TWO_CLICK_TOOLS.has(d.tool) && G.dist(p, d.points[0]) * State.zoom > 5) { d.points.push({ x: p.x, y: p.y }); finishDraft(); }
      return;
    }
    clearPreview(layer);
    if (dr.mode === "free") {
      if (dr.pts.length > 1) addAnnotation(draftAnn(dr.tool, pageNum, dr.pts), { select: false });
      return;
    }
    if (dr.mode === "box") {
      const { tool, p0, p1 } = dr;
      const x = Math.min(p0.x, p1.x), y = Math.min(p0.y, p1.y), w = Math.abs(p1.x - p0.x), h = Math.abs(p1.y - p0.y);
      const clicked = Math.max(w, h) * State.zoom < 4;
      if (tool === "copytext") {
        if (clicked) return;
        const text = await getTextInRect(pageNum, x, y, w, h);
        if (!text.trim()) { toast("No text found there. If this is a scan, run Tools → OCR first."); return; }
        await copyToClipboard(text);
        toast(`Copied ${text.length.toLocaleString()} characters: ${text.length > 60 ? text.slice(0, 60).replace(/\n/g, " ") + "…" : text.replace(/\n/g, " ")}`);
        return;
      }
      if (TEXT_MARKUP.has(tool)) {
        if (clicked) return;
        const quads = await getTextQuadsForSelection(pageNum, x, y, w, h);
        if (!quads.length) { toast("No text found there. Drag across the words to mark."); return; }
        addAnnotation(newAnn(tool, pageNum, { quads, opacity: tool === "highlight" ? 0.35 : 1, color: tool === "highlight" ? highlightColor() : State.toolColor }), { select: false });
        return;
      }
      if (tool === "text") {
        const fs = State.toolFontSize;
        const a = newAnn("text", pageNum, clicked
          ? { x: p0.x, y: p0.y - fs * 0.6, width: 180, height: fs * LINE_H + 5, fontSize: fs, text: "", bold: State.toolBold, italic: false, dash: "solid" }
          : { x, y, width: Math.max(w, 30), height: Math.max(h, fs * LINE_H + 5), fontSize: fs, text: "", bold: State.toolBold, italic: false, dash: "solid" });
        setActiveTool("select");
        addAnnotation(a, { edit: true });
        return;
      }
      if (tool === "notetext") {
        const fs = State.toolFontSize;
        const a = newAnn("text", pageNum, { x: clicked ? p0.x : x, y: clicked ? p0.y - fs * 0.6 : y, width: clicked ? 200 : Math.max(w, 60), height: clicked ? fs * LINE_H + 5 : Math.max(h, fs * LINE_H + 5), fontSize: fs, text: "NOTE: ", bold: false, italic: false, dash: "solid", fill: "#fef9c3", border: true, color: "#b91c1c", strokeWidth: 1.5 });
        setActiveTool("select");
        addAnnotation(a, { edit: true });
        return;
      }
      if (tool === "movetext") {
        if (clicked) return;
        const a = newAnn("movetext", pageNum, { bx: x, by: y, bw: w, bh: h, x: x + w / 2 + Math.max(60, w * 0.75), y: y + h / 2, label: "Move text", fontSize: 9, dash: "solid", strokeWidth: Math.min(State.toolStrokeWidth, 1.5) });
        addAnnotation(a, { select: false });
        State.moveTip = { id: a.id, pageNum };
        setStatus("Now click where the text should go. Esc leaves the arrow where it is.");
        return;
      }
      if (CALLOUT_TOOLS[tool]?.cloud) {
        if (!clicked) startCalloutPlacing(pageNum, [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], tool);
        return;
      }
      if (CALLOUT_TOOLS[tool]) {
        const a = calloutAnn(pageNum, p0, clicked ? { x: p0.x + 40, y: p0.y - 50 } : p1, CALLOUT_TOOLS[tool]);
        setActiveTool("select");
        addAnnotation(a, { edit: true });
        return;
      }
      if (tool === "barcallout") { // stays on, so the next bars can be called out straight away
        const a = calloutAnn(pageNum, p0, clicked ? { x: p0.x + 25, y: p0.y - 30 } : p1, { bar: true });
        State.lastBarText = State.lastBarText || "2-T16";
        a.text = State.lastBarText; fitTextHeight(a);
        addAnnotation(a, { edit: true });
        return;
      }
      if (clicked && !tool.startsWith("form_")) return;
      const box = clicked ? boxAnn(tool, pageNum, p0.x, p0.y, tool === "form_text" ? 150 : tool === "form_signature" ? 180 : 14, tool === "form_text" ? 22 : tool === "form_signature" ? 48 : 14) : boxAnn(tool, pageNum, x, y, w, h);
      if (tool === "cloud_review") State.nextIssueNumber++;
      if (tool.startsWith("form_")) box.name = uniqueFieldName(tool);
      addAnnotation(box, { select: tool === "cloud_review" || tool.startsWith("form_") });
      if (tool === "cloud_review") {
        setTimeout(() => { const b = document.getElementById("annBody"); if (b) { b.focus(); } }, 30);
        toast("Issue #" + box.issueNumber + " added. Type the comment in the panel.");
      }
    }
  };
  layer.addEventListener("pointerup", end);
  layer.addEventListener("pointercancel", end);
  layer.addEventListener("pointerleave", () => { if (!drag && !State.draft && !State.placeCallout) clearPreview(layer); });
}
window.attachToolHandlers = attachToolHandlers;

// =====================================================================
// Touch screens (iPad and touch laptops): pinch to zoom with two fingers,
// and once an Apple Pencil or other pen is used, the pen draws and a finger scrolls.
// View → Finger chooses: Auto, Draws or Scrolls.
// =====================================================================
const Touch = { count: 0, pinching: false };
State.fingerMode = localStorage.getItem("opdf-finger") || "auto";
State.penSeen = false;
const FINGER_LABELS = { auto: "Finger: Auto", draw: "Finger draws", scroll: "Finger scrolls" };
function fingerScrolls() {
  return State.fingerMode === "scroll" || (State.fingerMode === "auto" && State.penSeen);
}
function notePen() {
  if (State.penSeen) return;
  State.penSeen = true;
  if (State.fingerMode === "auto") toast("Pen found: the pen draws and your finger scrolls. Change it under View, Finger.", 5000);
}
window.cycleFingerMode = () => {
  const order = ["auto", "draw", "scroll"];
  State.fingerMode = order[(order.indexOf(State.fingerMode) + 1) % order.length];
  localStorage.setItem("opdf-finger", State.fingerMode);
  toast({ auto: "Finger draws until you use a pen, then it scrolls", draw: "Finger draws and marks", scroll: "Finger scrolls, pen or mouse draws" }[State.fingerMode]);
  UI.renderRibbon?.();
};
const hasTouch = () => navigator.maxTouchPoints > 0 || "ontouchstart" in window;

function setupTouch() {
  const v = document.getElementById("viewer");
  if (!v) return;
  let pinch = null;
  const two = (t) => { const a = t[0], b = t[1]; return { cx: (a.clientX + b.clientX) / 2, cy: (a.clientY + b.clientY) / 2, d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1 }; };
  v.addEventListener("touchstart", (e) => {
    Touch.count = e.touches.length;
    if (e.touches.length === 2 && State.pdf) {
      const g = two(e.touches), vr = v.getBoundingClientRect();
      pinch = { ...g, z0: State.zoom, vr, r: 1, dx: 0, dy: 0 };
      Touch.pinching = true;
      v.style.transformOrigin = `${g.cx - vr.left}px ${g.cy - vr.top}px`;
      e.preventDefault();
    }
  }, { passive: false });
  v.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length < 2) return;
    const g = two(e.touches);
    pinch.r = clamp(g.d / pinch.d, 0.25 / pinch.z0, 6 / pinch.z0);
    pinch.dx = g.cx - pinch.cx; pinch.dy = g.cy - pinch.cy;
    v.style.transform = `translate(${pinch.dx}px, ${pinch.dy}px) scale(${pinch.r})`;
    e.preventDefault();
  }, { passive: false });
  const end = (e) => {
    Touch.count = e.touches.length;
    if (!pinch || e.touches.length >= 2) return;
    const p = pinch; pinch = null;
    v.style.transform = ""; v.style.transformOrigin = "";
    v.scrollLeft -= p.dx; v.scrollTop -= p.dy;
    const anchor = { x: p.cx - p.vr.left, y: p.cy - p.vr.top };
    if (Math.abs(p.r - 1) > 0.03) setZoom(p.z0 * p.r, anchor);
    setTimeout(() => { if (!pinch) Touch.pinching = false; }, 80);
  };
  v.addEventListener("touchend", end);
  v.addEventListener("touchcancel", end);
  // Safari's own page zoom would zoom the whole app instead of the drawing
  document.addEventListener("gesturestart", (e) => e.preventDefault());
}

// Offline web version (iPad Home Screen): keep the app's files on the device
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost") && !window.electronAPI) {
  navigator.serviceWorker.register("sw.js").catch((err) => console.warn("Offline cache not available", err));
}

// shape: the balloon's outline; points: the cloud around the spot, if there is one; bar: rebar callout
function calloutAnn(pageNum, tip, boxPt, { bar = false, shape = "rect", points = null } = {}) {
  const fs = bar ? Math.min(State.toolFontSize, 10) : State.toolFontSize;
  const k = bar ? 1 : G.calloutTextShare(shape);
  const bw = (bar ? 50 : shape === "triangle" ? 70 : shape === "ellipse" ? 100 : 140) / k;
  const bh = (fs * LINE_H + (bar ? 6 : 9)) / k;
  const right = boxPt.x >= tip.x;
  // a rebar callout's line sits at the point where the drag ended
  return newAnn("callout", pageNum, {
    x: tip.x, y: tip.y, bx: right ? boxPt.x : boxPt.x - bw, by: bar ? boxPt.y - bh : boxPt.y - bh / 2, bw, bh, text: "", fontSize: fs, dash: "solid",
    strokeWidth: Math.min(State.toolStrokeWidth, bar ? 1 : 1.5),
    ...(bar ? { style: "bar" } : { shape, bold: State.toolBold, fill: toolFill(), noBorder: State.toolNoBorder, ...(State.toolTextColor ? { textColor: State.toolTextColor } : {}) }),
    ...(points ? { points: points.map(p => ({ x: p.x, y: p.y })) } : {}),
  });
}

function uniqueFieldName(tool) {
  const base = { form_text: "Text", form_check: "Check", form_radio: "Choice", form_signature: "Signature" }[tool] || "Field";
  const used = new Set(Object.values(State.annotations).map(a => a.name));
  let i = 1; while (used.has(base + i)) i++;
  return base + i;
}

// Text under a rectangle, as quads in display points (handles rotated pages)
async function getTextQuadsForSelection(pageNum, x, y, w, h) {
  const page = await State.pdf.getPage(pageNum);
  const items = await getTextItems(pageNum);
  const vp = page.getViewport({ scale: 1 });
  const quads = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const [a, b, c, d, e, f] = it.transform;
    const len = Math.hypot(a, b) || 1, fh = Math.hypot(c, d) || it.height || 10;
    const ux = a / len, uy = b / len, vx = c / fh, vy = d / fh;
    const W = it.width || 0;
    const corners = [[0, -0.22], [W, -0.22], [W, 0.95], [0, 0.95]].map(([s, t]) => {
      const px = e + ux * s + vx * t * fh, py = f + uy * s + vy * t * fh;
      return applyT(vp.transform, px, py);
    });
    const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
    const qx = Math.min(...xs), qy = Math.min(...ys), qw = Math.max(...xs) - qx, qh = Math.max(...ys) - qy;
    if (!(qx < x + w && qx + qw > x && qy < y + h && qy + qh > y)) continue;
    // trim to the selected characters along the line of text
    const horizontal = qw >= qh;
    const n = it.str.length;
    if (horizontal && n > 1) {
      const cw = qw / n;
      const s = clamp(Math.floor((x - qx) / cw), 0, n - 1), t = clamp(Math.ceil((x + w - qx) / cw), s + 1, n);
      quads.push({ x: qx + s * cw, y: qy, width: (t - s) * cw, height: qh });
    } else if (!horizontal && n > 1) {
      const ch = qh / n;
      const s = clamp(Math.floor((y - qy) / ch), 0, n - 1), t = clamp(Math.ceil((y + h - qy) / ch), s + 1, n);
      quads.push({ x: qx, y: qy + s * ch, width: qw, height: (t - s) * ch });
    } else quads.push({ x: qx, y: qy, width: qw, height: qh });
  }
  return quads;
}

// ---------- reading text out of a page (native text, or text that OCR added) ----------
async function pageTextBoxes(pageNum) {
  const page = await State.pdf.getPage(pageNum);
  const items = await getTextItems(pageNum);
  const vp = page.getViewport({ scale: 1 });
  const out = [];
  for (const it of items) {
    if (!it.str) continue;
    const [a, b, c, d, e, f] = it.transform;
    const len = Math.hypot(a, b) || 1, fh = Math.hypot(c, d) || it.height || 10;
    const ux = a / len, uy = b / len, vx = c / fh, vy = d / fh;
    const W = it.width || 0;
    const corners = [[0, -0.22], [W, -0.22], [W, 0.95], [0, 0.95]].map(([s, t]) => applyT(vp.transform, e + ux * s + vx * t * fh, f + uy * s + vy * t * fh));
    const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    out.push({ str: it.str, x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y });
  }
  return out;
}

// Edit Text: a white text box over the line that was clicked, holding the same words to change.
// The original stays in the PDF underneath; the box covers it when the file is saved.
async function editTextAnnAt(pageNum, pt) {
  const tol = 1.5;
  const boxes = await pageTextBoxes(pageNum);
  const hits = boxes.filter(b => b.str.trim() && pt.x >= b.x - tol && pt.x <= b.x + b.w + tol && pt.y >= b.y - tol && pt.y <= b.y + b.h + tol);
  if (!hits.length) return null;
  const hit = hits.sort((p, q) => p.w * p.h - q.w * q.h)[0];
  // CAD and Word often split one line into pieces (10'-8, then a stacked 1 over 2, then "); join the pieces on the same line
  const same = boxes.filter(q => q.str.trim() && Math.abs(q.h - hit.h) < hit.h * 0.25 && Math.abs(q.y - hit.y) < hit.h * 0.45);
  const parts = [hit];
  let x0 = hit.x, x1 = hit.x + hit.w;
  for (let grew = true; grew;) {
    grew = false;
    for (const q of same) {
      if (parts.includes(q)) continue;
      const gap = q.x >= x1 ? q.x - x1 : q.x + q.w <= x0 ? x0 - (q.x + q.w) : 0;
      if (gap > hit.h * 0.6) continue;
      parts.push(q); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x + q.w); grew = true;
    }
  }
  parts.sort((p, q) => p.x - q.x);
  let str = "";
  for (let k = 0; k < parts.length; k++) {
    const q = parts[k], up = q.y < hit.y - hit.h * 0.2, next = parts[k + 1];
    // a stacked fraction: a raised number followed by a lowered one
    if (up && next && next.y > hit.y + hit.h * 0.2 && /^\d+$/.test(q.str.trim()) && /^\d+$/.test(next.str.trim())) {
      str += (str && !/\s$/.test(str) ? " " : "") + q.str.trim() + "/" + next.str.trim(); k++; continue;
    }
    const prev = parts[k - 1];
    if (prev && q.x - (prev.x + prev.w) > hit.h * 0.15 && !/\s$/.test(str)) str += " ";
    str += q.str;
  }
  const ys = parts.map(q => q.y);
  const b = { str, x: x0, y: hit.y, w: x1 - x0, h: hit.h, top: Math.min(...ys), bottom: Math.max(...parts.map(q => q.y + q.h)) };
  if (b.h > b.w * 1.5 && b.str.trim().length > 1) { toast("Edit Text works on level text. Use a text box for turned text."); return null; }
  const fs = Math.max(4, Math.round(b.h / 1.17 * 10) / 10); // the box runs from 0.22 below the baseline to 0.95 above
  const pad = 2;
  // the old baseline is 0.95 font sizes below the box's top; the text box draws its first baseline at pad + BASELINE sizes
  const top = b.y + (0.95 - BASELINE) * fs - pad;
  const a = newAnn("text", pageNum, { x: b.x - pad - 1, y: top, width: b.w + pad * 2 + 6, height: Math.max(fs * LINE_H + pad * 2 + 1, b.bottom + 1 - top), fontSize: fs, text: b.str.trim(), bold: false, italic: false, dash: "solid", fill: "#ffffff", border: false, color: inkColorIn(pageNum, b) });
  a.editOf = b.str.trim();
  // white above the box too, where raised pieces such as the top of a stacked fraction reach
  if (b.top - 1 < top) a.coverTop = top - (b.top - 1);
  return a;
}
window.editTextAnnAt = editTextAnnAt;

// The colour of the letters inside a box (display points), read from the drawn page: the most common non-white colour
function inkColorIn(pageNum, b) {
  const cv = document.querySelector(`.page-wrap[data-page-num="${pageNum}"] canvas`);
  if (!cv || !cv.width) return "#000000";
  const sx = cv.width / (cv.clientWidth || cv.width) * State.zoom;
  const x = Math.max(0, Math.floor(b.x * sx)), y = Math.max(0, Math.floor(b.y * sx));
  const w = Math.min(cv.width - x, Math.ceil(b.w * sx)), h = Math.min(cv.height - y, Math.ceil(b.h * sx));
  if (w < 1 || h < 1) return "#000000";
  let data;
  try { data = cv.getContext("2d").getImageData(x, y, w, h).data; } catch { return "#000000"; }
  const counts = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], bl = data[i + 2];
    if (r + g + bl > 600) continue; // paper and the faint edges of letters
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (bl >> 5);
    const c = counts.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    c.n++; c.r += r; c.g += g; c.b += bl; counts.set(key, c);
  }
  // the letters' own colour is the darkest of the common colours; lighter ones are their smoothed edges
  const most = Math.max(0, ...[...counts.values()].map(c => c.n));
  let best = null;
  for (const c of counts.values()) if (c.n >= most * 0.15 && (!best || (c.r + c.g + c.b) / c.n < (best.r + best.g + best.b) / best.n)) best = c;
  if (!best) return "#000000";
  const hex = (v) => Math.round(v / best.n).toString(16).padStart(2, "0");
  return "#" + hex(best.r) + hex(best.g) + hex(best.b);
}
window.pageTextBoxes = pageTextBoxes;

// The text inside a rectangle (display points), in reading order
async function getTextInRect(pageNum, x, y, w, h) {
  const hits = [];
  for (const b of await pageTextBoxes(pageNum)) {
    if (!(b.x < x + w && b.x + b.w > x && b.y < y + h && b.y + b.h > y)) continue;
    let str = b.str;
    const chars = Array.from(str);
    if (b.w >= b.h && chars.length > 1 && (b.x < x || b.x + b.w > x + w)) { // trim to the selected part of the line
      const cw = b.w / chars.length;
      const s = clamp(Math.floor((x - b.x) / cw), 0, chars.length - 1), t = clamp(Math.ceil((x + w - b.x) / cw), s + 1, chars.length);
      str = chars.slice(s, t).join("");
    }
    hits.push({ str, x: Math.max(b.x, x), cy: b.y + b.h / 2, h: b.h, x1: b.x + b.w });
  }
  hits.sort((p, q) => p.cy - q.cy);
  const lines = [];
  for (const t of hits) {
    const line = lines.find(l => Math.abs(l.cy - t.cy) < Math.min(l.h, t.h) * 0.5);
    if (line) line.items.push(t); else lines.push({ cy: t.cy, h: t.h, items: [t] });
  }
  lines.sort((p, q) => p.cy - q.cy);
  return lines.map(l => {
    l.items.sort((p, q) => p.x - q.x);
    let s = "", prev = null;
    for (const t of l.items) { if (prev && t.x - prev.x1 > Math.min(prev.h, t.h) * 0.1) s += " "; s += t.str; prev = t; }
    return s.replace(/\s+/g, " ").trim();
  }).filter(Boolean).join("\n");
}
window.getTextInRect = getTextInRect;

async function copyToClipboard(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select(); const ok = document.execCommand("copy"); ta.remove(); return ok;
  }
}

window.copyPageText = async () => {
  if (!State.pdf) return;
  const info = await getPageInfo(State.currentPage);
  const text = await getTextInRect(State.currentPage, 0, 0, info.w, info.h);
  if (!text.trim()) { toast("This page has no text yet. If it's a scan, run OCR first."); return; }
  await copyToClipboard(text);
  toast(`Copied the text of page ${State.currentPage} (${text.length.toLocaleString()} characters)`);
};

async function pageHasText(pageNum) {
  let n = 0;
  for (const it of await getTextItems(pageNum)) n += (it.str || "").replace(/\s/g, "").length;
  return n >= 30;
}

// =====================================================================
// OCR: recognise text in scanned pages and write it into the PDF as
// invisible text, so search, highlight, copy and the saved file all see it
// =====================================================================
let OCR = null; // ./ocr.mjs, loaded on first use
const OCR_MAX_SIDE = 4200; // pixels on the long side of the image sent to OCR (about 300 dpi for A4 and A3)
let ocrRun = null;


// =====================================================================
// Drawing audit: printed text heights, line weights and layers, checked
// against the sheet's paper size before printing. Results show in the
// right panel; each finding jumps to its place on the drawing.
// =====================================================================
const AUDIT_DEFAULTS = { pages: "all", paper: "auto", heightMode: "cap", weights: "cad", minPrint: 0.13, custom: null, scans: "ocr" };
State.auditSettings = { ...AUDIT_DEFAULTS, ...JSON.parse(localStorage.getItem("opdf-audit") || "{}") };
State.auditResult = null;
const saveAuditSettings = () => localStorage.setItem("opdf-audit", JSON.stringify(State.auditSettings));
const AUDIT_CATS = ["title", "dim", "note"];

function auditRulesFor(paperId) {
  const base = DA.presetRules(paperId || "A1");
  const c = State.auditSettings.custom;
  if (!c) return base;
  for (const k of AUDIT_CATS) if (c[k]) base[k] = { ...base[k], min: +c[k].min, max: +c[k].max };
  return base;
}

window.showAuditPanel = () => {
  if (!State.pdf) { toast("Open a PDF first"); return; }
  const st = State.auditSettings;
  const paperId = st.paper === "auto" ? (DA.matchPaper(...pageSizeMm(State.currentPage))?.id || "A1") : st.paper;
  const rules = auditRulesFor(paperId);
  const sel = (id, opts, v) => `<select id="${id}" class="side-input">${opts.map(([k, l]) => `<option value="${k}" ${String(v) === String(k) ? "selected" : ""}>${l}</option>`).join("")}</select>`;
  const html = `<div class="audit">
    <p class="side-note">Checks text sizes, line weights and layers as they will print, so a CAD sheet can be fixed before plotting.</p>
    <label>Pages</label>${sel("auPages", [["all", "All pages"], ["current", "This page only"]], st.pages)}
    <label>Paper</label>${sel("auPaper", [["auto", "From the page size"], ...DA.PAPERS.map(p => [p.id, p.id])], st.paper)}
    <label>Text height</label>${sel("auHeight", [["cap", "Capital height (as CAD sets it)"], ["font", "Font size"]], st.heightMode)}
    <label>Printed height limits (mm) <a href="#" onclick="resetAuditLimits();return false;" class="small-link">reset</a></label>
    <table class="audit-limits"><thead><tr><th></th><th>Min</th><th>Max</th></tr></thead><tbody>
      ${AUDIT_CATS.map(k => `<tr><td>${rules[k].name}</td><td><input type="number" step="0.1" min="0" data-cat="${k}" data-lim="min" value="${rules[k].min}"></td><td><input type="number" step="0.5" min="0" data-cat="${k}" data-lim="max" value="${rules[k].max}"></td></tr>`).join("")}
    </tbody></table>
    <label>Allowed line weights</label>${sel("auWeights", [["cad", "AutoCAD lineweights"], ["iso", "ISO pens (0.13 to 2.0)"], ["any", "Any weight"]], st.weights)}
    <label>Thinnest weight that prints well (mm)</label><input type="number" id="auMinPrint" class="side-input" step="0.01" min="0" value="${st.minPrint}">
    <label>Scanned pages</label>${sel("auScans", [["ocr", "Read the text with OCR"], ["skip", "Skip"]], st.scans)}
    <button class="panel-btn primary wide" id="auRun">Run audit</button>
    <div id="auditOut">${State.auditResult ? auditResultHtml(State.auditResult) : ""}</div></div>`;
  UI.openRightPanel("Drawing audit", html, "audit");
  const body = document.getElementById("rightPanelBody");
  const bind = (id, key, num) => { const el = document.getElementById(id); el.onchange = () => { st[key] = num ? +el.value : el.value; if (key === "paper") st.custom = null; saveAuditSettings(); if (key === "paper") window.showAuditPanel(); }; };
  bind("auPages", "pages"); bind("auPaper", "paper"); bind("auHeight", "heightMode"); bind("auWeights", "weights"); bind("auMinPrint", "minPrint", true); bind("auScans", "scans");
  body.querySelectorAll("[data-cat]").forEach(inp => {
    inp.onchange = () => {
      const c = st.custom || Object.fromEntries(AUDIT_CATS.map(k => [k, { min: rules[k].min, max: rules[k].max }]));
      c[inp.dataset.cat][inp.dataset.lim] = +inp.value;
      st.custom = c; saveAuditSettings();
    };
  });
  document.getElementById("auRun").onclick = () => runAudit();
};
window.resetAuditLimits = () => { State.auditSettings.custom = null; saveAuditSettings(); window.showAuditPanel(); };

function pageSizeMm(n) {
  const v = pageViewCache.get(n);
  return v ? [v[0] * DA.MM_PER_PT, v[1] * DA.MM_PER_PT] : [0, 0];
}
const pageViewCache = new Map(); // page number -> [width, height] in points, unrotated

// User space box -> display points box on the page
function auditBox(box, info) {
  if (!box) return null;
  const pts = [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]].map(([x, y]) => DA.apply(info.transform, x, y));
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

async function runAudit() {
  const st = State.auditSettings;
  const out = document.getElementById("auditOut");
  const pages = st.pages === "current" ? [State.currentPage] : Array.from({ length: State.pdf.numPages }, (_, i) => i + 1);
  const allowed = st.weights === "iso" ? DA.ISO_PENS : st.weights === "any" ? [] : DA.CAD_LINEWEIGHTS;
  const layerName = (id) => (id && State.ocConfig?.getGroup?.(id)?.name) || (id ? "Layer " + id : "(no layer)");
  const res = { pages: [], when: new Date(), docVersion: State.docVersion };
  try {
    for (const n of pages) {
      if (out) out.innerHTML = `<p class="side-note">Checking page ${n} of ${State.pdf.numPages}…</p>`;
      const page = await State.pdf.getPage(n);
      const [x0, y0, x1, y1] = page.view;
      const rot = page.rotate % 180;
      pageViewCache.set(n, rot ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0]);
      const [wmm, hmm] = pageSizeMm(n);
      const paper = st.paper === "auto" ? DA.matchPaper(wmm, hmm) : DA.PAPERS.find(p => p.id === st.paper);
      const ol = await page.getOperatorList();
      const raw = DA.analyzeOperatorList(ol, pdfjsLib.OPS);
      // a scan has pictures but no visible text: read its text with OCR and measure the word boxes
      if (st.scans !== "skip" && raw.images && !raw.texts.length) {
        if (out) out.innerHTML = `<p class="side-note">Page ${n} is a scan. Reading its text…</p>`;
        raw.texts = await auditOcrPage(page, n, (p) => { if (out) out.innerHTML = `<p class="side-note">Page ${n} is a scan. Reading its text… ${Math.round(p * 100)}%</p>`; });
      }
      const rep = DA.auditPage(raw, { rules: auditRulesFor(paper?.id), capRatio: st.heightMode === "font" ? 1 : 0.716, allowedWeights: allowed, minPrint: st.minPrint, layerName });
      const info = await getPageInfo(n);
      for (const t of rep.texts) t.dbox = t.dbox || auditBox(t.box, info);
      for (const w of rep.weights) w.dboxes = w.boxes.map(b => auditBox(b, info));
      res.pages.push({ n, wmm, hmm, paper: paper?.id || null, rules: auditRulesFor(paper?.id), ...rep });
    }
  } catch (err) { console.error(err); if (out) out.innerHTML = `<p class="side-note">The audit stopped: ${escHtml(err.message)}</p>`; return; }
  State.auditResult = res;
  if (out) out.innerHTML = auditResultHtml(res);
  const f = auditFindings(res);
  setStatus(`Drawing audit: ${f.texts.length} text and ${f.weights.length} line weight finding${f.texts.length + f.weights.length === 1 ? "" : "s"}`);
}
window.runAudit = runAudit;

const AUDIT_OCR_MAX_SIDE = 6600;
async function auditOcrPage(page, n, progress) {
  if (!OCR) OCR = await import("./ocr.mjs");
  const info = await getPageInfo(n);
  // drawings carry small text, so read them sharper than ordinary OCR does (about 300 dpi on A3)
  const scale = Math.min(300 / 72, AUDIT_OCR_MAX_SIDE / Math.max(info.w, info.h));
  const vp = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp, intent: "print" }).promise;
  try {
    const lines = await OCR.recognize(canvas, "eng", (s, p) => progress(s === "recognizing text" ? p : 0), { sparse: true });
    return DA.ocrLinesToTexts(lines, scale);
  } finally { canvas.width = canvas.height = 0; }
}

function auditFindings(res) {
  const texts = [], weights = [];
  for (const p of res.pages) {
    p.texts.forEach((t, i) => { if (t.status !== "ok") texts.push({ p, t, i }); });
    p.weights.forEach((w, i) => { if (w.status !== "ok") weights.push({ p, w, i }); });
  }
  return { texts, weights };
}

function auditResultHtml(res) {
  const f = auditFindings(res);
  const nText = res.pages.reduce((s, p) => s + p.texts.length, 0), nLines = res.pages.reduce((s, p) => s + p.weights.reduce((a, w) => a + w.count, 0), 0);
  const chip = (n, label, bad) => `<span class="au-chip ${n && bad ? "bad" : "good"}">${n} ${label}</span>`;
  let h = `<div class="au-summary">${chip(f.texts.filter(x => x.t.status === "small").length, "text too small", true)}${chip(f.texts.filter(x => x.t.status === "big").length, "text too big", true)}${chip(f.weights.length, "line weight issues", true)}</div>`;
  h += `<p class="side-note">${res.pages.length} page${res.pages.length === 1 ? "" : "s"}, ${nText} text items, ${nLines} lines. ${res.pages.map(p => `Page ${p.n}: ${p.paper || "custom size"} (${Math.round(p.wmm)} × ${Math.round(p.hmm)} mm)`).join(", ")}.</p>`;
  const ocrPages = res.pages.filter(p => p.ocr);
  if (ocrPages.length) h += `<p class="side-note warn">${ocrPages.length === res.pages.length ? (res.pages.length === 1 ? "This page is a scan" : "These pages are scans") : `Page${ocrPages.length === 1 ? "" : "s"} ${ocrPages.map(p => p.n).join(", ")} ${ocrPages.length === 1 ? "is a scan" : "are scans"}`}, so text heights were read from the picture with OCR. They are estimates, good to about 0.2 mm, and small or faint text may be missed. Line weights can't be measured on a scan.</p>`;
  const scans = res.pages.filter(p => !p.texts.length && !p.weights.length && p.images);
  if (scans.length) h += `<p class="side-note warn">${scans.length === res.pages.length ? (res.pages.length === 1 ? "This page is" : "These pages are") : `Page${scans.length === 1 ? "" : "s"} ${scans.map(p => p.n).join(", ")} ${scans.length === 1 ? "is" : "are"}`} a scanned image with no text the audit could read.${State.auditSettings.scans === "skip" ? " Choose \"Read the text with OCR\" under Scanned pages to measure its text." : " OCR found no clear text on it."}</p>`;
  if (!nText && nLines) h += `<p class="side-note warn">No real text was found. AutoCAD may have drawn SHX text as lines, which can't be measured. Plot with TrueType fonts, or turn on PDFSHX, to check text sizes.</p>`;
  if (res.docVersion !== State.docVersion) h += `<p class="side-note warn">The document has changed since this audit. Run it again.</p>`;
  // text sizes by category
  const cats = {};
  for (const p of res.pages) for (const t of p.texts) { const c = cats[t.cat] || (cats[t.cat] = { n: 0, small: 0, big: 0, heights: new Map(), rule: p.rules[t.cat] }); c.n++; if (t.status === "small") c.small++; if (t.status === "big") c.big++; c.heights.set(t.hmm, (c.heights.get(t.hmm) || 0) + 1); }
  h += `<h4>Text sizes</h4><table class="au-table"><thead><tr><th>Kind</th><th>Limit</th><th>Items</th><th>Small</th><th>Big</th></tr></thead><tbody>${AUDIT_CATS.filter(k => cats[k]).map(k => `<tr><td>${cats[k].rule.name}</td><td>${cats[k].rule.min}–${cats[k].rule.max}</td><td>${cats[k].n}</td><td class="${cats[k].small ? "bad" : ""}">${cats[k].small}</td><td class="${cats[k].big ? "bad" : ""}">${cats[k].big}</td></tr>`).join("")}</tbody></table>`;
  for (const k of AUDIT_CATS.filter(k => cats[k])) h += `<p class="side-note">${cats[k].rule.name}: ${[...cats[k].heights.entries()].sort((a, b) => a[0] - b[0]).map(([v, n]) => `${v} mm ×${n}`).join(", ")}</p>`;
  if (f.texts.length) {
    h += `<div class="au-list">${f.texts.slice(0, 300).map(({ p, t, i }) => `<div class="au-item" onclick="auditGo(${p.n},'t',${i})"><span class="au-tag ${t.status}">${t.hmm} mm</span><span class="au-txt">${escHtml(t.str.slice(0, 40))}</span><span class="au-why">p.${p.n} · ${escHtml(t.why)}${t.layerName && t.layerName !== "(no layer)" ? " · " + escHtml(t.layerName) : ""}</span></div>`).join("")}${f.texts.length > 300 ? `<p class="side-note">and ${f.texts.length - 300} more (all are in the CSV)</p>` : ""}</div>`;
  }
  // line weights
  const wmap = new Map();
  for (const p of res.pages) for (const [i, w] of p.weights.entries()) { const e = wmap.get(w.width) || { ...w, count: 0, layers: new Set(), refs: [] }; e.count += w.count; w.layers.forEach(l => e.layers.add(l)); e.refs.push([p.n, i]); wmap.set(w.width, e); }
  const ws = [...wmap.values()].sort((a, b) => a.width - b.width);
  h += `<h4>Line weights</h4><table class="au-table"><thead><tr><th>Width</th><th>Lines</th><th>Check</th></tr></thead><tbody>${ws.map(w => `<tr class="au-row" onclick="auditGo(${w.refs[0][0]},'w',${w.refs[0][1]})" title="Layers: ${escHtml([...w.layers].join(", "))}"><td>${w.width === 0 ? "0 (hairline)" : w.width.toFixed(2) + " mm"}</td><td>${w.count}</td><td class="${w.status === "ok" ? "" : "bad"}">${w.status === "ok" ? "OK" : escHtml(w.why)}</td></tr>`).join("")}</tbody></table>`;
  // layers
  const lmap = new Map();
  for (const p of res.pages) for (const l of p.layers) { const e = lmap.get(l.name) || { name: l.name, texts: 0, strokes: 0, weights: new Set(), heights: new Set() }; e.texts += l.texts; e.strokes += l.strokes; l.weights.forEach(v => e.weights.add(v)); l.heights.forEach(v => e.heights.add(v)); lmap.set(l.name, e); }
  const ls = [...lmap.values()].sort((a, b) => a.name.localeCompare(b.name));
  const hidden = new Set((State.layers || []).filter(l => !l.visible).map(l => l.name));
  h += `<h4>Layers: ${ls.filter(l => l.name !== "(no layer)").length}</h4>`;
  if (!State.layers?.length) h += `<p class="side-note">This PDF has no layers. In AutoCAD, tick "Include layer information" in the PDF options to keep them.</p>`;
  h += `<table class="au-table"><thead><tr><th>Layer</th><th>Text</th><th>Lines</th><th>Weights (mm)</th></tr></thead><tbody>${ls.map(l => `<tr><td>${escHtml(l.name)}${hidden.has(l.name) ? ' <span class="au-tag">hidden</span>' : ""}</td><td>${l.texts}</td><td>${l.strokes}</td><td class="${l.weights.size > 1 ? "warn" : ""}" title="${l.weights.size > 1 ? "More than one line weight on this layer" : ""}">${[...l.weights].sort((a, b) => a - b).map(v => v.toFixed(2)).join(", ")}</td></tr>`).join("")}</tbody></table>`;
  h += `<div class="au-actions"><button class="panel-btn" onclick="auditMarkIssues()" ${f.texts.length + f.weights.length ? "" : "disabled"}>Mark issues on the drawing</button><button class="panel-btn" onclick="auditExportCsv()">Export CSV</button></div>`;
  return h;
}

// Jump to a finding and flash a box around it
window.auditGo = async (n, kind, i) => {
  const p = State.auditResult?.pages.find(x => x.n === n); if (!p) return;
  const box = kind === "t" ? p.texts[i]?.dbox : p.weights[i]?.dboxes?.[0];
  await goToPage(n); await drawPage(n);
  if (!box) return;
  const cont = document.querySelector(`.page-wrap[data-page-num="${n}"] .page-container`);
  if (!cont) return;
  const z = State.zoom, pad = 4;
  const el = document.createElement("div");
  el.className = "audit-flash";
  Object.assign(el.style, { left: (box.x * z - pad) + "px", top: (box.y * z - pad) + "px", width: (box.w * z + pad * 2) + "px", height: (box.h * z + pad * 2) + "px" });
  cont.appendChild(el);
  el.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
  setTimeout(() => el.remove(), 3000);
};

// Turn the findings into Text size marks, so they print and can be sent back
window.auditMarkIssues = () => {
  const res = State.auditResult; if (!res) return;
  if (res.docVersion !== State.docVersion) { toast("The document has changed. Run the audit again first."); return; }
  const f = auditFindings(res);
  let n = 0;
  snapshot();
  for (const { p, t } of f.texts) {
    if (!t.dbox) continue;
    const pad = 2;
    const a = newAnn("textsize", p.n, { x: t.dbox.x - pad, y: t.dbox.y - pad, width: t.dbox.w + pad * 2, height: t.dbox.h + pad * 2, fill: null, fontSize: 7, dash: "dashed", strokeWidth: 1, label: `${t.hmm} mm, ${t.why}`, color: t.status === "small" ? "#dc2626" : "#c026d3" });
    State.annotations[a.id] = a; n++;
  }
  for (const { p, w } of f.weights) {
    for (const b of (w.dboxes || []).slice(0, 5)) {
      if (!b) continue;
      const a = newAnn("textsize", p.n, { x: b.x - 3, y: b.y - 3, width: b.w + 6, height: b.h + 6, fill: null, fontSize: 7, dash: "dashed", strokeWidth: 1, label: `Line ${w.width.toFixed(2)} mm: ${w.why}`, color: "#ea580c" });
      State.annotations[a.id] = a; n++;
    }
  }
  markDirty(); refreshAnnotations(); UI.renderSidebarIfList();
  toast(`${n} mark${n === 1 ? "" : "s"} added. Undo (Ctrl+Z) removes them all.`);
};

window.auditExportCsv = () => {
  const res = State.auditResult; if (!res) return;
  const rows = [["Page", "Paper", "Check", "Item", "Layer", "Value", "Limit", "Result", "Why"]];
  for (const p of res.pages) {
    for (const t of p.texts) rows.push([p.n, p.paper || "", "Text height", t.str, t.layerName, t.hmm + " mm", `${p.rules[t.cat].min}–${p.rules[t.cat].max} mm (${p.rules[t.cat].name})`, t.status, t.why]);
    for (const w of p.weights) rows.push([p.n, p.paper || "", "Line weight", `${w.count} lines`, [...w.layers].join("; "), w.width.toFixed(2) + " mm", "", w.status, w.why]);
  }
  saveTextFile("\ufeff" + rows.map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n", baseName() + "-drawing-audit.csv", "text/csv");
};

window.showOcrDialog = () => {
  if (!State.pdf) return;
  if (State.encrypted) { toast("This PDF is password protected, so OCR can't add text to it. Save an unlocked copy first."); return; }
  const lang = localStorage.getItem("opdf-ocr-lang") || "eng";
  const langs = [["eng", "English"], ["ben", "Bangla"], ["eng+ben", "English and Bangla (slower)"]];
  showModal(`<h3>Recognise text (OCR)</h3>
    <p>Reads the words in scanned pages so you can search, highlight and copy them. The text is added invisibly behind the scan and is kept when you save. Everything runs on this computer.</p>
    <div class="ocr-row"><label><input type="radio" name="ocrPages" value="current" checked /> This page (${State.currentPage})</label>
    <label><input type="radio" name="ocrPages" value="all" /> All ${State.pdf.numPages} pages</label>
    <label><input type="radio" name="ocrPages" value="range" /> Pages <input type="text" id="ocrRange" placeholder="e.g. 1-3, 5" style="width:110px" /></label></div>
    <div class="ocr-row"><label>Language <select id="ocrLang">${langs.map(([v, l]) => `<option value="${v}" ${v === lang ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>
    <div class="ocr-row"><label><input type="checkbox" id="ocrForce" /> Also pages that already have text</label></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" id="ocrStart">Recognise text</button></div>`);
  document.getElementById("ocrRange").onfocus = () => { document.querySelector('input[name=ocrPages][value=range]').checked = true; };
  document.getElementById("ocrStart").onclick = () => {
    const mode = document.querySelector("input[name=ocrPages]:checked").value;
    let pages;
    try {
      pages = mode === "current" ? [State.currentPage] : mode === "all" ? parsePageRange("all", State.pdf.numPages) : parsePageRange(document.getElementById("ocrRange").value, State.pdf.numPages);
    } catch (err) { toast(err.message); return; }
    if (!pages.length) { toast("Choose the pages to read"); return; }
    const l = document.getElementById("ocrLang").value;
    localStorage.setItem("opdf-ocr-lang", l);
    const force = document.getElementById("ocrForce").checked;
    closeModal(true);
    runOcr(pages, l, force);
  };
};

function ocrProgress(text, frac) {
  let box = document.getElementById("ocrProgress");
  if (!box) {
    showModal(`<h3>Recognising text</h3><p id="ocrProgress"></p><div class="ocr-bar"><div id="ocrBar"></div></div>
      <div class="actions"><button id="ocrCancel">Stop</button></div>`, { onClose: () => cancelOcr() });
    document.getElementById("ocrCancel").onclick = () => cancelOcr();
    box = document.getElementById("ocrProgress");
  }
  box.textContent = text;
  document.getElementById("ocrBar").style.width = Math.round(clamp(frac, 0, 1) * 100) + "%";
}
function cancelOcr() { if (ocrRun) { ocrRun.cancelled = true; OCR?.terminate(); } }

async function runOcr(pages, langs, force) {
  if (ocrRun) { toast("OCR is already running"); return; }
  const run = ocrRun = { cancelled: false };
  const results = []; // { pageNum, info, scale, lines }
  const skipped = [];
  try {
    ocrProgress("Starting the text reader…", 0);
    if (!OCR) OCR = await import("./ocr.mjs");
    for (let i = 0; i < pages.length && !run.cancelled; i++) {
      const n = pages[i];
      if (!force && await pageHasText(n)) { skipped.push(n); continue; }
      const step = (s, p) => ocrProgress(`Page ${n} (${i + 1} of ${pages.length}): ${s === "recognizing text" ? "reading" : "preparing"}…`, (i + (s === "recognizing text" ? p : 0)) / pages.length);
      step("", 0);
      const page = await State.pdf.getPage(n);
      const info = await getPageInfo(n);
      const scale = Math.min(300 / 72, OCR_MAX_SIDE / Math.max(info.w, info.h));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp, intent: "print" }).promise;
      let lines;
      try { lines = await OCR.recognize(canvas, langs, step); }
      catch (err) { if (run.cancelled) break; throw err; }
      canvas.width = canvas.height = 0;
      results.push({ pageNum: n, info, scale, lines });
    }
    const words = results.reduce((s, r) => s + r.lines.reduce((t, l) => t + l.words.length, 0), 0);
    if (words) {
      ocrProgress("Adding the text to the PDF…", 1);
      snapshot();
      await withPdfLib(async (doc, L) => writeOcrText(doc, L, results));
      await renderPage(State.currentPage); UI.renderSidebar();
    }
    closeModal(true);
    const done = results.filter(r => r.lines.length).map(r => r.pageNum);
    const skippedText = skipped.length === 1 ? "Page " + skipped[0] + " already has" : skipped.length + " pages already have";
    let msg;
    if (skipped.length === pages.length) msg = `${skippedText} text, so there was nothing to read. Tick "Also pages that already have text" to read ${skipped.length === 1 ? "it" : "them"} again.`;
    else {
      msg = words ? `Found ${words.toLocaleString()} words on ${done.length === 1 ? "page " + done[0] : done.length + " pages"}. You can now search, highlight and copy them.` : "No text was found on " + (pages.length - skipped.length === 1 ? "that page." : "those pages.");
      if (skipped.length) msg += ` ${skippedText} text and ${skipped.length === 1 ? "was" : "were"} skipped.`;
    }
    if (run.cancelled) msg = "OCR stopped. " + (words ? `Text was added to ${done.length} page${done.length > 1 ? "s" : ""}.` : "No text was added.");
    toast(msg); setStatus(msg);
  } catch (err) {
    console.error(err); closeModal(true);
    toast("OCR failed: " + (err.message || err));
  } finally { ocrRun = null; }
}
window.runOcr = runOcr;

// Bangla text needs a Unicode font. The glyphs are never shown (the text is invisible),
// so each character maps to its own glyph without shaping: that keeps the text exact for search and copy.
let banglaFontBytes = null;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script"); s.src = src;
    s.onload = resolve; s.onerror = () => reject(new Error("Could not load " + src));
    document.head.appendChild(s);
  });
}
async function embedBanglaFont(doc) {
  if (!window.regeneratorRuntime) await loadScript("./regenerator-runtime.js");
  if (!window.fontkit) await loadScript("./fontkit.umd.min.js");
  if (!banglaFontBytes) banglaFontBytes = new Uint8Array(await (await fetch("./fonts/noto-sans-bengali.woff")).arrayBuffer());
  doc.registerFontkit(window.fontkit);
  const font = await doc.embedFont(banglaFontBytes, { subset: true });
  const fk = font.embedder.font;
  fk.layout = (text) => ({ glyphs: Array.from(text, ch => fk.glyphForCodePoint(ch.codePointAt(0))) });
  font.hasGlyph = (ch) => fk.glyphForCodePoint(ch.codePointAt(0)).id !== 0;
  return font;
}

async function writeOcrText(doc, L, results) {
  const { StandardFonts, degrees, pushGraphicsState, popGraphicsState, setTextRenderingMode, TextRenderingMode, PDFOperator, PDFNumber } = L;
  const hScale = (pct) => PDFOperator.of("Tz", [PDFNumber.of(Math.round(pct * 100) / 100)]); // stretch text to the word's width
  const latin = await doc.embedFont(StandardFonts.Helvetica);
  let bangla = null;
  const needsBangla = results.some(r => r.lines.some(l => l.words.some(w => Array.from(w.text).some(OCR.isBangla))));
  if (needsBangla) bangla = await embedBanglaFont(doc);
  const pages = doc.getPages();
  for (const { pageNum, info, scale, lines } of results) {
    if (!lines.length) continue;
    const page = pages[pageNum - 1];
    const Ti = invertTransform(info.transform);
    page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
    for (const line of lines) {
      const bl = line.baseline;
      const baseAt = (w, x) => bl && bl.x1 !== bl.x0 ? bl.y0 + (bl.y1 - bl.y0) * (x - bl.x0) / (bl.x1 - bl.x0) : w.y1 - (w.y1 - w.y0) * 0.2;
      // one font size per line, from the tallest word above the baseline
      let above = 0;
      for (const w of line.words) above = Math.max(above, baseAt(w, w.x0) - w.y0);
      // Bangla letters reach higher above the baseline than Latin capitals
      const bn = line.words.some(w => Array.from(w.text).some(OCR.isBangla));
      const size = Math.max(2, (above / scale) / (bn ? 1 : 0.75));
      line.words.forEach((w, wi) => {
        const p0 = applyT(Ti, w.x0 / scale, baseAt(w, w.x0) / scale), p1 = applyT(Ti, w.x1 / scale, baseAt(w, w.x1) / scale);
        const dx = p1.x - p0.x, dy = p1.y - p0.y, width = Math.hypot(dx, dy);
        if (width < 0.5) return;
        const ux = dx / width, uy = dy / width, angle = Math.atan2(dy, dx) * 180 / Math.PI;
        // split into runs of Bangla and other characters, each with its own font
        const chars = Array.from(w.text), runs = [];
        for (const ch of chars) {
          const bn = !!bangla && OCR.isBangla(ch) && bangla.hasGlyph(ch);
          const last = runs[runs.length - 1];
          if (last && last.bn === bn) last.text += ch; else runs.push({ bn, text: ch });
        }
        let along = 0;
        for (const r of runs) {
          const n = Array.from(r.text).length;
          const runW = width * n / chars.length;
          const font = r.bn ? bangla : latin;
          const text = r.bn ? r.text : G.toWinAnsi(r.text).text;
          if (text) {
            const natural = font.widthOfTextAtSize(text, size);
            page.pushOperators(hScale(natural > 0 ? clamp(100 * runW / natural, 10, 1000) : 100));
            page.drawText(text, { x: p0.x + ux * along, y: p0.y + uy * along, size, font, rotate: degrees(angle) });
          }
          along += runW;
        }
        // a real space character up to the next word, so copied and extracted text keeps its spaces
        const next = line.words[wi + 1];
        if (next) {
          const q = applyT(Ti, next.x0 / scale, baseAt(next, next.x0) / scale);
          const gap = (q.x - p1.x) * ux + (q.y - p1.y) * uy;
          const natural = latin.widthOfTextAtSize(" ", size);
          if (gap > 0.1 && natural > 0) {
            page.pushOperators(hScale(clamp(100 * gap / natural, 10, 1000)));
            page.drawText(" ", { x: p1.x, y: p1.y, size, font: latin, rotate: degrees(angle) });
          }
        }
      });
    }
    page.pushOperators(hScale(100), popGraphicsState());
  }
}

// After opening a file: point out OCR when the first page looks like a scan
async function suggestOcrIfScanned() {
  try {
    if (!State.pdf || await pageHasText(1)) return;
    const ops = await (await State.pdf.getPage(1)).getOperatorList();
    const OPS = pdfjsLib.OPS;
    if (ops.fnArray.some(f => f === OPS.paintImageXObject || f === OPS.paintInlineImageXObject || f === OPS.paintJpegXObject))
      setStatus(`Opened ${State.fileName}. This looks like a scan: Tools → OCR makes its text searchable and copyable.`);
  } catch {}
}

// =====================================================================
// Saving: draw the markups into the PDF
// =====================================================================
async function fetchBytes(dataUrl) { return new Uint8Array(await (await fetch(dataUrl)).arrayBuffer()); }

async function buildOutputPdf() {
  const L = window.PDFLib;
  const { PDFDocument, StandardFonts, degrees, pushGraphicsState, popGraphicsState, concatTransformationMatrix, BlendMode, LineCapStyle, PDFHexString } = L;
  const doc = await PDFDocument.load(State.pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  if (doc.isEncrypted) throw new Error("This PDF is password protected, so it can't be saved with markups. Save an unlocked copy first, then open that copy.");
  const fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique), boldItalic: await doc.embedFont(StandardFonts.HelveticaBoldOblique),
  };
  const pages = doc.getPages();
  writeFormValues(doc, L, fonts.regular);
  const replaced = new Set();
  const san = (t) => { const r = G.toWinAnsi(t); r.replaced.forEach?.(c => replaced.add(c)); if (r.replaced === true) replaced.add("?"); return r.text; };
  const byPage = new Map();
  for (const a of Object.values(State.annotations)) {
    if (a.pageNumber < 1 || a.pageNumber > pages.length || a.hidden) continue;
    if (!byPage.has(a.pageNumber)) byPage.set(a.pageNumber, []);
    byPage.get(a.pageNumber).push(a);
  }
  const order = (k) => TEXT_MARKUP.has(k) ? 0 : k === "image" ? 1 : 2;
  let form = null;
  const imageCache = new Map();

  for (const [n, anns] of byPage) {
    anns.sort((a, b) => order(a.kind) - order(b.kind));
    const page = pages[n - 1];
    const info = await getPageInfo(n);
    const Ti = invertTransform(info.transform);
    const toPdf = (x, y) => applyT(Ti, x, y);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(Ti[0], Ti[1], -Ti[2], -Ti[3], Ti[4], Ti[5]));
    const nativeQueue = [];
    for (const a of anns) {
      if (a.kind === "sticky" || a.kind === "form_text" || a.kind === "form_check" || a.kind === "form_radio") { nativeQueue.push(a); continue; }
      for (const p of prims(a, 1)) {
        if (p.t === "hit") continue;
        if (p.t === "path") {
          const o = { x: 0, y: 0 };
          if (p.fill) { o.color = pdfRgb(p.fill); o.opacity = p.fo ?? 1; }
          if (p.stroke) {
            o.borderColor = pdfRgb(p.stroke); o.borderWidth = p.sw; o.borderOpacity = p.so ?? 1;
            if (p.dash) o.borderDashArray = p.dash;
            o.borderLineCap = p.cap === "round" ? LineCapStyle.Round : LineCapStyle.Butt;
          }
          if (!p.fill && !p.stroke) continue;
          if (p.blend === "multiply") o.blendMode = BlendMode.Multiply;
          page.drawSvgPath(p.d, o);
        } else if (p.t === "text") {
          const Lt = textLayout(p);
          const ang = (p.angle || 0) * Math.PI / 180, c = Math.cos(ang), s = Math.sin(ang);
          const at = (lx, ly) => ({ x: p.x + lx * c - ly * s, y: p.y + lx * s + ly * c });
          if (p.bg) {
            const x0 = Lt.ox - Lt.pad, y0 = Lt.oy, x1 = Lt.ox + Lt.W + Lt.pad, y1 = Lt.oy + Lt.H;
            const q = [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
            page.drawSvgPath(G.pathBuilder().poly(q, true).toString(), { x: 0, y: 0, color: pdfRgb(p.bg), opacity: p.bgOpacity ?? 1 });
          }
          const font = fonts[fontKey(p.bold, p.italic)];
          for (const ln of Lt.lines) {
            const txt = san(ln.text); if (!txt) continue;
            const pos = at(ln.x, ln.y);
            page.drawText(txt, { x: pos.x, y: -pos.y, size: p.size, font, color: pdfRgb(p.color), opacity: p.opacity ?? 1, rotate: degrees(-(p.angle || 0)) });
          }
        } else if (p.t === "image") {
          let img = imageCache.get(p.src);
          if (!img) {
            const bytes = await fetchBytes(p.src);
            img = /^data:image\/png/i.test(p.src) ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
            imageCache.set(p.src, img);
          }
          page.drawImage(img, { x: p.x, y: -(p.y + p.h), width: p.w, height: p.h, opacity: p.opacity ?? 1 });
        }
      }
    }
    page.pushOperators(popGraphicsState());

    // Real PDF objects: sticky notes and fillable form fields
    for (const a of nativeQueue) {
      const corners = (x, y, w, h) => {
        const pts = [toPdf(x, y), toPdf(x + w, y), toPdf(x, y + h), toPdf(x + w, y + h)];
        const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
        return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
      };
      if (a.kind === "sticky") {
        const r = corners(a.x, a.y, 20, 20);
        const replies = Object.values(State.comments).filter(c => c.annotationId === a.id).sort((x, y) => x.createdAt.localeCompare(y.createdAt));
        const text = [a.body || "", ...replies.map(c => `${c.author}: ${c.body}`)].filter(Boolean).join("\n");
        const col = parseColor(a.color);
        const annot = doc.context.obj({
          Type: "Annot", Subtype: "Text", Rect: [r.x, r.y, r.x + r.width, r.y + r.height],
          Contents: PDFHexString.fromText(text), T: PDFHexString.fromText(a.author || ""),
          Name: "Comment", C: [col.r / 255, col.g / 255, col.b / 255], F: 4, Open: false,
          M: PDFHexString.fromText(pdfDate(a.createdAt)),
        });
        page.node.addAnnot(doc.context.register(annot));
        continue;
      }
      form = form || doc.getForm();
      const r = corners(a.x, a.y, a.width, a.height);
      const opts = { ...r, borderColor: pdfRgb(a.color || "#3b82f6"), borderWidth: 1, rotate: degrees(info.rotate || 0) };
      const name = uniqueName(form, a.name || uniqueFieldName(a.kind));
      try {
        if (a.kind === "form_text") { const f = form.createTextField(name); f.addToPage(page, { ...opts, font: fonts.regular }); if (a.multiline) f.enableMultiline(); }
        else if (a.kind === "form_check") { form.createCheckBox(name).addToPage(page, opts); }
        else if (a.kind === "form_radio") {
          const gname = a.group || name;
          let g; try { g = form.getRadioGroup(gname); } catch { g = form.createRadioGroup(uniqueName(form, gname)); }
          g.addOptionToPage(a.value || name, page, opts);
        }
      } catch (err) { console.warn("Form field", a.name, err); }
    }
  }
  if (replaced.size) toast("Some symbols aren't in the PDF's standard font and were written as plain text (for example ≥ as >=).", 4500);
  return await doc.save({ useObjectStreams: true });
}
window.buildOutputPdf = buildOutputPdf;

// Put typed form values into the PDF's own fields, keeping them fillable
function writeFormValues(doc, L, font) {
  const names = Object.keys(State.formValues || {});
  if (!names.length) return;
  const form = doc.getForm();
  let needAppearances = false;
  for (const name of names) {
    const v = State.formValues[name];
    let f; try { f = form.getField(name); } catch { continue; }
    try {
      if (f instanceof L.PDFTextField) {
        // a box of several lines set to auto size (or a huge size) would print its text huge: use 10 pt there
        const daSize = parseFloat((/([\d.]+)\s+Tf/.exec(f.acroField.getDefaultAppearance() || "") || [])[1] || "0");
        if (f.isMultiline() && (!daSize || daSize > 24)) { try { f.setFontSize(10); } catch {} }
        f.setText(v == null ? "" : String(v));
        try { f.updateAppearances(font); } catch { needAppearances = true; } // text the standard font can't show
      } else if (f instanceof L.PDFCheckBox) { if (v && v !== "Off") f.check(); else f.uncheck(); }
      else if (f instanceof L.PDFRadioGroup) { if (v) f.select(v); else f.clear(); }
      else if (f instanceof L.PDFDropdown || f instanceof L.PDFOptionList) { if (v) f.select(v); else f.clear(); }
    } catch (err) { console.warn("Form value", name, err); }
  }
  if (needAppearances) doc.getForm().acroForm.dict.set(L.PDFName.of("NeedAppearances"), L.PDFBool.True);
}

function uniqueName(form, base) {
  const names = new Set(form.getFields().map(f => f.getName()));
  if (!names.has(base)) return base;
  let i = 2; while (names.has(base + "_" + i)) i++;
  return base + "_" + i;
}
function pdfDate(iso) {
  const d = iso ? new Date(iso) : new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

// =====================================================================
// Loading
// =====================================================================
function fileKey() { return State.filePath || State.fileName || ""; }

async function openPdfJs(bytes, password) {
  // wasm/ holds the decoders for fax (CCITT), JBIG2 and JPEG 2000 images; without them such scans come out blank
  const task = pdfjsLib.getDocument({ data: bytes.slice(), password, isEvalSupported: false, wasmUrl: new URL("./wasm/", import.meta.url).href });
  return await task.promise;
}

async function loadPdfBytes(bytes, fileName, filePath) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  if (State.dirty && !confirm(`Discard your unsaved markups in ${State.fileName}?`)) return false;
  document.getElementById("welcomeOverlay")?.remove();
  document.getElementById("viewerContent").innerHTML = '<div class="spinner"></div>';
  setStatus("Loading…");
  let pdf = null, password;
  for (;;) {
    try { pdf = await openPdfJs(bytes, password); break; }
    catch (err) {
      if (err?.name === "PasswordException") {
        password = await askPassword(fileName, err.code === 2);
        if (password == null) { document.getElementById("viewerContent").innerHTML = ""; setStatus("Not opened"); renderEmptyState(); return false; }
        continue;
      }
      console.error(err);
      document.getElementById("viewerContent").innerHTML = '<div class="error-box"><strong>This file could not be opened as a PDF.</strong><br>' + escHtml(err.message || err) + '</div>';
      setStatus("Error: " + (err.message || err));
      return false;
    }
  }
  try { await State.pdf?.destroy(); } catch {}
  Object.assign(State, {
    pdf, pdfBytes: bytes, fileName: fileName || "document.pdf", filePath: filePath || null,
    docVersion: State.docVersion + 1, dirty: false, currentPage: 1, viewRotation: 0,
    annotations: {}, comments: {}, selectedAnnotationId: null, editingId: null, draft: null, placeCallout: null,
    nextIssueNumber: 1, textCache: {}, search: null, ocConfig: null, layers: [], outline: [], formValues: {}, formHintShown: false, newDocument: false,
  });
  State.encrypted = !!password;
  if (!State.encrypted) {
    try { State.encrypted = (await window.PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })).isEncrypted; } catch { State.encrypted = false; }
  }
  history.undo = []; history.redo = [];
  closeSearch(); // the old file's matches don't apply to the new one
  thumbCache.clear();
  State.pageScales = JSON.parse(localStorage.getItem("opdf-scales:" + fileKey()) || "{}");
  State.bookmarks = JSON.parse(localStorage.getItem("opdf-bookmarks:" + fileKey()) || "[]");
  searchSeq++; updateSearchCount();
  await loadLayers();
  await loadOutline();
  updateTitle();
  pushRecent(State.fileName, State.filePath);
  viewKey = ""; slots.clear(); drawn.clear(); pageLinks.clear();
  // reopen where you left off
  const pos = savedPosition();
  const startPage = pos?.page >= 1 && pos.page <= pdf.numPages ? pos.page : 1;
  State.zoom = pos?.zoom ? clamp(pos.zoom, 0.25, 6) : await fitWidthZoom(1);
  UI.renderRibbon(); UI.renderSidebar(); UI.closeRightPanel();
  await renderPage(startPage, { keepScroll: false });
  renderFloatBar();
  setStatus(`Opened ${State.fileName}, ${pdf.numPages} page${pdf.numPages > 1 ? "s" : ""}` + (State.encrypted ? ". This file is password protected: you can mark it up, but saving needs an unlocked copy." : ""));
  if (!State.encrypted) suggestOcrIfScanned();
  return true;
}
window.loadPdfBytes = loadPdfBytes;
// kept for older callers and the test harness
window.loadPdfFromBase64 = (b64, name, path) => loadPdfBytes(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), name, path);

// A small text question in a dialog (Electron has no window.prompt)
function askText(title, label, value = "") {
  return new Promise((resolve) => {
    showModal(`<h3>${escHtml(title)}</h3>${label ? `<p>${escHtml(label)}</p>` : ""}<input type="text" id="askTextInput" autocomplete="off" /><div class="actions"><button id="askCancel">Cancel</button><button class="primary" id="askOk">OK</button></div>`, { onClose: () => resolve(null) });
    const inp = document.getElementById("askTextInput");
    inp.value = value;
    const ok = () => { const v = inp.value; closeModal(true); resolve(v); };
    document.getElementById("askOk").onclick = ok;
    document.getElementById("askCancel").onclick = () => closeModal();
    inp.onkeydown = (e) => { if (e.key === "Enter") ok(); };
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
  });
}
window.askText = askText;

function askPassword(fileName, wrong) {
  return new Promise((resolve) => {
    showModal(`<h3>Password needed</h3><p>${escHtml(fileName || "This PDF")} is protected. Enter its password to open it.${wrong ? '<br><span style="color:#dc2626">That password didn\'t work. Try again.</span>' : ""}</p><input type="password" id="pdfPassword" autocomplete="off" /><div class="actions"><button id="pwCancel">Cancel</button><button class="primary" id="pwOk">Open</button></div>`, { onClose: () => resolve(null) });
    const inp = document.getElementById("pdfPassword");
    const ok = () => { const v = inp.value; closeModal(true); resolve(v); };
    document.getElementById("pwOk").onclick = ok;
    document.getElementById("pwCancel").onclick = () => { closeModal(); };
    inp.onkeydown = (e) => { if (e.key === "Enter") ok(); };
    setTimeout(() => inp.focus(), 30);
  });
}

async function loadLayers() {
  State.layers = []; State.ocConfig = null;
  try {
    const cfg = await State.pdf.getOptionalContentConfig({ intent: "display" });
    const list = [];
    for (const [id, group] of cfg) list.push({ id, name: group.name || "Unnamed layer", visible: group.visible });
    if (list.length) { State.ocConfig = cfg; State.layers = list; }
  } catch (err) { console.warn("Layers", err); }
}

// Size at 100% of what fills the screen: one page, or the two-page spread holding it
async function spreadSize(pageNum) {
  const nums = isTwoUp() ? [spreadStart(pageNum), spreadStart(pageNum) + 1].filter(n => n <= State.pdf.numPages) : [pageNum];
  let w = 0, h = 0;
  for (const n of nums) {
    const info = await getPageInfo(n);
    const pw = State.viewRotation % 180 ? info.h : info.w, ph = State.viewRotation % 180 ? info.w : info.h;
    w += pw; h = Math.max(h, ph);
  }
  return { w: w + 14 * (nums.length - 1), h };
}
async function fitWidthZoom(pageNum = State.currentPage) {
  const v = document.getElementById("viewer");
  if (!State.pdf || !v) return 1;
  const { w } = await spreadSize(pageNum);
  return clamp(Math.floor(((v.clientWidth - 48) / w) * 100) / 100, 0.25, 4);
}
async function fitPageZoom(pageNum = State.currentPage) {
  const v = document.getElementById("viewer");
  if (!State.pdf || !v) return 1;
  const { w, h } = await spreadSize(pageNum);
  return clamp(Math.floor(Math.min((v.clientWidth - 48) / w, (v.clientHeight - 40) / h) * 100) / 100, 0.25, 4);
}

// Reload pdf.js after the PDF bytes changed (page operations, undo)
async function replaceBytes(bytes) {
  const pdf = await openPdfJs(bytes);
  try { await State.pdf?.destroy(); } catch {}
  State.pdf = pdf; State.pdfBytes = bytes;
  State.docVersion++;
  State.textCache = {}; State.search = null; searchSeq++; updateSearchCount();
  thumbCache.clear();
  await loadLayers();
  await loadOutline();
  State.currentPage = clamp(State.currentPage, 1, pdf.numPages);
}

// =====================================================================
// Undo / redo (markups, and page changes too)
// =====================================================================
const history = { undo: [], redo: [] };
function stateSnapshot() {
  return { json: JSON.stringify({ annotations: State.annotations, comments: State.comments, nextIssueNumber: State.nextIssueNumber, pageScales: State.pageScales }), bytes: State.pdfBytes, page: State.currentPage };
}
function snapshot() {
  history.undo.push(stateSnapshot());
  if (history.undo.length > 50) history.undo.shift();
  history.redo = [];
}
window.snapshot = snapshot;
async function restore(s) {
  const o = JSON.parse(s.json);
  if (s.bytes !== State.pdfBytes) await replaceBytes(s.bytes);
  State.annotations = o.annotations; State.comments = o.comments; State.nextIssueNumber = o.nextIssueNumber; State.pageScales = o.pageScales || {};
  if (State.selectedAnnotationId && !State.annotations[State.selectedAnnotationId]) { State.selectedAnnotationId = null; UI.closePropertiesIfAnnotation(); }
  State.editingId = null;
  markDirty();
  await renderPage(clamp(s.page || State.currentPage, 1, State.pdf.numPages));
  UI.renderSidebar(); UI.refreshProperties();
}
window.undo = async () => {
  if (State.editingId) stopEditing();
  if (!history.undo.length) { toast("Nothing to undo"); return; }
  history.redo.push(stateSnapshot());
  await restore(history.undo.pop());
};
window.redo = async () => {
  if (!history.redo.length) { toast("Nothing to redo"); return; }
  history.undo.push(stateSnapshot());
  await restore(history.redo.pop());
};

// =====================================================================
// Page operations
// =====================================================================
async function withPdfLib(fn) {
  if (State.encrypted) throw new Error("This PDF is password protected, so pages can't be changed. Save an unlocked copy first.");
  const doc = await window.PDFLib.PDFDocument.load(State.pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  const result = await fn(doc, window.PDFLib);
  const bytes = await doc.save({ useObjectStreams: true });
  await replaceBytes(bytes);
  markDirty();
  return result;
}

// Move markups when pages are removed, inserted or reordered. map(oldPage) → newPage or 0 to drop.
function remapPages(map) {
  for (const [id, a] of Object.entries(State.annotations)) {
    const np = map(a.pageNumber);
    if (!np) { delete State.annotations[id]; for (const [cid, c] of Object.entries(State.comments)) if (c.annotationId === id) delete State.comments[cid]; }
    else a.pageNumber = np;
  }
  const scales = {};
  for (const [p, r] of Object.entries(State.pageScales)) { const np = map(+p); if (np) scales[np] = r; }
  State.pageScales = scales;
  State.bookmarks = State.bookmarks.map(b => ({ ...b, page: map(b.page) })).filter(b => b.page);
  saveBookmarks(); saveScales();
  if (State.selectedAnnotationId && !State.annotations[State.selectedAnnotationId]) State.selectedAnnotationId = null;
}

// Apply a point transform to every coordinate of a markup (used after rotate and crop)
function mapAnnPoints(a, f, dRot = 0) {
  const pt = (x, y) => f(x, y);
  const box = (x, y, w, h) => {
    const p = pt(x, y), q = pt(x + w, y + h);
    return { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(q.x - p.x), h: Math.abs(q.y - p.y) };
  };
  if (a.quads) a.quads = a.quads.map(q => { const b = box(q.x, q.y, q.width, q.height); return { x: b.x, y: b.y, width: b.w, height: b.h }; });
  if (a.points) a.points = a.points.map(p => pt(p.x, p.y));
  if (a.kind === "callout" || a.kind === "movetext") {
    const b = box(a.bx, a.by, a.bw, a.bh); a.bx = b.x; a.by = b.y; a.bw = b.w; a.bh = b.h;
    const t = pt(a.x, a.y); a.x = t.x; a.y = t.y; return;
  }
  if (typeof a.x2 === "number") { const p = pt(a.x, a.y), q = pt(a.x2, a.y2); a.x = p.x; a.y = p.y; a.x2 = q.x; a.y2 = q.y; return; }
  if (a.kind === "stamp") {
    const c = pt(a.x + a.width / 2, a.y + a.height / 2);
    a.x = c.x - a.width / 2; a.y = c.y - a.height / 2; a.rotation = ((a.rotation || 0) + dRot) % 360;
    return;
  }
  if (a.kind === "symbol") { const p = pt(a.x, a.y); a.x = p.x; a.y = p.y; a.rotation = ((a.rotation || 0) + dRot) % 360; return; }
  if (a.kind === "sticky") { const p = pt(a.x + 10, a.y + 10); a.x = p.x - 10; a.y = p.y - 10; return; }
  if (a.kind === "text" && dRot % 180) { // keep text readable: re-centre the box
    const c = pt(a.x + a.width / 2, a.y + a.height / 2); a.x = c.x - a.width / 2; a.y = c.y - a.height / 2; return;
  }
  if (typeof a.width === "number" && !a.points && !a.quads) { const b = box(a.x, a.y, a.width, a.height); a.x = b.x; a.y = b.y; a.width = b.w; a.height = b.h; }
}

async function transformPageMarkups(pageNum, before, dRot) {
  const after = await getPageInfo(pageNum);
  const Ti = invertTransform(before.transform);
  const f = (x, y) => { const p = applyT(Ti, x, y); return applyT(after.transform, p.x, p.y); };
  for (const a of annotationsForPage(pageNum)) mapAnnPoints(a, f, dRot);
}

window.rotatePageRight = () => rotatePageAt(State.currentPage, 90);
window.rotatePageLeft = () => rotatePageAt(State.currentPage, -90);
async function rotatePageAt(pageNum, deg) {
  if (!State.pdfBytes) return;
  try {
    snapshot();
    const before = await getPageInfo(pageNum);
    await withPdfLib(async (doc) => {
      const page = doc.getPage(pageNum - 1);
      page.setRotation(window.PDFLib.degrees(((page.getRotation().angle || 0) + deg + 360) % 360));
    });
    await transformPageMarkups(pageNum, before, (deg + 360) % 360);
    await renderPage(State.currentPage); UI.renderSidebar();
    toast(`Page ${pageNum} rotated`);
  } catch (err) { history.undo.pop(); console.error(err); toast("Rotate failed: " + err.message); }
}
window.rotatePageAt = rotatePageAt;

window.deletePage = () => deletePageAt(State.currentPage);
async function deletePageAt(pageNum) {
  if (!State.pdf) return;
  if (State.pdf.numPages <= 1) { toast("A PDF needs at least one page"); return; }
  const count = annotationsForPage(pageNum).length;
  if (!confirm(`Delete page ${pageNum} of ${State.pdf.numPages}?` + (count ? ` Its ${count} markup${count > 1 ? "s" : ""} will be deleted too.` : ""))) return;
  try {
    snapshot();
    await withPdfLib(async (doc) => doc.removePage(pageNum - 1));
    remapPages(p => p === pageNum ? 0 : p > pageNum ? p - 1 : p);
    if (State.currentPage > pageNum) State.currentPage--;
    State.currentPage = clamp(State.currentPage, 1, State.pdf.numPages);
    await renderPage(State.currentPage); UI.renderSidebar();
    toast(`Page ${pageNum} deleted`);
  } catch (err) { history.undo.pop(); console.error(err); toast("Delete failed: " + err.message); }
}
window.deletePageAt = deletePageAt;

function parsePageRange(str, max) {
  str = String(str || "").trim().toLowerCase();
  if (!str || str === "all") return Array.from({ length: max }, (_, i) => i + 1);
  const pages = [];
  for (const part of str.split(",")) {
    const t = part.trim(); if (!t) continue;
    const m = t.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const a = +m[1], b = +m[2];
      if (a < 1 || b < 1 || a > max || b > max) throw new Error("Page range out of bounds: " + t);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) pages.push(i);
    } else if (/^\d+$/.test(t)) { const n = +t; if (n < 1 || n > max) throw new Error("No page " + t); pages.push(n); }
    else throw new Error("Can't read the page range: " + t);
  }
  return [...new Set(pages)].sort((a, b) => a - b);
}
window.parsePageRange = parsePageRange;

const baseName = () => (State.fileName || "document").replace(/\.pdf$/i, "");

window.showExtractDialog = () => {
  if (!State.pdf) return;
  showModal(`<h3>Extract pages</h3><p>Save the chosen pages, with their markups, as a new PDF.</p><input type="text" id="extractRange" placeholder="e.g. 1-3, 5, 7-9" value="${State.currentPage}" /><div class="examples"><code>1-3</code> pages 1 to 3 · <code>5</code> page 5 · <code>1-3, 5</code> several ranges · <code>all</code> every page</div><div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="extractPages(document.getElementById('extractRange').value)">Extract and save</button></div>`);
  setTimeout(() => document.getElementById("extractRange")?.select(), 50);
};
async function extractPages(rangeStr) {
  try {
    const pages = parsePageRange(rangeStr, State.pdf.numPages);
    closeModal();
    setStatus("Extracting " + pages.length + " pages…");
    const { PDFDocument } = window.PDFLib;
    const src = await PDFDocument.load(await buildOutputPdf(), { ignoreEncryption: true });
    const out = await PDFDocument.create();
    for (const p of await out.copyPages(src, pages.map(p => p - 1))) out.addPage(p);
    await saveBytesAs(await out.save({ useObjectStreams: true }), baseName() + "-pages-" + rangeStr.replace(/[^\d,-]+/g, "").replace(/,/g, "_") + ".pdf");
  } catch (err) { console.error(err); toast("Extract failed: " + err.message); }
}
window.extractPages = extractPages;

window.showInsertDialog = () => {
  if (!State.pdf) return;
  showModal(`<h3>Insert pages from another PDF</h3><input type="file" id="insertFile" accept="application/pdf,.pdf" style="width:100%;padding:6px;" /><label>Where</label><select id="insertPos"><option value="after">After page ${State.currentPage}</option><option value="before">Before page ${State.currentPage}</option><option value="beginning">At the beginning</option><option value="end">At the end</option></select><div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="insertPages()">Insert</button></div>`);
};
async function insertPages() {
  const file = document.getElementById("insertFile").files[0];
  const pos = document.getElementById("insertPos").value;
  if (!file) { toast("Choose a PDF first"); return; }
  closeModal();
  try {
    const { PDFDocument } = window.PDFLib;
    const src = await PDFDocument.load(new Uint8Array(await file.arrayBuffer()), { ignoreEncryption: true });
    const at = pos === "after" ? State.currentPage : pos === "before" ? State.currentPage - 1 : pos === "beginning" ? 0 : State.pdf.numPages;
    const n = src.getPageCount();
    snapshot();
    await withPdfLib(async (doc) => {
      const copied = await doc.copyPages(src, src.getPageIndices());
      copied.forEach((p, i) => doc.insertPage(at + i, p));
    });
    remapPages(p => p > at ? p + n : p);
    if (State.currentPage > at) State.currentPage += n;
    await renderPage(State.currentPage); UI.renderSidebar();
    toast(`Inserted ${n} page${n > 1 ? "s" : ""}`);
  } catch (err) { console.error(err); toast("Insert failed: " + err.message); }
}
window.insertPages = insertPages;

window.showMoveDialog = () => {
  if (!State.pdf) return;
  showModal(`<h3>Move page ${State.currentPage}</h3><label>New position (1 to ${State.pdf.numPages})</label><input type="number" id="moveTo" min="1" max="${State.pdf.numPages}" value="${State.currentPage}" /><div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="movePage()">Move</button></div>`);
};
async function movePage(fromArg, toArg) {
  const from = fromArg || State.currentPage;
  const to = toArg || parseInt(document.getElementById("moveTo")?.value, 10);
  closeModal();
  if (!(to >= 1 && to <= State.pdf.numPages)) { toast("That position doesn't exist"); return; }
  if (to === from) return;
  try {
    snapshot();
    await withPdfLib(async (doc) => {
      const [copied] = await doc.copyPages(doc, [from - 1]);
      doc.removePage(from - 1);
      doc.insertPage(to - 1, copied);
    });
    remapPages(p => p === from ? to : (from < to && p > from && p <= to) ? p - 1 : (from > to && p >= to && p < from) ? p + 1 : p);
    State.currentPage = to;
    await renderPage(to); UI.renderSidebar();
    toast(`Moved page ${from} to ${to}`);
  } catch (err) { console.error(err); toast("Move failed: " + err.message); }
}
window.movePage = movePage;

window.showSplitDialog = () => {
  if (!State.pdf) return;
  showModal(`<h3>Split PDF</h3><p>Each part is saved as its own PDF, with markups, into a folder you choose.</p><label>Split by</label><select id="splitMode" onchange="document.getElementById('splitSizeRow').style.display=this.value==='size'?'block':'none';document.getElementById('splitRangeRow').style.display=this.value==='ranges'?'block':'none'"><option value="size">Every N pages</option><option value="ranges">Page ranges</option></select><div id="splitSizeRow"><label>Pages per file</label><input type="number" id="splitSize" min="1" value="1" /></div><div id="splitRangeRow" style="display:none"><label>Ranges, one file each</label><input type="text" id="splitRanges" placeholder="1-3, 4-6, 7-9" /></div><div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="splitPdf()">Split</button></div>`);
};
async function splitPdf() {
  const mode = document.getElementById("splitMode")?.value || "size";
  const size = Math.max(1, parseInt(document.getElementById("splitSize")?.value || "1", 10));
  const ranges = document.getElementById("splitRanges")?.value || "";
  closeModal();
  try {
    const { PDFDocument } = window.PDFLib;
    const src = await PDFDocument.load(await buildOutputPdf(), { ignoreEncryption: true });
    const total = src.getPageCount();
    let groups = [];
    if (mode === "size") for (let i = 0; i < total; i += size) groups.push(Array.from({ length: Math.min(size, total - i) }, (_, j) => i + j));
    else groups = ranges.split(",").map(s => s.trim()).filter(Boolean).map(r => parsePageRange(r, total).map(n => n - 1));
    if (!groups.length) { toast("No page ranges given"); return; }
    const files = [];
    for (let i = 0; i < groups.length; i++) {
      const out = await PDFDocument.create();
      for (const p of await out.copyPages(src, groups[i])) out.addPage(p);
      files.push({ name: `${baseName()}-part${i + 1}.pdf`, bytes: await out.save({ useObjectStreams: true }) });
    }
    await saveManyFiles(files, `Split into ${files.length} files`);
  } catch (err) { console.error(err); toast("Split failed: " + err.message); }
}
window.splitPdf = splitPdf;

window.showMergeDialog = () => {
  if (!State.pdf) return;
  showModal(`<h3>Merge PDFs</h3><p>Add pages from other PDFs to this document.</p><input type="file" id="mergeFiles" accept="application/pdf,.pdf" multiple style="width:100%;padding:6px;" /><label>Order</label><select id="mergeOrder"><option value="after">Add after this document</option><option value="before">Add before this document</option></select><div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="mergePdfs()">Merge</button></div>`);
};
async function mergePdfs() {
  const files = [...document.getElementById("mergeFiles").files];
  const order = document.getElementById("mergeOrder").value;
  closeModal();
  if (!files.length) { toast("Choose at least one PDF"); return; }
  try {
    setStatus("Merging " + files.length + " file(s)…");
    const { PDFDocument } = window.PDFLib;
    const others = [];
    for (const f of files) others.push(await PDFDocument.load(new Uint8Array(await f.arrayBuffer()), { ignoreEncryption: true }));
    let added = 0;
    snapshot();
    await withPdfLib(async (doc) => {
      let at = order === "before" ? 0 : doc.getPageCount();
      for (const o of others) {
        const copied = await doc.copyPages(o, o.getPageIndices());
        copied.forEach(p => doc.insertPage(at++, p));
        added += copied.length;
      }
    });
    if (order === "before") { remapPages(p => p + added); State.currentPage += added; }
    await renderPage(State.currentPage); UI.renderSidebar();
    toast(`Added ${added} page${added > 1 ? "s" : ""}`);
  } catch (err) { console.error(err); toast("Merge failed: " + err.message); }
}
window.mergePdfs = mergePdfs;

window.showCropDialog = () => {
  if (!State.pdf) return;
  showModal(`<h3>Crop page ${State.currentPage}</h3><p>Trim the visible area, in points (72 pt = 1 inch = 25.4 mm), as the page appears on screen.</p><div style="display:grid;grid-template-columns:1fr 1fr;gap:0 12px;"><div><label>Top</label><input type="number" id="cropTop" value="0" min="0" /></div><div><label>Bottom</label><input type="number" id="cropBottom" value="0" min="0" /></div><div><label>Left</label><input type="number" id="cropLeft" value="0" min="0" /></div><div><label>Right</label><input type="number" id="cropRight" value="0" min="0" /></div></div><label style="display:flex;gap:6px;align-items:center;font-weight:400"><input type="checkbox" id="cropAll" style="width:auto" /> Apply to every page</label><div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="cropPage()">Crop</button></div>`);
};
async function cropPage() {
  const v = (id) => Math.max(0, parseFloat(document.getElementById(id).value) || 0);
  const t = v("cropTop"), b = v("cropBottom"), l = v("cropLeft"), r = v("cropRight");
  const all = document.getElementById("cropAll").checked;
  closeModal();
  if (!(t || b || l || r)) return;
  try {
    const targets = all ? Array.from({ length: State.pdf.numPages }, (_, i) => i + 1) : [State.currentPage];
    const before = {};
    for (const n of targets) before[n] = await getPageInfo(n);
    for (const n of targets) if (l + r >= before[n].w - 10 || t + b >= before[n].h - 10) throw new Error(`Those margins leave nothing of page ${n}`);
    snapshot();
    await withPdfLib(async (doc) => {
      for (const n of targets) {
        const info = before[n], Ti = invertTransform(info.transform);
        const p = applyT(Ti, l, t), q = applyT(Ti, info.w - r, info.h - b);
        const page = doc.getPage(n - 1);
        const x0 = Math.min(p.x, q.x), y0 = Math.min(p.y, q.y);
        page.setCropBox(x0, y0, Math.abs(q.x - p.x), Math.abs(q.y - p.y));
      }
    });
    for (const n of targets) await transformPageMarkups(n, before[n], 0);
    await renderPage(State.currentPage); UI.renderSidebar();
    toast(all ? "All pages cropped" : `Page ${State.currentPage} cropped`);
  } catch (err) { console.error(err); toast("Crop failed: " + err.message); }
}
window.cropPage = cropPage;

// ---------- Edit tab ----------
window.addWhiteout = async () => {
  if (!State.pdf) return;
  const info = await getPageInfo(State.currentPage);
  addAnnotation(newAnn("rect", State.currentPage, { x: info.w / 2 - 60, y: info.h / 2 - 12, width: 120, height: 24, strokeWidth: 0, fill: "#ffffff", color: "#ffffff", opacity: 1, dash: "solid" }));
  setActiveTool("select");
  toast("Whiteout added. Drag it over what you want to hide, and use the handles to size it.");
};
window.addImage = () => {
  if (!State.pdf) return;
  const input = document.createElement("input");
  input.type = "file"; input.accept = "image/png,image/jpeg";
  input.onchange = async () => {
    const file = input.files[0]; if (!file) return;
    if (!/^image\/(png|jpeg)$/.test(file.type)) { toast("Use a PNG or JPEG image"); return; }
    const src = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file); });
    const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
    const info = await getPageInfo(State.currentPage);
    const s = Math.min((info.w * 0.5) / img.naturalWidth, (info.h * 0.5) / img.naturalHeight, 1);
    const w = img.naturalWidth * s, h = img.naturalHeight * s;
    addAnnotation(newAnn("image", State.currentPage, { x: (info.w - w) / 2, y: (info.h - h) / 2, width: w, height: h, src, opacity: 1 }));
    setActiveTool("select");
    toast("Image added. Drag to place it, use the corner handles to size it.");
  };
  input.click();
};

window.editMetadata = async () => {
  if (!State.pdfBytes) return;
  try {
    const doc = await window.PDFLib.PDFDocument.load(State.pdfBytes, { ignoreEncryption: true, updateMetadata: false });
    const f = (id, label, v) => `<label>${label}</label><input type="text" id="${id}" value="${escHtml(v || "")}" />`;
    showModal(`<h3>Document properties</h3>${f("metaTitle", "Title", doc.getTitle())}${f("metaAuthor", "Author", doc.getAuthor())}${f("metaSubject", "Subject", doc.getSubject())}${f("metaKeywords", "Keywords (comma separated)", doc.getKeywords())}${f("metaCreator", "Creator", doc.getCreator())}${f("metaProducer", "Producer", doc.getProducer())}<div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="saveMetadata()">Apply</button></div>`);
  } catch (err) { console.error(err); toast("Couldn't read properties: " + err.message); }
};
async function saveMetadata() {
  const g = (id) => document.getElementById(id).value;
  const vals = { t: g("metaTitle"), a: g("metaAuthor"), s: g("metaSubject"), k: g("metaKeywords"), c: g("metaCreator"), p: g("metaProducer") };
  closeModal();
  try {
    snapshot();
    await withPdfLib(async (doc) => {
      doc.setTitle(vals.t); doc.setAuthor(vals.a); doc.setSubject(vals.s);
      doc.setKeywords(vals.k.split(",").map(s => s.trim()).filter(Boolean));
      doc.setCreator(vals.c); doc.setProducer(vals.p); doc.setModificationDate(new Date());
    });
    toast("Properties updated. Save the PDF to keep them.");
  } catch (err) { console.error(err); toast("Couldn't update properties: " + err.message); }
}
window.saveMetadata = saveMetadata;

// ---------- Security (pdf-lib can't encrypt) ----------
window.showSecurityDialog = () => {
  showModal(`<h3>Password protection</h3><p>Open PDF Writer can open password-protected PDFs, but it can't add a password yet. To protect a saved PDF, use the free qpdf tool:</p><pre style="background:#f3f4f6;padding:8px;border-radius:4px;font-size:12px;white-space:pre-wrap">qpdf --encrypt USER_PASSWORD OWNER_PASSWORD 256 -- input.pdf output.pdf</pre><div class="actions"><button class="primary" onclick="closeModal()">OK</button></div>`);
};
window.removePassword = () => {
  showModal(`<h3>Remove a password</h3><p>To save an unlocked copy of a PDF whose password you know, use qpdf:</p><pre style="background:#f3f4f6;padding:8px;border-radius:4px;font-size:12px;white-space:pre-wrap">qpdf --password=PASSWORD --decrypt input.pdf output.pdf</pre><div class="actions"><button class="primary" onclick="closeModal()">OK</button></div>`);
};

// =====================================================================
// Export and print (always include the markups)
// =====================================================================
async function renderedPages(scale, each) {
  const bytes = await buildOutputPdf();
  const pdf = await openPdfJs(bytes);
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS }).promise;
      await each(canvas, i, pdf.numPages);
      setStatus(`Preparing page ${i} of ${pdf.numPages}…`);
    }
  } finally { pdf.destroy(); }
}

window.exportAsImages = async () => {
  if (!State.pdf) return;
  try {
    const files = [];
    await renderedPages(2, async (canvas, i) => {
      const blob = await new Promise(r => canvas.toBlob(r, "image/png"));
      files.push({ name: `${baseName()}-page${i}.png`, bytes: new Uint8Array(await blob.arrayBuffer()) });
    });
    await saveManyFiles(files, `Exported ${files.length} PNG file${files.length > 1 ? "s" : ""}`);
  } catch (err) { console.error(err); toast("Export failed: " + err.message); }
};
window.exportAsSinglePages = async () => {
  if (!State.pdf) return;
  try {
    const { PDFDocument } = window.PDFLib;
    const src = await PDFDocument.load(await buildOutputPdf(), { ignoreEncryption: true });
    const files = [];
    for (let i = 0; i < src.getPageCount(); i++) {
      const out = await PDFDocument.create();
      const [p] = await out.copyPages(src, [i]); out.addPage(p);
      files.push({ name: `${baseName()}-page${i + 1}.pdf`, bytes: await out.save({ useObjectStreams: true }) });
    }
    await saveManyFiles(files, `Exported ${files.length} single-page PDFs`);
  } catch (err) { console.error(err); toast("Export failed: " + err.message); }
};

window.printPdf = async () => {
  if (!State.pdf) return;
  try {
    let area = document.getElementById("printArea");
    if (!area) { area = document.createElement("div"); area.id = "printArea"; document.body.appendChild(area); }
    area.replaceChildren();
    await renderedPages(2, async (canvas) => {
      const img = new Image(); img.src = canvas.toDataURL("image/png");
      area.appendChild(img);
    });
    await Promise.all([...area.images].map(im => im.decode().catch(() => {})));
    setStatus("Ready");
    window.print();
    setTimeout(() => area.replaceChildren(), 1000);
  } catch (err) { console.error(err); toast("Print failed: " + err.message); }
};

// =====================================================================
// Saving files
// =====================================================================
function downloadBytes(bytes, filename, type = "application/pdf") {
  const blob = new Blob([bytes], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
window.downloadBytes = downloadBytes;

async function saveBytesAs(bytes, name) {
  if (window.electronAPI?.electronSavePdf) {
    const saved = await window.electronAPI.electronSavePdf(bytes, name, State.filePath);
    if (saved && saved.error) { toast("Not saved: " + saved.error, 7000); return null; }
    if (saved) toast("Saved " + saved); else toast("Not saved");
    return saved;
  }
  downloadBytes(bytes, name); toast("Downloaded " + name);
  return name;
}
async function saveManyFiles(files, done) {
  if (window.electronAPI?.saveFiles) {
    const res = await window.electronAPI.saveFiles(files.map(f => ({ name: f.name, bytes: f.bytes })), State.filePath);
    if (res && res.folder) toast(`${done} in ${res.folder}`, 4000); else toast("Not saved");
    return;
  }
  for (const f of files) { downloadBytes(f.bytes, f.name, f.name.endsWith(".png") ? "image/png" : "application/pdf"); await new Promise(r => setTimeout(r, 250)); }
  toast(done);
}
function saveTextFile(text, name, type) {
  const bytes = new TextEncoder().encode(text);
  if (window.electronAPI?.electronSavePdf) return saveBytesAs(bytes, name);
  downloadBytes(bytes, name, type); toast("Downloaded " + name);
}
window.saveTextFile = saveTextFile;

// =====================================================================
// Find in document
// =====================================================================
let searchSeq = 0;

function openSearch() {
  const bar = document.getElementById("searchBar");
  if (!bar) return;
  bar.style.display = "flex";
  const inp = document.getElementById("searchInput");
  inp.focus(); inp.select();
  if (inp.value) runSearch();
}
window.openSearch = openSearch;

function closeSearch() {
  const bar = document.getElementById("searchBar");
  if (bar) bar.style.display = "none";
  const inp = document.getElementById("searchInput");
  if (inp) inp.value = "";
  State.search = null; searchSeq++;
  updateSearchCount();
  document.querySelectorAll(".search-layer").forEach(l => l.remove());
}
window.closeSearch = closeSearch;

async function getTextItems(p) {
  if (State.textCache[p]) return State.textCache[p];
  const page = await State.pdf.getPage(p);
  const tc = await page.getTextContent();
  State.textCache[p] = tc.items;
  return tc.items;
}
window.getTextItems = getTextItems;

async function runSearch() {
  if (!State.pdf) return;
  const q = document.getElementById("searchInput").value;
  const cs = document.getElementById("searchCase").checked;
  const seq = ++searchSeq;
  if (!q.trim()) { State.search = null; updateSearchCount(); document.querySelectorAll(".search-layer").forEach(l => l.remove()); return; }
  const needle = cs ? q : q.toLowerCase();
  const matches = [];
  for (let p = 1; p <= State.pdf.numPages; p++) {
    const items = await getTextItems(p);
    if (seq !== searchSeq) return; // a newer search started
    items.forEach((it, idx) => {
      if (!it.str) return;
      const hay = cs ? it.str : it.str.toLowerCase();
      for (let pos = 0; ;) {
        const i = hay.indexOf(needle, pos);
        if (i === -1) break;
        matches.push({ page: p, itemIndex: idx, start: i, len: q.length });
        pos = i + Math.max(1, needle.length);
      }
    });
  }
  State.search = { query: q, caseSensitive: cs, matches, current: -1 };
  updateSearchCount();
  if (matches.length) {
    // start at the first match on or after the current page
    const first = matches.findIndex(m => m.page >= State.currentPage);
    State.search.current = (first === -1 ? 0 : first) - 1;
    await gotoMatch(1);
  } else {
    toast(`No matches for "${q}"`);
    document.querySelectorAll(".search-layer").forEach(l => l.remove());
  }
}
window.runSearch = runSearch;

function updateSearchCount() {
  const el = document.getElementById("searchCount");
  if (!el) return;
  const S = State.search;
  el.textContent = S && S.matches.length ? (S.current + 1) + " / " + S.matches.length : "0 / 0";
}

async function gotoMatch(delta) {
  const S = State.search;
  if (!S || !S.matches.length) return;
  const N = S.matches.length;
  S.current = ((S.current + delta) % N + N) % N;
  const m = S.matches[S.current];
  if (m.page !== State.currentPage || !slots.has(m.page)) { await goToPage(m.page); UI.renderSidebarIfList(); }
  await drawPage(m.page);
  await refreshSearchHighlights();
  const el = document.querySelector(".search-hl.current");
  if (el) el.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
  updateSearchCount();
}
window.gotoMatch = gotoMatch;

// Redraw the search highlights on every drawn page
async function refreshSearchHighlights() {
  for (const container of document.querySelectorAll(".page-container")) {
    const p = +container.dataset.pageNum;
    renderSearchHighlights(container, p, (await State.pdf.getPage(p)).getViewport({ scale: State.zoom }));
  }
}

// Highlights are placed in the (unrotated) page container, so they follow view rotation
function renderSearchHighlights(container, pageNum, viewport) {
  container.querySelector(".search-layer")?.remove();
  const S = State.search;
  if (!S || !S.query || !State.textCache[pageNum]) return;
  const items = State.textCache[pageNum];
  const layer = document.createElement("div");
  layer.className = "search-layer";
  S.matches.forEach((m, k) => {
    if (m.page !== pageNum) return;
    const it = items[m.itemIndex]; if (!it) return;
    const tx = pdfjsLib.Util.transform(viewport.transform, it.transform);
    const fh = Math.hypot(tx[2], tx[3]) || 10;
    const ang = Math.atan2(tx[1], tx[0]);
    const w = (it.width || 0) * viewport.scale;
    const n = Math.max(it.str.length, 1);
    const div = document.createElement("div");
    div.className = "search-hl" + (k === S.current ? " current" : "");
    div.dataset.mi = k;
    const along = (m.start / n) * w;
    div.style.cssText = `left:${tx[4]}px;top:${tx[5] - fh}px;width:${Math.max((m.len / n) * w, 4)}px;height:${Math.max(fh * 1.2, 8)}px;transform-origin:0 ${fh}px;transform:rotate(${ang}rad) translateX(${along}px);`;
    layer.appendChild(div);
  });
  container.appendChild(layer);
}

// =====================================================================
// Theme, recent files, start screen
// =====================================================================
function toggleDarkMode() {
  State.darkMode = !State.darkMode;
  localStorage.setItem("opdf-dark", State.darkMode ? "1" : "0");
  document.body.classList.toggle("dark", State.darkMode);
  UI.renderRibbon();
}
window.toggleDarkMode = toggleDarkMode;

function pushRecent(name, filePath) {
  if (!filePath) return;
  State.recent = State.recent.filter(r => r.path !== filePath);
  State.recent.unshift({ name, path: filePath, at: Date.now() });
  State.recent = State.recent.slice(0, 10);
  localStorage.setItem("opdf-recent", JSON.stringify(State.recent));
}

const WELCOME_HTML = `
  <div class="welcome-overlay" id="welcomeOverlay">
    <div class="welcome-card">
      <div class="logo">PDF</div>
      <h2>Open PDF Writer Pro</h2>
      <p>An open-source PDF editor and drawing markup tool for engineers: annotate, measure to scale, review and organise pages.</p>
      <button class="open-btn" onclick="UI.openPdf()">Open a PDF</button>
      <div class="hint">…or drag and drop a PDF file here</div>
      <div class="features">
        <div>Measure length, area, perimeter, angle to scale</div>
        <div>Calibrate the scale from a known dimension</div>
        <div>Structural symbols: supports, loads, moments</div>
        <div>Review clouds with issue numbers and a review list</div>
        <div>Callouts, text, stamps, highlights, shapes</div>
        <div>Markups list with CSV export</div>
        <div>Page tools: rotate, extract, insert, split, merge, crop</div>
        <div>Forms, export to images, print with markups</div>
      </div>
      <div id="welcomeRecent" style="display:none;"></div>
    </div>
  </div>`;

function renderEmptyState() {
  const vc = document.getElementById("viewerContent");
  if (!vc || State.pdf) return;
  if (!document.getElementById("welcomeOverlay")) vc.innerHTML = WELCOME_HTML;
  renderWelcomeRecent();
}

function renderWelcomeRecent() {
  const box = document.getElementById("welcomeRecent");
  if (!box) return;
  const canOpen = !!window.electronAPI?.openRecent;
  if (!canOpen || !State.recent.length) { box.style.display = "none"; return; }
  box.style.display = "block";
  box.innerHTML = `<div class="wr-title">Recent files</div>` + State.recent.map((r, i) =>
    `<div class="wr-item" onclick="openRecentFile(${i})" title="${escHtml(r.path)}">📄 <span>${escHtml(r.name)}</span><em>${new Date(r.at).toLocaleDateString()}</em></div>`).join("");
}

async function openRecentFile(i) {
  const r = State.recent[i]; if (!r || !window.electronAPI?.openRecent) return;
  const res = await window.electronAPI.openRecent(r.path);
  if (res && res.bytes) await loadPdfBytes(res.bytes, res.fileName, res.filePath);
  else {
    toast("Couldn't open it. The file may have been moved or deleted.");
    State.recent = State.recent.filter(x => x.path !== r.path);
    localStorage.setItem("opdf-recent", JSON.stringify(State.recent));
    renderWelcomeRecent();
  }
}
window.openRecentFile = openRecentFile;

function showRecentModal() {
  if (!State.recent.length) { toast("No recent files yet. Open a PDF to start the list."); return; }
  showModal(`<h3>Recent files</h3>` +
    State.recent.map((r, i) => `<div class="recent-row"><span onclick="closeModal();openRecentFile(${i})" style="cursor:pointer;flex:1;">📄 <strong>${escHtml(r.name)}</strong><br><span style="font-size:10px;color:#9ca3af;">${escHtml(r.path)}</span></span><span style="font-size:10px;color:#9ca3af;white-space:nowrap;">${new Date(r.at).toLocaleDateString()}</span></div>`).join("") +
    `<div class="actions"><button onclick="clearRecent();closeModal()">Clear list</button><button class="primary" onclick="closeModal()">Close</button></div>`);
}
window.showRecentModal = showRecentModal;

function clearRecent() {
  State.recent = [];
  localStorage.setItem("opdf-recent", "[]");
  renderWelcomeRecent();
  toast("Recent list cleared");
}
window.clearRecent = clearRecent;

// =====================================================================
// Per-file settings kept on this computer
// =====================================================================
function saveBookmarks() { if (fileKey()) localStorage.setItem("opdf-bookmarks:" + fileKey(), JSON.stringify(State.bookmarks)); }
function saveScales() { if (fileKey()) localStorage.setItem("opdf-scales:" + fileKey(), JSON.stringify(State.pageScales)); }

// =====================================================================
// Sidebar: page thumbnails
// =====================================================================
const thumbCache = new Map(); // docVersion:page -> data URL
let thumbObserver = null;

function renderThumbnails() {
  if (!State.pdf) return '<p class="side-empty">Open a PDF to see its pages.</p>';
  let html = "";
  for (let i = 1; i <= State.pdf.numPages; i++) {
    const marks = annotationsForPage(i).length;
    html += `<div class="thumb ${i === State.currentPage ? "active" : ""}" data-page="${i}" onclick="goToPage(${i})">
      <div class="thumb-canvas" id="thumb-${i}" data-page="${i}">Page ${i}</div>
      <div class="thumb-num">${i}${marks ? ` · <span title="Markups on this page">${marks} ✎</span>` : ""}</div>
      <div class="thumb-actions"><button onclick="event.stopPropagation();rotatePageAt(${i},90)" title="Rotate page">↻</button><button onclick="event.stopPropagation();deletePageAt(${i})" title="Delete page">🗑</button></div>
    </div>`;
  }
  return html;
}

function attachThumbObserver() {
  thumbObserver?.disconnect();
  if (!State.pdf) return;
  const root = document.getElementById("sidebarContent");
  thumbObserver = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) { thumbObserver.unobserve(en.target); drawThumb(en.target); }
  }, { root, rootMargin: "300px" });
  root.querySelectorAll(".thumb-canvas").forEach(el => thumbObserver.observe(el));
}

async function drawThumb(el) {
  const i = Number(el.dataset.page), key = State.docVersion + ":" + i, ver = State.docVersion;
  let url = thumbCache.get(key);
  if (!url) {
    try {
      const page = await State.pdf.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: 240 / Math.max(base.width, base.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      const params = { canvasContext: ctx, viewport: vp };
      if (State.ocConfig) params.optionalContentConfigPromise = Promise.resolve(State.ocConfig);
      await page.render(params).promise;
      url = canvas.toDataURL("image/png");
      if (ver !== State.docVersion) return;
      thumbCache.set(key, url);
    } catch (err) { console.warn("Thumbnail", i, err); return; }
  }
  if (!el.isConnected) return;
  const img = new Image(); img.src = url; img.alt = "Page " + i;
  el.replaceChildren(img);
}

// =====================================================================
// Sidebar: comments, markups, bookmarks, layers
// =====================================================================
const commentsOf = (id) => Object.values(State.comments).filter(c => c.annotationId === id).sort((x, y) => x.createdAt.localeCompare(y.createdAt));

function annSummary(a) {
  if (MEASURE_KINDS.has(a.kind)) { const m = measureOf(a); return m.label + (m.detail ? " · " + m.detail : ""); }
  if (a.kind === "cloud_review") return a.body || "(no comment yet)";
  if (a.kind === "text" || a.kind === "callout") return a.text || "(empty)";
  if (a.kind === "stamp") return a.text + (a.sub ? " · " + a.sub : "");
  if (a.kind === "symbol") return (G.SYMBOLS[a.sym] || "Symbol") + (a.label ? " · " + a.label : "");
  if (a.kind === "udl") return a.label || "";
  if (a.kind === "symbol" && a.sym === "revision") return "Revision " + (a.label || "") + (a.body ? " · " + a.body : "");
  if (["rebar", "section", "dimq", "movetext", "textsize", "opening", "deletebox", "stirrup"].includes(a.kind)) return a.label || "";
  if (a.kind === "sticky") return a.body || "(empty note)";
  if (a.kind.startsWith("form_")) return a.name || "";
  return a.body || "";
}

function renderCommentsList() {
  const anns = Object.values(State.annotations).filter(a =>
    a.kind === "cloud_review" || a.kind === "sticky" || a.body || commentsOf(a.id).length
  ).sort((a, b) => {
    const ra = a.kind === "cloud_review", rb = b.kind === "cloud_review";
    if (ra !== rb) return ra ? -1 : 1;
    if (ra) return (a.issueNumber || 0) - (b.issueNumber || 0);
    return a.pageNumber - b.pageNumber || a.createdAt.localeCompare(b.createdAt);
  });
  let html = `<label class="side-label">Your name</label><input type="text" id="authorInput" value="${escHtml(State.author)}" class="side-input" placeholder="Your name" />`;
  const reviewCount = anns.filter(a => a.kind === "cloud_review").length;
  if (reviewCount) html += `<div class="side-heading">Design review: ${reviewCount} issue${reviewCount > 1 ? "s" : ""} <a href="#" onclick="showReviewList();return false;">List</a></div>`;
  if (!anns.length) return html + '<p class="side-empty">No comments yet. Add a sticky note or a review cloud, or select any markup and add a note.</p>';
  for (const a of anns) {
    const comments = commentsOf(a.id);
    const latest = comments[comments.length - 1];
    const isReview = a.kind === "cloud_review";
    const badge = isReview
      ? `<span class="status" style="background:${REVIEW_STATUS_COLORS[a.reviewStatus] || "#ea580c"};color:#fff;">${escHtml(a.reviewStatus || "open")}</span>`
      : (latest?.status && latest.status !== "none" ? `<span class="status ${escHtml(latest.status)}">${escHtml(latest.status)}</span>` : "");
    const title = isReview ? `#${a.issueNumber} · p.${a.pageNumber}` : `p.${a.pageNumber} · ${KIND_LABELS[a.kind] || a.kind}`;
    const body = isReview ? (a.body || "(no comment yet)") : (a.body || comments[0]?.body || "(no text)");
    html += `<div class="comment-item list-item ${State.selectedAnnotationId === a.id ? "selected" : ""}" data-ann="${a.id}" onclick="UI.jumpTo('${a.id}')"><div class="head"><span class="author">${escHtml(a.author)}</span>${badge}</div><div class="body"><strong>${title}</strong>: ${escHtml(body)}</div>${comments.length ? `<div class="replies">${comments.length} repl${comments.length > 1 ? "ies" : "y"}</div>` : ""}</div>`;
  }
  return html;
}

const MARKUP_FILTERS = {
  all: () => true,
  measure: (a) => MEASURE_KINDS.has(a.kind),
  review: (a) => ["cloud_review", "stamp", "movetext", "textsize", "dimq", "opening", "deletebox"].includes(a.kind) || (a.kind === "symbol" && ["revision", "tick", "cross", "caret", "count"].includes(a.sym)),
  text: (a) => ["text", "callout", "sticky", "highlight", "underline", "strike"].includes(a.kind),
  structural: (a) => ["udl", "rebar", "stirrup", "section"].includes(a.kind) || (a.kind === "symbol" && !["revision", "tick", "cross", "caret", "count"].includes(a.sym)),
  shapes: (a) => ["rect", "ellipse", "cloud", "cloudpoly", "line", "arrow", "polyline", "polygon", "freehand", "image"].includes(a.kind),
  forms: (a) => a.kind.startsWith("form_"),
};

function filteredMarkups() {
  const f = MARKUP_FILTERS[State.markupFilter.type] || MARKUP_FILTERS.all;
  const q = State.markupFilter.q.trim().toLowerCase();
  return Object.values(State.annotations).filter(f).filter(a => !q || ((KIND_LABELS[a.kind] || a.kind) + " " + annSummary(a) + " " + a.author).toLowerCase().includes(q))
    .sort((a, b) => a.pageNumber - b.pageNumber || a.createdAt.localeCompare(b.createdAt));
}

function renderMarkupsList() {
  const list = filteredMarkups();
  const opts = [["all", "All markups"], ["measure", "Measurements"], ["review", "Review marks and stamps"], ["text", "Text and notes"], ["structural", "Structural marks and rebar"], ["shapes", "Shapes and lines"], ["forms", "Form fields"]];
  let html = `<div class="side-row"><select id="markupFilter" class="side-input">${opts.map(([v, l]) => `<option value="${v}" ${State.markupFilter.type === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <input type="search" id="markupSearch" class="side-input" placeholder="Search markups…" value="${escHtml(State.markupFilter.q)}" />
    <div class="side-heading">${list.length} markup${list.length === 1 ? "" : "s"} <a href="#" onclick="exportMarkupsCsv();return false;">Export CSV</a></div>`;
  if (!Object.keys(State.annotations).length) return html + '<p class="side-empty">Nothing marked up yet. Your markups and measurements will be listed here.</p>';
  if (!list.length) return html + '<p class="side-empty">No markups match.</p>';
  let totals = { len: 0, area: 0, n: 0 };
  for (const a of list) {
    if (a.kind === "dimension" || a.kind === "perimeter") { totals.len += measureOf(a).value; totals.n++; }
    if (a.kind === "area") { totals.area += measureOf(a).value; totals.n++; }
    html += `<div class="markup-item list-item ${State.selectedAnnotationId === a.id ? "selected" : ""}" data-ann="${a.id}" onclick="UI.jumpTo('${a.id}')">
      <span class="swatch" style="background:${escHtml(parseColor(a.color).hex)}"></span>
      <div class="mi-body"><div class="mi-head"><strong>${escHtml(KIND_LABELS[a.kind] || a.kind)}${a.kind === "cloud_review" ? " #" + a.issueNumber : ""}</strong><span>p.${a.pageNumber}</span></div>
      <div class="mi-text">${escHtml(annSummary(a))}</div></div></div>`;
  }
  if (State.markupFilter.type === "measure" && totals.n) {
    html += `<div class="side-total">Total length ${escHtml(G.formatLength(totals.len, State.measureUnit))}${totals.area ? ` · Total area ${escHtml(G.formatArea(totals.area, State.measureUnit))}` : ""}<br><span>Lengths are summed across pages using each page's own scale.</span></div>`;
  }
  return html;
}

function csvCell(v) { return '"' + String(v ?? "").replace(/"/g, '""') + '"'; }
function exportMarkupsCsv() {
  const list = filteredMarkups();
  if (!list.length) { toast("No markups to export"); return; }
  const rows = [["Page", "Type", "Value", "Details", "Text or label", "Scale", "Colour", "Author", "Created"]];
  for (const a of list) {
    const m = MEASURE_KINDS.has(a.kind) ? measureOf(a) : null;
    rows.push([a.pageNumber, (KIND_LABELS[a.kind] || a.kind) + (a.kind === "cloud_review" ? " #" + a.issueNumber : ""), m?.label || "", m?.detail || "",
      m ? "" : annSummary(a), MEASURE_KINDS.has(a.kind) ? scaleText(a.pageNumber) : "", parseColor(a.color).hex, a.author, new Date(a.createdAt).toLocaleString()]);
  }
  saveTextFile("\ufeff" + rows.map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n", baseName() + "-markups.csv", "text/csv");
}
window.exportMarkupsCsv = exportMarkupsCsv;

function renderOutline(items, path = "", depth = 0) {
  let html = "";
  items.forEach((it, i) => {
    const p = path ? path + "." + i : String(i);
    const kids = it.items?.length ? `<div class="ol-kids">${renderOutline(it.items, p, depth + 1)}</div>` : "";
    html += `<details class="ol-item" ${depth < 1 ? "open" : ""}><summary class="${kids ? "" : "leaf"}"><span class="ol-title${it.bold ? " b" : ""}${it.italic ? " i" : ""}" onclick="event.preventDefault();openOutlineItem('${p}')">${escHtml(it.title || "Untitled")}</span></summary>${kids}</details>`;
  });
  return html;
}
function renderBookmarks() {
  if (!State.pdf) return '<p class="side-empty">Open a PDF to see its contents and add bookmarks.</p>';
  let html = State.outline?.length ? `<div class="side-head">Contents</div><div class="outline">${renderOutline(State.outline)}</div><div class="side-head">Your bookmarks</div>` : "";
  html += `<button class="side-btn" onclick="addBookmark()">+ Bookmark page ${State.currentPage}</button>`;
  if (!State.bookmarks.length) return html + '<p class="side-empty">No bookmarks yet. Bookmarks are kept on this computer for this file.</p>';
  for (const b of State.bookmarks) {
    html += `<div class="bookmark-item" onclick="goToPage(${b.page})"><span>🔖</span><span class="bm-label" ondblclick="event.stopPropagation();renameBookmark('${b.id}')" title="Double-click to rename">${escHtml(b.label)}</span><span class="bm-page">p.${b.page}</span><span class="del" onclick="event.stopPropagation();removeBookmark('${b.id}')" title="Remove">×</span></div>`;
  }
  return html;
}
async function addBookmark() {
  if (!State.pdf) return;
  const label = await askText("Add a bookmark", "Name", "Page " + State.currentPage);
  if (label == null) return;
  State.bookmarks.push({ id: makeId(), label: label.trim() || "Page " + State.currentPage, page: State.currentPage });
  State.bookmarks.sort((a, b) => a.page - b.page);
  saveBookmarks(); UI.renderSidebar();
}
window.addBookmark = addBookmark;
async function renameBookmark(id) {
  const b = State.bookmarks.find(x => x.id === id); if (!b) return;
  const label = await askText("Rename bookmark", "Name", b.label);
  if (label == null) return;
  b.label = label.trim() || b.label; saveBookmarks(); UI.renderSidebar();
}
window.renameBookmark = renameBookmark;
function removeBookmark(id) {
  State.bookmarks = State.bookmarks.filter(b => b.id !== id);
  saveBookmarks(); UI.renderSidebar();
}
window.removeBookmark = removeBookmark;

function renderLayers() {
  if (!State.pdf) return '<p class="side-empty">Open a PDF to see its layers.</p>';
  if (!State.layers.length) return '<p class="side-empty">This PDF has no layers. Drawings exported from CAD often have them, one per CAD layer.</p>';
  return `<div class="side-heading">${State.layers.length} layer${State.layers.length > 1 ? "s" : ""} <a href="#" onclick="setAllLayers(true);return false;">Show all</a></div>` +
    State.layers.map((l, i) => `<label class="layer-item"><input type="checkbox" data-layer="${i}" ${l.visible ? "checked" : ""} /> <span>${escHtml(l.name)}</span></label>`).join("") +
    `<p class="side-note">Hiding a layer changes the view, thumbnails, export and print. It doesn't remove anything from the saved PDF.</p>`;
}
function setLayer(i, visible) {
  const l = State.layers[i]; if (!l || !State.ocConfig) return;
  l.visible = visible;
  try { State.ocConfig.setVisibility(l.id, visible); } catch (err) { console.warn(err); }
  thumbCache.clear();
  renderPage(State.currentPage);
}
window.setAllLayers = (v) => { State.layers.forEach((_, i) => setLayer(i, v)); UI.renderSidebar(); };

// =====================================================================
// Design review list and export
// =====================================================================
function getReviewItems() {
  return Object.values(State.annotations).filter(a => a.kind === "cloud_review").sort((a, b) => (a.issueNumber || 0) - (b.issueNumber || 0));
}

const getRevisions = () => symbolsOf("revision").sort((a, b) => (parseInt(a.label, 10) || 0) - (parseInt(b.label, 10) || 0));
function revisionTable() {
  const revs = getRevisions();
  if (!revs.length) return "";
  return `<h4 style="margin:14px 0 6px">Revisions: ${revs.length}</h4><div style="max-height:200px;overflow:auto"><table class="review-table"><thead><tr><th>Rev</th><th>Page</th><th>Author</th><th>What changed</th><th></th></tr></thead><tbody>${revs.map(a => `<tr><td><strong>${escHtml(a.label || "")}</strong></td><td style="text-align:center">${a.pageNumber}</td><td>${escHtml(a.author)}</td><td>${a.body ? escHtml(a.body) : "<em style='color:#9ca3af'>(not described)</em>"}</td><td><button onclick="closeModal();UI.jumpTo('${a.id}')">Go</button></td></tr>`).join("")}</tbody></table></div>`;
}

window.showReviewList = () => {
  const items = getReviewItems();
  if (!items.length && getRevisions().length) {
    showModal(`<h3>Design review list</h3><p>No review clouds yet.</p>${revisionTable()}<div class="actions"><button onclick="exportReviewList('csv')">Export CSV</button><button class="primary" onclick="closeModal()">Close</button></div>`, { wide: true });
    return;
  }
  if (!items.length) {
    showModal(`<h3>Design review list</h3><p>No review clouds yet. Use <strong>Review Cloud</strong> on the Annotate tab to circle an issue on the drawing and write the comment.</p><div class="actions"><button class="primary" onclick="closeModal()">OK</button></div>`);
    return;
  }
  const counts = {};
  for (const a of items) counts[a.reviewStatus || "open"] = (counts[a.reviewStatus || "open"] || 0) + 1;
  const rows = items.map(a => {
    const cmt = [a.body, ...commentsOf(a.id).map(c => c.author + ": " + c.body)].filter(Boolean).map(escHtml).join("<br>");
    return `<tr>
      <td><strong>#${a.issueNumber}</strong></td><td style="text-align:center">${a.pageNumber}</td>
      <td><select onchange="setReviewStatus('${a.id}',this.value,true)">${["open", "accepted", "rejected", "completed"].map(s => `<option ${a.reviewStatus === s ? "selected" : ""}>${s}</option>`).join("")}</select></td>
      <td>${escHtml(a.author)}</td><td>${cmt || "<em style='color:#9ca3af'>(no comment)</em>"}</td>
      <td><button onclick="closeModal();UI.jumpTo('${a.id}')">Go</button></td></tr>`;
  }).join("");
  showModal(`<h3>Design review list: ${items.length} issue${items.length > 1 ? "s" : ""}</h3>
    <p style="margin:0 0 8px">${Object.entries(counts).map(([s, n]) => `<span class="status" style="background:${REVIEW_STATUS_COLORS[s]};color:#fff">${n} ${s}</span>`).join(" ")}</p>
    <div style="max-height:320px;overflow:auto"><table class="review-table"><thead><tr><th>#</th><th>Page</th><th>Status</th><th>Author</th><th>Comment</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>${revisionTable()}
    <div class="actions"><button onclick="exportReviewList('csv')">Export CSV</button><button onclick="exportReviewList('txt')">Export TXT</button><button class="primary" onclick="closeModal()">Close</button></div>`, { wide: true });
};

window.exportReviewList = (format) => {
  const items = getReviewItems(), revs = getRevisions();
  if (!items.length && !revs.length) { toast("No review clouds to export"); return; }
  let content;
  if (format === "csv") {
    const rows = [["Issue #", "Page", "Status", "Author", "Date", "Comment", "Replies"]];
    for (const a of items) rows.push([a.issueNumber, a.pageNumber, a.reviewStatus || "open", a.author, new Date(a.createdAt).toLocaleString(), a.body || "", commentsOf(a.id).map(c => c.author + ": " + c.body).join(" | ")]);
    for (const a of revs) rows.push(["Rev " + (a.label || ""), a.pageNumber, "revision", a.author, new Date(a.createdAt).toLocaleString(), a.body || "", ""]);
    content = "\ufeff" + rows.map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  } else {
    content = `DESIGN REVIEW: ${State.fileName || "document"}\r\nGenerated: ${new Date().toLocaleString()}\r\nIssues: ${items.length}\r\n${"=".repeat(60)}\r\n\r\n`;
    for (const a of items) {
      content += `Issue #${a.issueNumber}, page ${a.pageNumber}, status: ${(a.reviewStatus || "open").toUpperCase()}\r\nBy ${a.author} on ${new Date(a.createdAt).toLocaleString()}\r\nComment: ${a.body || "(none)"}\r\n`;
      for (const c of commentsOf(a.id)) content += `  Reply from ${c.author}: ${c.body}${c.status && c.status !== "none" ? ` [${c.status}]` : ""}\r\n`;
      content += "-".repeat(60) + "\r\n";
    }
    for (const a of revs) content += `Revision ${a.label || ""}, page ${a.pageNumber}, by ${a.author}: ${a.body || "(not described)"}\r\n`;
  }
  saveTextFile(content, baseName() + "-review." + (format === "csv" ? "csv" : "txt"), format === "csv" ? "text/csv" : "text/plain");
};

window.setReviewStatus = (annotationId, status, keepModal) => {
  const a = State.annotations[annotationId];
  if (!a || a.reviewStatus === status) return;
  snapshot();
  a.reviewStatus = status;
  a.color = REVIEW_STATUS_COLORS[status] || a.color;
  markDirty();
  refreshAnnotations(); UI.renderSidebarIfList(); UI.refreshProperties();
  if (!keepModal && document.getElementById("modalOverlay")) closeModal();
  toast(`Issue #${a.issueNumber ?? "?"} marked ${status}`);
};

// =====================================================================
// Ribbons
// =====================================================================
const ico = (i, t, onclick, title) => `<button class="rbtn" onclick="${onclick}" title="${escHtml(title || t)}"><span class="icon">${i}</span><span class="text">${t}</span></button>`;
function toolBtn(tool, icon, label, title) {
  return `<button class="rbtn ${State.activeTool === tool ? "active" : ""}" data-tool="${tool}" title="${escHtml(title || label)}"><span class="icon">${icon}</span><span class="text">${label}</span></button>`;
}
const group = (label, inner, cls = "") => `<div class="ribbon-group ${cls}"><div class="buttons">${inner}</div><span class="label">${label}</span></div>`;

const SWATCHES = ["#ef4444", "#f59e0b", "#10b981", "#3b82f6", "#9333ea", "#1f2937", "#ffffff", "#fbbf24"];
function colorSwatches() {
  return `<div class="color-row">${SWATCHES.map(c => `<div class="color-swatch ${State.toolColor === c ? "active" : ""}" data-color="${c}" style="background:${c}" title="${c}"></div>`).join("")}<input type="color" id="toolColorInput" value="${parseColor(State.toolColor).hex}" title="More colours" /></div>`;
}
function dashSelect(id = "toolDash", value = State.toolDash) {
  return `<select id="${id}" title="Line style">${[["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"], ["dashdot", "Dash dot"]].map(([v, l]) => `<option value="${v}" ${value === v ? "selected" : ""}>${l}</option>`).join("")}</select>`;
}
function styleControls({ font = true, dash = false } = {}) {
  return `<div class="ribbon-group"><div class="buttons style-col">${colorSwatches()}
    <div class="style-row"><label>Width</label><input type="range" min="0.5" max="12" step="0.5" value="${State.toolStrokeWidth}" id="toolWidth" /><span id="toolWidthVal">${State.toolStrokeWidth}</span>
    <label>Opacity</label><input type="range" min="0.1" max="1" step="0.1" value="${State.toolOpacity}" id="toolOpacity" /><span id="toolOpacityVal">${Math.round(State.toolOpacity * 100)}%</span></div>
    <div class="style-row">${font ? `<label>Font</label><input type="number" min="6" max="72" value="${State.toolFontSize}" id="toolFontSize" style="width:48px" /><span>pt</span>` : ""}${dash ? dashSelect() : ""}
    <label class="inline"><input type="checkbox" id="toolFill" ${State.toolFill ? "checked" : ""} /> Fill</label></div>
  </div><span class="label">Style${State.selectedAnnotationId ? " (also changes the selected markup)" : ""}</span></div>`;
}
function viewControls() {
  return group("View", `<div class="style-col">
    <div class="style-row"><button class="mini" onclick="zoomOut()" title="Zoom out (Ctrl −)">−</button><span id="zoomLabel" class="zoom-label">${Math.round(State.zoom * 100)}%</span><button class="mini" onclick="zoomIn()" title="Zoom in (Ctrl +)">+</button><button class="mini" onclick="fitWidth()" title="Fit width">↔</button></div>
    <div class="style-row"><button class="mini" onclick="prevPage()" title="Previous page">‹</button><input type="number" id="pageInput" value="${State.currentPage}" min="1" style="width:44px;text-align:center" onchange="goToPage(this.value)" /><span id="pageCount">/ ${State.pdf ? State.pdf.numPages : 0}</span><button class="mini" onclick="nextPage()" title="Next page">›</button></div></div>`);
}

const STAMP_GROUPS = [["Status", ["approved", "reviewed", "received", "completed", "rejected"]], ["Drawing review", ["aan", "na", "fyi"]], ["Shop drawing review", ["net", "mcn", "rr"]], ["Document", ["draft", "prelim", "final", "forcon", "confidential", "void"]]];
State.stampKey = State.stampKey || "approved";
function stampPicker() {
  return `<div class="style-col"><select id="stampSelect" title="Stamp">${STAMP_GROUPS.map(([g, keys]) => `<optgroup label="${g}">${keys.map(k => `<option value="${k}" ${State.stampKey === k ? "selected" : ""}>${STAMPS[k].text}</option>`).join("")}</optgroup>`).join("")}</select>
    <button class="rbtn wide ${State.activeTool.startsWith("stamp_") ? "active" : ""}" data-tool="stamp_${State.stampKey}" title="Click on the page to place the stamp"><span class="text">Place stamp</span></button></div>`;
}

const colorInput = (id, value, title) => `<input type="color" id="${id}" value="${parseColor(value).hex}" title="${title}" />`;
const options = (list, value) => list.map(([v, l]) => `<option value="${v}" ${String(value) === String(v) ? "selected" : ""}>${l}</option>`).join("");
const WIDTHS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12];
function formatControls() {
  const widths = [...new Set([...WIDTHS, State.toolStrokeWidth])].sort((a, b) => a - b).map(w => [w, w + " pt"]);
  const fills = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map(v => [v, Math.round(v * 100) + "%"]);
  const ends = Object.entries(G.LINE_ENDS);
  return group("Formatting" + (State.selectedAnnotationId ? " (also changes the selected markup)" : ""), `<div class="format-grid">
    <label>Font</label><span><input type="number" min="6" max="72" value="${State.toolFontSize}" id="toolFontSize" title="Font size (pt)" />${colorInput("fmtTextColor", State.toolTextColor || State.toolColor, "Text colour")}<label class="inline" title="Bold text"><input type="checkbox" id="fmtBold" ${State.toolBold ? "checked" : ""} /> <b>Bold</b></label></span>
    <label>Fill</label><span><input type="checkbox" id="toolFill" ${State.toolFill ? "checked" : ""} title="Fill shapes" />${colorInput("fmtFillColor", State.toolFillColor || State.toolColor, "Fill colour")}<select id="fmtFillOpacity" title="Fill opacity">${options(fills, State.toolFillOpacity)}</select></span>
    <label>Line</label><span><select id="fmtWidth" title="Line width">${options(widths, State.toolStrokeWidth)}</select>${colorInput("toolColorInput", State.toolColor, "Line colour")}${dashSelect()}</span>
    <label></label><span><label class="inline" title="Hide the outline of filled shapes, callouts and text boxes"><input type="checkbox" id="fmtNoBorder" ${State.toolNoBorder ? "checked" : ""} /> No border</label></span>
    <label>Ends</label><span><select id="fmtLineStart" title="Line start">${options(ends, State.toolLineStart)}</select><select id="fmtLineEnd" title="Line end">${options(ends, State.toolLineEnd)}</select></span>
  </div>`);
}
function draftGroup() {
  const b = (mode, on, icon, label, title) => `<button class="rbtn${on ? " active" : ""}" aria-pressed="${on}" onclick="toggleDraftMode('${mode}')" title="${title}"><span class="icon">${engIcon(icon)}</span><span class="text">${label}</span></button>`;
  return group("Straight lines and snap", b("ortho", State.lockMode === "ortho", "ortho", "Ortho (F8)", "Only level or upright lines. Hold Shift to do the same for one line")
    + b("polar", State.lockMode === "polar", "polar", "Polar 15° (F10)", "Lines on 15° steps")
    + b("snapDrawing", State.snapDrawing, "snapDrawing", "Snap to drawing", "Snap to line ends, corners and middles in the PDF. Hold Alt to turn off for one point")
    + b("snapMarkups", State.snapMarkups, "snapMarkups", "Snap to markups", "Snap to the ends and corners of your markups"), "compact");
}
const SYMBOL_GROUPS = [["Drawing marks", ["grid", "detail", "level", "north"]], ["Review", ["tick", "cross", "revision", "count", "caret"]], ["Rebar and steel", ["bardot", "bardonut", "weld", "bolts"]], ["Supports and loads", ["pin", "roller", "fixed", "pointload", "moment"]]];
State.symKey = "grid";
function symbolPicker() {
  return `<div class="style-col"><select id="symSelect" title="Symbol">${SYMBOL_GROUPS.map(([g, keys]) => `<optgroup label="${g}">${options(keys.map(k => [k, G.SYMBOLS[k]]), State.symKey)}</optgroup>`).join("")}</select>
    <button class="rbtn wide ${State.activeTool.startsWith("sym_") ? "active" : ""}" data-tool="sym_${State.symKey}" title="Click on the page to place the symbol"><span class="text">Place symbol</span></button></div>`;
}
// Everything for marking up and measuring in one tab
function RIBBON_MARKUP() {
  const eng = (tool, l, t) => toolBtn(tool, engIcon(tool), l, t);
  return group("Select", toolBtn("select", "🖱", "Select", "Select (V)") + toolBtn("eraser", "⌫", "Eraser", "Click a markup to delete it (E)"), "compact")
    + group("Clipboard", ico("✂", "Cut", "cutMarkup()", "Cut the selected markup (Ctrl X)") + ico("⧉", "Copy", "copyMarkup()", "Copy the selected markup (Ctrl C)") + ico("📋", "Paste", "pasteMarkup()", "Paste on the current page (Ctrl V)"), "compact")
    + formatControls()
    + group("Callouts", eng("callout", "Box", "Box callout with an arrow (K)") + eng("callout_ellipse", "Circle", "Circle callout with an arrow") + eng("callout_triangle", "Triangle", "Triangle callout with an arrow")
      + eng("callout_cloud", "Box + cloud", "Box callout with a cloud: drag the cloud, then click where the text goes") + eng("callout_cloud_ellipse", "Circle + cloud", "Circle callout with a cloud: drag the cloud, then click where the text goes") + eng("callout_cloud_triangle", "Triangle + cloud", "Triangle callout with a cloud: drag the cloud, then click where the text goes")
      + eng("callout_poly", "Box + outline", "Box callout with a cloud around any outline") + eng("callout_poly_ellipse", "Circle + outline", "Circle callout with a cloud around any outline") + eng("callout_poly_triangle", "Triangle + outline", "Triangle callout with a cloud around any outline"), "compact icons")
    + group("Draw", toolBtn("line", "╱", "Line", "Line (L)") + toolBtn("polyline", "⌇", "Polyline", "Click points, right-click or double-click to finish") + toolBtn("freehand", "✏️", "Freehand", "Pen (P)")
      + toolBtn("rect", "▭", "Rectangle", "Rectangle (R)") + toolBtn("ellipse", "◯", "Ellipse", "Ellipse (O)") + toolBtn("text", "T", "Text box", "Text box (T)")
      + toolBtn("hlpen", "🖍", "Highlighter", "Highlight freehand, also on scans") + toolBtn("hlbox", engIcon("hlbox"), "Highlight box", "Highlight a rectangle") + toolBtn("polygon", "⬠", "Polygon", "Polygon")
      + toolBtn("cloud", "☁", "Cloud", "Cloud (C)") + toolBtn("cloudpoly", "☁⬠", "Cloud outline", "Cloud around any outline") + toolBtn("arrow", "→", "Arrow", "Arrow (A)"), "compact icons")
    + draftGroup()
    + group("Measure", measureTools(), "compact")
    + scaleGroup()
    + group("Stamps & Symbols", `<div class="style-row">${stampPicker()}${symbolPicker()}</div>`);
}
function RIBBON_HOME() {
  return group("File", ico("📂", "Open", "UI.openPdf()", "Open (Ctrl O)") + ico("💾", "Save", "UI.savePdf()", "Save a copy with markups (Ctrl S)") + ico("🕘", "Recent", "showRecentModal()") + ico("🖼", "Images to PDF", "showImagesToPdfDialog()", "Make a PDF from images") + ico("🔍", "Find", "openSearch()", "Find (Ctrl F)"))
    + group("Sign", ico("✍", "Signature", "showSignatureDialog()", "Draw, type or load your signature and place it"))
    + group("Edit", ico("↶", "Undo", "undo()", "Undo (Ctrl Z)") + ico("↷", "Redo", "redo()", "Redo (Ctrl Y)"))
    + group("Tools", toolBtn("select", "🖱", "Select", "Select (V)") + toolBtn("hand", "✋", "Hand", "Pan (H, or hold the middle button)") + toolBtn("textselect", "𝙸", "Select Text", "Select text with the mouse and copy it (I)") + toolBtn("dimension", "📏", "Measure", "Measure a length (M)") + toolBtn("cloud_review", "☁", "Review Cloud", "Review cloud with an issue number (D)"))
    + viewControls() + styleControls({ dash: true });
}
function RIBBON_ANNOTATE() {
  return group("Text Markup", toolBtn("highlight", "🖍", "Highlight", "Highlight (U)") + toolBtn("underline", "U̲", "Underline", "Underline (W)") + toolBtn("strike", "S̶", "Strike", "Strikethrough (S)"))
    + group("Notes", toolBtn("sticky", "📝", "Sticky Note", "Sticky note (N)") + toolBtn("text", "T", "Text Box", "Text box (T)") + toolBtn("edittext", "✎T", "Edit Text", "Click text on the page to change it") + toolBtn("callout", "↖T", "Callout", "Callout with leader (K)"))
    + group("Design Review", toolBtn("cloud_review", "☁", "Review Cloud", "Cloud with an issue number and comment (D)") + toolBtn("cloud", "☁", "Cloud", "Cloud only (C)") + ico("📋", "Review List", "showReviewList()") + ico("📊", "Export CSV", "exportReviewList('csv')", "Export the review list as CSV"))
    + group("Stamps", stampPicker())
    + styleControls();
}
function RIBBON_DRAW() {
  return group("Tools", toolBtn("select", "🖱", "Select") + toolBtn("eraser", "⌫", "Eraser", "Click a markup to delete it (E)"))
    + group("Shapes", toolBtn("freehand", "✏️", "Pen", "Pen (P)") + toolBtn("line", "╱", "Line", "Line (L)") + toolBtn("arrow", "→", "Arrow", "Arrow (A)") + toolBtn("rect", "▭", "Rectangle", "Rectangle (R)") + toolBtn("ellipse", "◯", "Ellipse", "Ellipse (O)"))
    + group("Multi-point", toolBtn("polyline", "⌇", "Polyline", "Click points, right-click or double-click to finish") + toolBtn("polygon", "⬠", "Polygon") + toolBtn("cloud", "☁", "Cloud") + toolBtn("cloudpoly", "☁⬠", "Cloud Polygon", "Cloud around any outline"))
    + draftGroup()
    + styleControls({ font: false, dash: true });
}
function scaleOptions() {
  const cur = State.pageScales[State.currentPage];
  const known = !cur || G.METRIC_SCALES.includes(cur) || G.IMPERIAL_SCALES.some(s => s.ratio === cur);
  return `<option value="" ${!cur ? "selected" : ""}>Not set (1:1)</option>
    <optgroup label="Metric">${G.METRIC_SCALES.filter(n => n > 1).map(n => `<option value="${n}" ${cur === n ? "selected" : ""}>1:${n}</option>`).join("")}</optgroup>
    <optgroup label="Imperial">${G.IMPERIAL_SCALES.map(s => `<option value="${s.ratio}" ${cur === s.ratio && !G.METRIC_SCALES.includes(cur) ? "selected" : ""}>${escHtml(s.label)}</option>`).join("")}</optgroup>
    ${known ? "" : `<option value="${cur}" selected>${escHtml(G.scaleLabel(cur))}</option>`}
    <option value="custom">Custom…</option>`;
}
function measureTools() {
  return toolBtn("dimension", "📏", "Length", "Length between two points (M)") + toolBtn("perimeter", "〰", "Perimeter", "Length along a path") + toolBtn("area", "▱", "Area", "Area and perimeter of an outline") + toolBtn("angle", "∠", "Angle", "Angle between two lines") + toolBtn("mcircle", "⊙", "Circle", "Radius, diameter and area");
}
function scaleGroup() {
  const units = ["mm", "cm", "m", "ft-in", "ft", "in"].map(u => [u, u]);
  return group(`Scale of page ${State.currentPage}`, `<div class="style-col"><select id="scaleSelect" title="Drawing scale for this page">${scaleOptions()}</select>
        <div class="style-row"><span id="scaleLabel" class="scale-label">${escHtml(scaleText(State.currentPage))}</span></div>
        <div class="style-row"><button class="mini wide" onclick="applyScaleToAll()" title="Use this page's scale on every page">Apply to all pages</button></div></div>`
      + toolBtn("calibrate", "📐", "Calibrate", "Click both ends of a known dimension to set the scale"))
    + group("Units", `<div class="style-col"><select id="unitSelect" title="Units for measurements">${options(units, State.measureUnit)}</select>
        <button class="mini wide" onclick="UI.switchSidebar('markups');State.markupFilter.type='measure';UI.renderSidebar()">Measurements list</button></div>`);
}
function RIBBON_MEASURE() {
  return group("Measure", measureTools())
    + scaleGroup()
    + draftGroup()
    + styleControls({ dash: false });
}
// Small line icons for the engineering tools (16 × 16)
const ENG_ICONS = {
  bar_straight: '<path d="M2 8h12"/><circle cx="2.5" cy="8" r="1.4" fill="currentColor"/><circle cx="13.5" cy="8" r="1.4" fill="currentColor"/>',
  callout: '<rect x="7" y="2" width="7.5" height="5"/><path d="M8 7.5L3 13.5M3 10.8v2.7h2.7"/>',
  callout_ellipse: '<ellipse cx="11" cy="4.5" rx="4" ry="3"/><path d="M8 7.5L3 13.5M3 10.8v2.7h2.7"/>',
  callout_triangle: '<path d="M11 1.5l3.8 6H7.2z"/><path d="M8 7.5L3 13.5M3 10.8v2.7h2.7"/>',
  callout_cloud: '<rect x="7" y="2" width="7.5" height="5"/><path d="M8.5 7.5L7 9.5"/><path d="M2 10q1-1.6 2.3 0 1.3-1.6 2.6 0 1.6 1 0 2.2 0 1.8-2.6 1.5-2.8.6-2.4-1.5-1.4-1 .1-2.2z"/>',
  callout_cloud_ellipse: '<ellipse cx="11" cy="4.5" rx="4" ry="3"/><path d="M8.5 7.5L7 9.5"/><path d="M2 10q1-1.6 2.3 0 1.3-1.6 2.6 0 1.6 1 0 2.2 0 1.8-2.6 1.5-2.8.6-2.4-1.5-1.4-1 .1-2.2z"/>',
  callout_cloud_triangle: '<path d="M11 1.5l3.8 6H7.2z"/><path d="M8.5 7.5L7 9.5"/><path d="M2 10q1-1.6 2.3 0 1.3-1.6 2.6 0 1.6 1 0 2.2 0 1.8-2.6 1.5-2.8.6-2.4-1.5-1.4-1 .1-2.2z"/>',
  callout_poly: '<rect x="7" y="2" width="7.5" height="5"/><path d="M8.5 7.5L7 10"/><path d="M1.5 12l2-3.5 3.5 1 .5 3.5-3.5 1.5z" stroke-dasharray="1.6 1"/>',
  callout_poly_ellipse: '<ellipse cx="11" cy="4.5" rx="4" ry="3"/><path d="M8.5 7.5L7 10"/><path d="M1.5 12l2-3.5 3.5 1 .5 3.5-3.5 1.5z" stroke-dasharray="1.6 1"/>',
  callout_poly_triangle: '<path d="M11 1.5l3.8 6H7.2z"/><path d="M8.5 7.5L7 10"/><path d="M1.5 12l2-3.5 3.5 1 .5 3.5-3.5 1.5z" stroke-dasharray="1.6 1"/>',
  hlbox: '<rect x="2" y="4" width="12" height="8" fill="#facc15" fill-opacity=".6"/>',
  ortho: '<path d="M3 2v11h11"/><path d="M3 9.5h3.5V13"/>', polar: '<path d="M2 13h12M2 13L12 4"/><path d="M10 13a8 8 0 00-2-5.3"/>',
  snapDrawing: '<path d="M2 13L11 4"/><rect x="9" y="2" width="4.5" height="4.5"/>', snapMarkups: '<path d="M4 2v6a4 4 0 008 0V2M4 5h0M2.8 5h2.4M10.8 5h2.4"/>',
  bar_l: '<path d="M2 4h11v9"/>', bar_135: '<path d="M2 5h11l-4 5"/>', bar_u: '<path d="M3 3v10h10V3"/>', bar_lap: '<path d="M1 6.5h10M5 9.5h10"/>',
  stirrup: '<rect x="3" y="3" width="10" height="10" rx="2"/><path d="M4.5 3l3 3M3 4.5l3 3"/>',
  barcallout: '<circle cx="3" cy="12.5" r="1.6" fill="currentColor"/><path d="M3 12.5L7 6h8"/><path d="M8.5 4h5"/>',
  section: '<path d="M2 8h12" stroke-dasharray="3 1.5 .5 1.5"/><path d="M2.5 8V3M13.5 8V3"/><path d="M1 4.5l1.5-2 1.5 2M12 4.5l1.5-2 1.5 2"/>',
  movetext: '<rect x="1.5" y="3" width="6" height="4" stroke-dasharray="2 1"/><path d="M7.5 9l5 3"/><path d="M10.5 12.6l2.2-.5-.9-2"/>',
  textsize: '<rect x="1.5" y="4" width="13" height="8" stroke-dasharray="2 1"/><path d="M4 10l2-4.5L8 10M4.8 8.4h2.4M10 10V7M9 7h2"/>',
  notetext: '<rect x="2" y="2.5" width="12" height="11" rx="1" fill="#fef9c3"/><path d="M4.5 6h7M4.5 8.5h7M4.5 11h4"/>',
  dimq: '<path d="M2 11h12M2 9v4M14 9v4"/><path d="M6.5 5.5a1.5 1.5 0 113 0c0 1-1.5 1.2-1.5 2.3M8 9.3v.2"/>',
  opening: '<rect x="2" y="3" width="12" height="10"/><path d="M2 3l12 10M14 3L2 13"/>',
  deletebox: '<rect x="2" y="3" width="12" height="10"/><path d="M2 7l4-4M2 11l8-8M4 13l10-10M8 13l6-6"/>',
};
const engIcon = (k) => `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${ENG_ICONS[k]}</svg>`;

function RIBBON_ENGINEERING() {
  const sym = (k, icon, l, t) => `<button class="rbtn ${State.activeTool === "sym_" + k ? "active" : ""}" data-tool="sym_${k}" title="${escHtml(t || l)}"><span class="icon">${icon}</span><span class="text">${l}</span></button>`;
  const eng = (tool, l, t) => toolBtn(tool, engIcon(tool), l, t);
  return group("Audit", ico("📐", "Drawing Audit", "showAuditPanel()", "Check text sizes, line weights and layers before printing"))
    + group("Rebar", eng("bar_straight", "Straight", "Straight bar: click both ends") + eng("bar_l", "L bend", "Bar with a 90° bend: click the start, then the bent end")
      + eng("bar_135", "135° hook", "Bar with a 135° hook at the end") + eng("bar_u", "U bar", "U bar: click both ends")
      + eng("bar_lap", "Lap", "Lap splice: click both ends of the lap") + eng("stirrup", "Stirrup", "Stirrup or tie: drag around the bars")
      + sym("bardot", "●", "Bar dot", "Bar cut in section: click each bar") + sym("bardonut", "◎", "Bar donut", "Donut mark for a bar: click each bar")
      + eng("barcallout", "Bar callout", "Rebar callout: press on the bar and drag to where the text goes, then type the bars"), "compact")
    + group("Text review", eng("movetext", "Move text", "Box the text, then click where it should go") + eng("textsize", "Text size", "Box text whose size is wrong and note the right size")
      + eng("notetext", "Instruction", "Instruction note box") + sym("caret", "‸", "Insert text", "Caret where text is missing")
      + toolBtn("strike", "<s>S</s>", "Strike text", "Strike through text to remove (S)") + eng("dimq", "Dim missing", "Mark where a dimension is missing"), "compact")
    + group("Check", sym("tick", "✓", "Checked", "Mark an item as checked") + sym("cross", "✗", "Wrong", "Mark an item as wrong")
      + sym("revision", "△", "Revision", "Numbered revision triangle, listed in the review list") + sym("count", "#", "Count", "Count items, the total shows below")
      + eng("opening", "Opening", "Slab or wall opening") + eng("deletebox", "Delete", "Hatched mark for what should be removed"), "compact")
    + group("Drawing marks", sym("grid", "Ⓐ", "Grid bubble") + sym("detail", "⊖", "Detail mark", "Detail number over sheet number")
      + eng("section", "Section cut", "Section cut: click both ends") + sym("level", "▽", "Level", "Level mark (FFL, SSL)")
      + sym("north", "⬆", "North") + toolBtn("dimension", "📏", "Dimension", "Dimension line with the real length")
      + toolBtn("callout", "↖T", "Callout") + toolBtn("cloud_review", "☁", "Review Cloud") + toolBtn("cloudpoly", "☁⬠", "Cloud polygon", "Cloud around any outline, right-click to finish"), "compact")
    + group("Stamps", toolBtn("stamp_approved", "✔", "Approved") + toolBtn("stamp_aan", "✔", "As noted", "Approved as noted")
      + toolBtn("stamp_rr", "↺", "Revise", "Revise and resubmit") + toolBtn("stamp_na", "✖", "Not approved") + toolBtn("stamp_fyi", "ℹ", "For info", "For information"), "compact")
    + group("Steel", sym("weld", "⊿", "Weld") + sym("bolts", "⁘", "Bolts", "Bolt group"), "compact")
    + group("Supports", sym("pin", "△", "Pinned") + sym("roller", "◬", "Roller") + sym("fixed", "▥", "Fixed"), "compact")
    + group("Loads", sym("pointload", "↓", "Point Load") + toolBtn("udl", "⇊", "UDL", "Distributed load: click start and end") + sym("moment", "↻", "Moment"), "compact")
    + group("Symbol size", `<div class="style-col"><div class="style-row"><input type="range" min="12" max="72" step="2" id="symSize" value="${State.toolSymbolSize}" /><span id="symSizeVal">${State.toolSymbolSize}</span></div><span class="hint-text">Select a mark to edit its label, bar shape or side.</span></div>`)
    + styleControls();
}
function RIBBON_PAGE() {
  return group("Rotate", ico("↺", "Rotate ←", "rotatePageLeft()", "Rotate this page left") + ico("↻", "Rotate →", "rotatePageRight()", "Rotate this page right"))
    + group("Organize", ico("📋", "Extract", "showExtractDialog()") + ico("🗑", "Delete", "deletePage()", "Delete this page") + ico("📥", "Insert", "showInsertDialog()") + ico("📄", "Blank Page", "showBlankPageDialog()", "Insert blank pages") + ico("↕", "Move", "showMoveDialog()"))
    + group("Operations", ico("✂️", "Split", "showSplitDialog()") + ico("🔗", "Merge", "showMergeDialog()") + ico("🔲", "Crop", "showCropDialog()") + ico("🖼", "Images to PDF", "showImagesToPdfDialog()", "Make a PDF from images, or add them as pages"));
}
function RIBBON_EDIT() {
  return group("Add", toolBtn("text", "T", "Add Text") + toolBtn("edittext", "✎T", "Edit Text", "Click text on the page to change it") + ico("⬜", "Whiteout", "addWhiteout()", "Add a white box to cover content") + ico("🖼", "Image", "addImage()", "Place an image (PNG or JPG)") + ico("✍", "Signature", "showSignatureDialog()", "Draw, type or load your signature and place it"))
    + group("Pages", ico("📄", "Blank Page", "showBlankPageDialog()", "Insert blank pages") + ico("🖼", "Images to PDF", "showImagesToPdfDialog()", "Make a PDF from images, or add them as pages"))
    + group("Document", ico("ℹ", "Properties", "editMetadata()", "Title, author, subject, keywords"))
    + styleControls();
}
function RIBBON_TOOLS() {
  return group("Check", ico("📐", "Drawing Audit", "showAuditPanel()", "Check text sizes, line weights and layers before printing"))
    + group("Text", ico("🔎", "OCR", "showOcrDialog()", "Recognise text in scanned pages, so you can search, highlight and copy it") + toolBtn("copytext", "⧉", "Copy Text", "Drag over text to copy it") + ico("📋", "Page Text", "copyPageText()", "Copy all the text on this page"))
    + group("Form Fields", toolBtn("form_text", "ab", "Text Field") + toolBtn("form_check", "☑", "Checkbox") + toolBtn("form_radio", "◉", "Radio") + toolBtn("form_signature", "✍", "Signature Box"))
    + group("Security", ico("🔒", "Password", "showSecurityDialog()") + ico("🔓", "Remove Pwd", "removePassword()"))
    + group("Export", ico("🖼", "Export PNG", "exportAsImages()", "Every page as a PNG, with markups") + ico("📄", "Single Pages", "exportAsSinglePages()", "Every page as its own PDF, with markups") + ico("📊", "Markups CSV", "exportMarkupsCsv()", "List of markups and measurements"))
    + group("Output", ico("💾", "Save", "UI.savePdf()") + ico("🖨", "Print", "printPdf()", "Print with markups"));
}
function RIBBON_VIEW() {
  return group("Theme & Help", ico(State.darkMode ? "☀" : "🌙", State.darkMode ? "Light Mode" : "Dark Mode", "toggleDarkMode()") + ico("⌨", "Shortcuts", "showShortcutsModal()") + ico("🔍", "Find", "openSearch()"))
    + group("Page Display", Object.keys(VIEW_MODES).map(m => `<button class="rbtn${State.viewMode === m ? " active" : ""}" onclick="setViewMode('${m}')" title="${VIEW_MODES[m]}"><span class="icon">${VIEW_ICONS[m]}</span><span class="text">${{ single: "Single", continuous: "Scrolling", two: "Two Pages", "two-continuous": "Two Scrolling" }[m]}</span></button>`).join("") + ico("⛶", "Full Screen", "toggleFullScreen()", "Full screen for reading (F11)") + `<button class="rbtn${State.floatBar ? " active" : ""}" onclick="toggleFloatBar()" title="Show a small drawing toolbar over the page (Shift+T)"><span class="icon">✎</span><span class="text">Draw Toolbar</span></button>`)
    + group("Zoom", ico("+", "Zoom In", "zoomIn()") + ico("−", "Zoom Out", "zoomOut()") + ico("1:1", "100%", "setZoom(1)") + ico("↔", "Fit Width", "fitWidth()") + ico("▣", "Fit Page", "fitPage()"))
    + group("Rotation", ico("⟳", "Rotate View", "rotateView()", "Turn the view only; the file isn't changed") + ico("↑", "Reset", "rotateView(0)"))
    + (hasTouch() ? group("Touch", ico("☝", FINGER_LABELS[State.fingerMode], "cycleFingerMode()", "What a finger does on the page: Auto (draws until a pen is used), Draws, or Scrolls")) : "")
    + group("Panels", ico("📑", "Pages", "UI.switchSidebar('thumbs')") + ico("✎", "Markups", "UI.switchSidebar('markups')") + ico("💬", "Comments", "UI.switchSidebar('comments')") + ico("🔖", "Bookmarks", "UI.switchSidebar('bookmarks')") + ico("🗂", "Layers", "UI.switchSidebar('layers')"));
}
const RIBBONS = { home: RIBBON_HOME, markup: RIBBON_MARKUP, annotate: RIBBON_ANNOTATE, draw: RIBBON_DRAW, measure: RIBBON_MEASURE, engineering: RIBBON_ENGINEERING, page: RIBBON_PAGE, edit: RIBBON_EDIT, tools: RIBBON_TOOLS, view: RIBBON_VIEW };

// Style changes also apply to the selected markup. One undo step per control.
let styleSnap = { key: null, t: 0 };
function styleSelected(key, fn) {
  const a = State.annotations[State.selectedAnnotationId];
  if (!a) return;
  const now = Date.now();
  if (styleSnap.key !== key + a.id || now - styleSnap.t > 1500) snapshot();
  styleSnap = { key: key + a.id, t: now };
  fn(a); markDirty(); refreshAnnotations(); UI.refreshProperties(true);
}
const strokeKinds = (a) => !["sticky", "image", "stamp", "highlight"].includes(a.kind);
const fillKinds = new Set(["rect", "ellipse", "cloud", "cloudpoly", "polygon", "area", "text", "callout"]);

// Floating draw toolbar: the drawing tools in a small bar over the page that
// can be dragged anywhere. Its place and whether it shows are remembered.
const FLOAT_TOOLS = [
  ["select", "🖱", "Select (V)"], ["freehand", "✏️", "Pen (P)"], ["line", "╱", "Line (L)"], ["arrow", "→", "Arrow (A)"],
  ["rect", "▭", "Rectangle (R)"], ["ellipse", "◯", "Ellipse (O)"], ["polyline", "⌇", "Polyline, right-click to finish"], ["polygon", "⬠", "Polygon, right-click to finish"],
  ["cloud", "☁", "Cloud (C)"], ["cloudpoly", "☁⬠", "Cloud polygon, right-click to finish"],
  ["cloud_review", "☁#", "Review cloud with comment (D)"], ["cloudpoly_review", "⬠#", "Review cloud polygon with comment, right-click to finish"],
  ["text", "T", "Text box (T)"], ["callout", "↖T", "Callout (K)"], ["dimension", "📏", "Measure length (M)"], ["eraser", "⌫", "Eraser (E)"],
];
State.floatBar = localStorage.getItem("opdf-floatbar") === "1";
function renderFloatBar() {
  let bar = document.getElementById("floatBar");
  if (!State.floatBar || !State.pdf) { bar?.remove(); return; }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "floatBar"; bar.className = "float-bar";
    document.body.appendChild(bar);
    const pos = JSON.parse(localStorage.getItem("opdf-floatbar-pos") || "null");
    const v = document.getElementById("viewer").getBoundingClientRect();
    bar.style.left = Math.max(0, Math.min(window.innerWidth - 60, pos?.x ?? v.left + 12)) + "px";
    bar.style.top = Math.max(0, Math.min(window.innerHeight - 60, pos?.y ?? v.top + 12)) + "px";
  }
  bar.innerHTML = `<span class="fb-grip" title="Drag to move">⋮⋮</span>` + FLOAT_TOOLS.map(([t, icon, title]) => `<button class="fb-btn${State.activeTool === t ? " active" : ""}" data-tool="${t}" title="${escHtml(title)}">${icon}</button>`).join("") + `<button class="fb-btn fb-close" title="Hide the toolbar" onclick="toggleFloatBar()">×</button>`;
  bar.querySelectorAll(".fb-btn[data-tool]").forEach(b => { b.onclick = () => setActiveTool(b.dataset.tool); });
  const grip = bar.querySelector(".fb-grip");
  grip.onpointerdown = (e) => {
    const r = bar.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    grip.setPointerCapture(e.pointerId);
    grip.onpointermove = (ev) => { bar.style.left = Math.max(0, Math.min(window.innerWidth - 40, ev.clientX - dx)) + "px"; bar.style.top = Math.max(0, Math.min(window.innerHeight - 30, ev.clientY - dy)) + "px"; };
    grip.onpointerup = () => { grip.onpointermove = null; localStorage.setItem("opdf-floatbar-pos", JSON.stringify({ x: parseFloat(bar.style.left), y: parseFloat(bar.style.top) })); };
  };
}
window.toggleFloatBar = () => {
  State.floatBar = !State.floatBar;
  localStorage.setItem("opdf-floatbar", State.floatBar ? "1" : "0");
  renderFloatBar(); UI.renderRibbon();
};

function attachRibbonHandlers() {
  document.querySelectorAll("#ribbon .rbtn[data-tool]").forEach(btn => { btn.onclick = () => setActiveTool(btn.dataset.tool); });
  const setColor = (c) => {
    State.toolColor = c;
    styleSelected("color", a => { if (a.kind !== "cloud_review") a.color = c; if (a.marker && a.fill) a.fill = parseColor(c).hex + "80"; });
    document.querySelectorAll(".color-swatch").forEach(s => s.classList.toggle("active", s.dataset.color === c));
    const ci = document.getElementById("toolColorInput"); if (ci) ci.value = parseColor(c).hex;
  };
  document.querySelectorAll(".color-swatch").forEach(s => { s.onclick = () => setColor(s.dataset.color); });
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el[ev] = fn; };
  on("toolColorInput", "oninput", e => setColor(e.target.value));
  on("toolWidth", "oninput", e => { State.toolStrokeWidth = Number(e.target.value); document.getElementById("toolWidthVal").textContent = e.target.value; styleSelected("width", a => { if (strokeKinds(a)) a.strokeWidth = State.toolStrokeWidth; }); });
  on("toolOpacity", "oninput", e => { State.toolOpacity = Number(e.target.value); document.getElementById("toolOpacityVal").textContent = Math.round(State.toolOpacity * 100) + "%"; styleSelected("opacity", a => { a.opacity = State.toolOpacity; }); });
  on("toolFontSize", "oninput", e => { const v = clamp(Number(e.target.value) || 12, 4, 144); State.toolFontSize = v; styleSelected("font", a => { if (a.fontSize != null || a.kind === "text" || a.kind === "callout") { a.fontSize = v; if (a.kind === "text" || a.kind === "callout") fitTextHeight(a); } }); });
  on("toolDash", "onchange", e => { State.toolDash = e.target.value; styleSelected("dash", a => { if (strokeKinds(a)) a.dash = State.toolDash; }); });
  const applyFill = () => styleSelected("fill", a => { if (fillKinds.has(a.kind)) a.fill = toolFill(); });
  const fillOn = () => { State.toolFill = true; const cb = document.getElementById("toolFill"); if (cb) cb.checked = true; applyFill(); };
  on("toolFill", "onchange", e => { State.toolFill = e.target.checked; applyFill(); });
  on("fmtFillColor", "oninput", e => { State.toolFillColor = e.target.value; fillOn(); });
  on("fmtFillOpacity", "onchange", e => { State.toolFillOpacity = Number(e.target.value); fillOn(); });
  on("fmtWidth", "onchange", e => { State.toolStrokeWidth = Number(e.target.value); styleSelected("width", a => { if (strokeKinds(a)) a.strokeWidth = State.toolStrokeWidth; }); });
  on("fmtTextColor", "oninput", e => { State.toolTextColor = e.target.value; styleSelected("textColor", a => { if (a.kind === "text") a.color = e.target.value; else if (a.kind === "callout" && a.style !== "bar") a.textColor = e.target.value; }); });
  on("fmtBold", "onchange", e => { State.toolBold = e.target.checked; styleSelected("bold", a => { if (a.kind === "text" || a.kind === "callout") { a.bold = State.toolBold; fitTextHeight(a); } }); });
  on("fmtNoBorder", "onchange", e => {
    State.toolNoBorder = e.target.checked;
    styleSelected("border", a => { if (a.kind === "text") a.border = !State.toolNoBorder; else if (fillKinds.has(a.kind)) a.noBorder = State.toolNoBorder; });
    if (State.toolNoBorder && !State.toolFill) setStatus("Shapes keep their outline until you turn on Fill. Callouts and text boxes lose it now.");
  });
  const capKinds = new Set(["line", "arrow", "polyline"]);
  on("fmtLineStart", "onchange", e => { State.toolLineStart = e.target.value; styleSelected("ends", a => { if (capKinds.has(a.kind)) a.startCap = State.toolLineStart; }); });
  on("fmtLineEnd", "onchange", e => { State.toolLineEnd = e.target.value; styleSelected("ends", a => { if (capKinds.has(a.kind) || a.kind === "callout") a.endCap = State.toolLineEnd; }); });
  on("symSelect", "onchange", e => { State.symKey = e.target.value; setActiveTool("sym_" + State.symKey); });
  on("stampSelect", "onchange", e => { State.stampKey = e.target.value; setActiveTool("stamp_" + State.stampKey); });
  on("symSize", "oninput", e => { State.toolSymbolSize = Number(e.target.value); document.getElementById("symSizeVal").textContent = e.target.value; styleSelected("size", a => { if (a.kind === "symbol" || a.kind === "udl") a.size = a.kind === "udl" ? State.toolSymbolSize * 0.8 : State.toolSymbolSize; }); });
  on("unitSelect", "onchange", e => { State.measureUnit = e.target.value; localStorage.setItem("opdf-unit", State.measureUnit); refreshAnnotations(); UI.renderSidebarIfList(); UI.refreshProperties(); });
  on("scaleSelect", "onchange", async e => {
    let v = e.target.value;
    if (v === "custom") {
      const s = await askText("Custom scale", "Scale of this page, for example 1:100 or 1:62.5", State.pageScales[State.currentPage] ? "1:" + State.pageScales[State.currentPage] : "1:100");
      v = s == null ? null : G.parseScale(s);
      if (s != null && !v) toast("Type the scale as 1:n, for example 1:100");
      if (!v) { UI.renderRibbon(); return; }
    }
    setPageScale([State.currentPage], v ? Number(v) : null);
  });
}

function setPageScale(pages, ratio) {
  snapshot();
  for (const p of pages) { if (ratio && ratio !== 1) State.pageScales[p] = ratio; else delete State.pageScales[p]; }
  saveScales(); markDirty();
  refreshAnnotations(); UI.renderRibbon(); UI.renderSidebarIfList(); UI.refreshProperties();
  setStatus(`Scale ${ratio && ratio !== 1 ? G.scaleLabel(ratio) : "cleared"} on ${pages.length === 1 ? "page " + pages[0] : pages.length + " pages"}`);
}
window.setPageScale = setPageScale;
window.applyScaleToAll = () => {
  if (!State.pdf) return;
  const r = State.pageScales[State.currentPage] || null;
  if (!confirm(`Use ${r ? G.scaleLabel(r) : "no scale (1:1)"} on all ${State.pdf.numPages} pages?`)) return;
  setPageScale(Array.from({ length: State.pdf.numPages }, (_, i) => i + 1), r);
};

// Calibrate: the user clicked both ends of a known length
function showCalibrateDialog(pageNum, p0, p1) {
  const paperPt = G.dist(p0, p1);
  if (paperPt < 2) { toast("Those points are too close together. Pick the two ends of a longer dimension."); return; }
  const unit = State.measureUnit === "ft-in" || State.measureUnit === "ft" ? "ft" : State.measureUnit === "in" ? "in" : State.measureUnit === "cm" ? "cm" : State.measureUnit === "m" ? "m" : "mm";
  showModal(`<h3>Set the scale from a known length</h3>
    <p>You picked a line ${G.formatLength(paperPt * G.PT_TO_MM, "mm")} long on the paper. What is its real length?</p>
    <div style="display:flex;gap:6px"><input type="number" id="calLen" min="0" step="any" placeholder="e.g. 6000" style="flex:1" />
    <select id="calUnit">${["mm", "cm", "m", "in", "ft"].map(u => `<option ${u === unit ? "selected" : ""}>${u}</option>`).join("")}</select></div>
    <p id="calResult" class="cal-result">Type the length to see the scale.</p>
    <label class="inline"><input type="checkbox" id="calRound" checked /> Round to the nearest standard scale when it's within 2%</label>
    <label>Apply to</label><select id="calPages"><option value="this">This page (${pageNum})</option><option value="all">All pages</option></select>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" id="calOk">Set scale</button></div>`);
  const calc = () => {
    const v = parseFloat(document.getElementById("calLen").value);
    const mm = G.toMm(v, document.getElementById("calUnit").value);
    if (!(mm > 0)) return null;
    const raw = mm / (paperPt * G.PT_TO_MM);
    const std = G.nearestStandardScale(raw);
    const use = document.getElementById("calRound").checked && std ? std : Math.round(raw * 1000) / 1000;
    return { raw, std, use };
  };
  const show = () => {
    const r = calc(), el = document.getElementById("calResult");
    if (!r) { el.textContent = "Type the length to see the scale."; return; }
    el.innerHTML = `Measured scale <strong>1:${(Math.round(r.raw * 100) / 100)}</strong>` + (r.std ? `, close to the standard <strong>${escHtml(G.scaleLabel(r.std))}</strong>` : "") + `.<br>Will use ${escHtml(G.scaleLabel(r.use))}.`;
  };
  ["calLen", "calUnit", "calRound"].forEach(id => document.getElementById(id).addEventListener("input", show));
  document.getElementById("calUnit").addEventListener("change", show);
  const ok = () => {
    const r = calc();
    if (!r) { toast("Type the real length first"); return; }
    const pages = document.getElementById("calPages").value === "all" ? Array.from({ length: State.pdf.numPages }, (_, i) => i + 1) : [pageNum];
    closeModal();
    setPageScale(pages, r.use);
    setActiveTool("dimension");
    toast(`Scale set to ${G.scaleLabel(r.use)}. Measuring lengths now.`);
  };
  document.getElementById("calOk").onclick = ok;
  document.getElementById("calLen").onkeydown = (e) => { if (e.key === "Enter") ok(); };
  setTimeout(() => document.getElementById("calLen")?.focus(), 30);
}
window.showCalibrateDialog = showCalibrateDialog;

// =====================================================================
// Properties panel for the selected markup
// =====================================================================
let panelAnnId = null, panelKind = null;
const fld = (label, html) => `<label>${label}</label>${html}`;

function propertiesHtml(a) {
  const isReview = a.kind === "cloud_review";
  const comments = commentsOf(a.id);
  let h = "";
  if (isReview) {
    h += `<div class="panel-review-box"><strong>Issue #${a.issueNumber ?? "?"}</strong>, page ${a.pageNumber}</div>
      <label>Status</label><div class="status-row">${["open", "accepted", "rejected", "completed"].map(s => `<button class="status-btn ${a.reviewStatus === s ? "on" : ""}" style="--c:${REVIEW_STATUS_COLORS[s]}" onclick="setReviewStatus('${a.id}','${s}')">${s}</button>`).join("")}</div>
      ${fld("Issue description", `<textarea id="annBody" data-prop="body" rows="3" placeholder="Describe the issue…">${escHtml(a.body || "")}</textarea>`)}`;
  }
  if (MEASURE_KINDS.has(a.kind)) {
    const m = measureOf(a);
    h += `<div class="measure-box"><div class="mv">${escHtml(m.label)}</div>${m.detail ? `<div class="md">${escHtml(m.detail)}</div>` : ""}<div class="md">Scale ${escHtml(scaleText(a.pageNumber))} · <a href="#" onclick="UI.switchTab('measure');return false;">change</a></div></div>`;
    if (a.kind === "dimension") h += fld("Label override (leave empty to show the measured length)", `<input type="text" data-prop="labelOverride" value="${escHtml(a.labelOverride || "")}" />`);
  }
  if (a.kind === "text" || a.kind === "callout") {
    h += fld("Text", `<textarea data-prop="text" rows="3">${escHtml(a.text || "")}</textarea>`);
    if (a.style !== "bar") h += `<div class="row2"><label class="inline"><input type="checkbox" data-prop="bold" ${a.bold ? "checked" : ""} /> Bold</label><label class="inline"><input type="checkbox" data-prop="italic" ${a.italic ? "checked" : ""} /> Italic</label></div>`;
  }
  if (a.kind === "stamp") h += fld("Stamp text", `<input type="text" data-prop="text" value="${escHtml(a.text || "")}" />`) + fld("Second line", `<input type="text" data-prop="sub" value="${escHtml(a.sub || "")}" />`);
  if (["rebar", "section", "dimq", "movetext", "textsize", "opening", "deletebox", "stirrup"].includes(a.kind)) h += fld(a.kind === "section" ? "Section letter" : a.kind === "rebar" ? "Bar label (for example 3-T16 @150)" : "Label", `<input type="text" data-prop="label" value="${escHtml(a.label || "")}" />`);
  if (a.kind === "rebar") {
    h += fld("Shape", `<select data-prop="shape">${[["straight", "Straight"], ["lbend", "L bend (90°)"], ["hook135", "135° hook"], ["ubar", "U bar"], ["lap", "Lap splice"]].map(([v, l]) => `<option value="${v}" ${a.shape === v ? "selected" : ""}>${l}</option>`).join("")}</select>`);
    if (a.shape !== "straight") h += fld(a.shape === "lap" ? "Lap overhang (pt)" : "Bend length (pt)", `<div class="row2"><input type="number" data-prop="hook" data-num="1" min="2" max="400" value="${Math.round(a.hook || 14)}" /><button class="panel-btn" onclick="UI.flipSelected()">⇅ Flip side</button></div>`);
  }
  if (a.kind === "section") h += fld("View direction", `<button class="panel-btn" onclick="UI.flipSelected()">⇅ Flip arrows</button>`);
  if (a.kind === "symbol" || a.kind === "udl") h += fld(a.kind === "symbol" && a.sym === "caret" ? "Text to insert" : a.kind === "symbol" && a.sym === "detail" ? "Detail / sheet (for example 1/S-201)" : "Label", `<input type="text" data-prop="label" value="${escHtml(a.label || "")}" />`) + fld("Size", `<input type="number" data-prop="size" data-num="1" min="8" max="200" value="${Math.round(a.size || 28)}" />`);
  if (a.kind === "symbol" || a.kind === "stamp") h += fld("Rotation (degrees)", `<div class="row2"><input type="number" data-prop="rotation" data-num="1" step="15" value="${a.rotation || 0}" /><button class="panel-btn" onclick="UI.rotateSelected(-90)">↺ 90°</button><button class="panel-btn" onclick="UI.rotateSelected(90)">↻ 90°</button></div>`);
  if (a.kind.startsWith("form_")) h += fld("Field name", `<input type="text" data-prop="name" value="${escHtml(a.name || "")}" />`) + (a.kind === "form_radio" ? `<p class="side-note">Radio buttons with the same name form one group.</p>` : "");
  if (!["sticky", "image", "stamp", "highlight", "underline", "strike"].includes(a.kind) && !a.kind.startsWith("form_")) {
    h += `<div class="row2">${fld("Colour", `<input type="color" data-prop="color" value="${parseColor(a.color).hex}" ${isReview ? "disabled title='Set by the status'" : ""} />`)}${fld("Width", `<input type="number" data-prop="strokeWidth" data-num="1" min="0.25" max="24" step="0.25" value="${a.strokeWidth ?? 2}" />`)}</div>`;
    if (!["text", "symbol"].includes(a.kind)) h += fld("Line style", dashSelect("propDash", a.dash || "solid").replace('id="propDash"', 'data-prop="dash"'));
    if (a.kind === "callout" && a.style !== "bar") h += fld("Text colour", `<input type="color" data-prop="textColor" value="${parseColor(a.textColor || a.color).hex}" />`);
    if (["line", "arrow", "polyline"].includes(a.kind)) h += `<div class="row2">${fld("Start", `<select data-prop="startCap">${options(Object.entries(G.LINE_ENDS), a.startCap || "none")}</select>`)}${fld("End", `<select data-prop="endCap">${options(Object.entries(G.LINE_ENDS), a.endCap || (a.kind === "arrow" ? "arrow" : "none"))}</select>`)}</div>`;
  } else if (["highlight", "underline", "strike", "stamp", "sticky"].includes(a.kind)) {
    h += fld("Colour", `<input type="color" data-prop="color" value="${parseColor(a.color).hex}" />`);
  }
  if (fillKinds.has(a.kind)) h += fld("Fill", `<div class="row2"><label class="inline"><input type="checkbox" data-fill="on" ${a.fill ? "checked" : ""} /> Fill</label><input type="color" data-fill="color" value="${parseColor(a.fill || a.color).hex}" /></div>`);
  if (a.fontSize != null && !["stamp"].includes(a.kind)) h += fld("Font size (pt)", `<input type="number" data-prop="fontSize" data-num="1" min="4" max="144" value="${a.fontSize}" />`);
  h += fld("Opacity", `<input type="range" data-prop="opacity" data-num="1" min="0.1" max="1" step="0.05" value="${a.opacity ?? 1}" />`);
  const isRev = a.kind === "symbol" && a.sym === "revision";
  if (!isReview) h += fld(a.kind === "sticky" ? "Note" : isRev ? "What changed (shown in the review list)" : "Note (shown in the comments list)", `<textarea id="annBody" data-prop="body" rows="3" placeholder="${a.kind === "sticky" ? "Type your note…" : isRev ? "Describe the revision…" : "Optional"}">${escHtml(a.body || "")}</textarea>`);
  h += fld("Author", `<input type="text" data-prop="author" value="${escHtml(a.author || "")}" />`);
  h += `<label>Replies (${comments.length})</label>` + comments.map(c => `<div class="panel-card"><div class="pc-head"><strong>${escHtml(c.author)}</strong><span>${new Date(c.createdAt).toLocaleString()}</span></div><div>${escHtml(c.body)}</div>${c.status && c.status !== "none" ? `<span class="status ${escHtml(c.status)}">${escHtml(c.status)}</span>` : ""}</div>`).join("")
    + `<textarea id="replyBody" rows="2" placeholder="Type a reply…"></textarea>
    <div class="row2" style="margin-top:6px"><button class="panel-btn primary" onclick="UI.addReply('${a.id}')">Reply</button><button class="panel-btn" onclick="UI.setCommentStatus('${a.id}','accepted')">✓ Accept</button><button class="panel-btn" onclick="UI.setCommentStatus('${a.id}','rejected')">✗ Reject</button></div>
    <div class="row2" style="margin-top:10px"><button class="panel-btn" onclick="duplicateAnnotation('${a.id}')" title="Ctrl D">Duplicate</button><button class="panel-btn-danger" onclick="UI.deleteAnnotation('${a.id}')">Delete</button></div>
    <p class="side-note">Created ${new Date(a.createdAt).toLocaleString()}</p>`;
  return h;
}

function bindProperties(a) {
  const body = document.getElementById("rightPanelBody");
  let snapKey = null;
  const begin = (key) => { if (snapKey !== key) { snapshot(); snapKey = key; } };
  let listTimer = null;
  body.querySelectorAll("[data-prop]").forEach(el => {
    const prop = el.dataset.prop;
    const ev = el.type === "checkbox" || el.tagName === "SELECT" ? "change" : "input";
    el.addEventListener("focus", () => { snapKey = null; });
    el.addEventListener(ev, () => {
      if (!State.annotations[a.id]) return;
      begin(prop);
      let v = el.type === "checkbox" ? el.checked : el.value;
      if (el.dataset.num) { v = parseFloat(v); if (!isFinite(v)) return; }
      a[prop] = v;
      if (prop === "color" && a.kind === "sticky") a.color = v;
      if ((a.kind === "text" || a.kind === "callout") && ["text", "fontSize", "bold", "italic"].includes(prop)) fitTextHeight(a);
      if (a.kind === "stamp" && ["text", "sub"].includes(prop)) { const c = { x: a.x + a.width / 2, y: a.y + a.height / 2 }; const s = stampSize(a.text, a.sub, a.fontSize || 12); a.width = s.width; a.height = s.height; a.x = c.x - s.width / 2; a.y = c.y - s.height / 2; }
      if (prop === "author" || prop === "body" || prop === "text" || prop === "label") { clearTimeout(listTimer); listTimer = setTimeout(() => UI.renderSidebarIfList(), 300); }
      markDirty(); refreshAnnotations();
      if (prop === "shape") { if (a.shape === "lap" && /^T\d/.test(a.label || "")) a.label = BAR_LABELS.lap; refreshAnnotations(); UI.refreshProperties(); return; }
      if (MEASURE_KINDS.has(a.kind)) { const mv = body.querySelector(".measure-box .mv"); if (mv) mv.textContent = measureOf(a).label; }
    });
  });
  body.querySelectorAll("[data-fill]").forEach(el => {
    el.addEventListener(el.type === "checkbox" ? "change" : "input", () => {
      begin("fill");
      const on = body.querySelector('[data-fill="on"]').checked, col = body.querySelector('[data-fill="color"]').value;
      a.fill = on ? col + alphaHex(a.fill ? parseColor(a.fill).a : 0.2) : null;
      markDirty(); refreshAnnotations();
    });
  });
}

// =====================================================================
// UI object
// =====================================================================
const UI = {
  openPdf: async function () {
    if (window.electronAPI?.isElectron) {
      const r = await window.electronAPI.openPdf();
      if (r && r.bytes) await loadPdfBytes(r.bytes, r.fileName, r.filePath);
    } else document.getElementById("fileInput").click();
  },
  savePdf: async function () {
    if (!State.pdfBytes) { toast("No document open"); return; }
    if (State.editingId) stopEditing();
    if (State.encrypted) {
      showModal(`<h3>Can't save this file yet</h3><p>${escHtml(State.fileName)} is password protected, and this app can't write protected PDFs. Save an unlocked copy first (Tools, Remove Pwd shows how), open that copy, and your markups can then be saved.</p><div class="actions"><button class="primary" onclick="closeModal()">OK</button></div>`);
      return;
    }
    try {
      setStatus("Saving…");
      const bytes = await buildOutputPdf();
      const base = baseName();
      const saved = await saveBytesAs(bytes, State.newDocument || /-marked$/i.test(base) ? base + ".pdf" : base + "-marked.pdf");
      if (saved) { State.dirty = false; updateTitle(); }
      setStatus(saved ? "Saved" : "Ready");
    } catch (err) { console.error(err); toast("Save failed: " + err.message, 5000); setStatus("Save failed"); }
  },
  switchTab: function (tab) {
    State.activeTab = RIBBONS[tab] ? tab : "home";
    document.querySelectorAll(".ribbon-tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === State.activeTab));
    this.renderRibbon();
  },
  switchSidebar: function (tab) {
    State.sidebarTab = tab;
    document.querySelectorAll(".sidebar-tabs button").forEach(b => b.classList.toggle("active", b.dataset.side === tab));
    this.renderSidebar();
  },
  renderRibbon: function () {
    const ribbon = document.getElementById("ribbon");
    if (!ribbon) return;
    // keep focus in a ribbon field while typing
    if (ribbon.contains(document.activeElement) && document.activeElement.matches("input[type=number],input[type=text]")) return;
    ribbon.innerHTML = (RIBBONS[State.activeTab] || RIBBON_HOME)();
    attachRibbonHandlers();
  },
  renderSidebar: function () {
    const c = document.getElementById("sidebarContent");
    if (!c) return;
    const top = c.scrollTop;
    const t = State.sidebarTab;
    c.innerHTML = t === "comments" ? renderCommentsList() : t === "bookmarks" ? renderBookmarks() : t === "markups" ? renderMarkupsList() : t === "layers" ? renderLayers() : renderThumbnails();
    c.scrollTop = top;
    if (t === "thumbs") attachThumbObserver();
    if (t === "comments") {
      const ai = document.getElementById("authorInput");
      if (ai) ai.onchange = () => { State.author = ai.value.trim() || "You"; localStorage.setItem("opdf-author", State.author); };
    }
    if (t === "markups") {
      document.getElementById("markupFilter").onchange = (e) => { State.markupFilter.type = e.target.value; UI.renderSidebar(); };
      const ms = document.getElementById("markupSearch");
      let tm = null;
      ms.oninput = () => { clearTimeout(tm); tm = setTimeout(() => { State.markupFilter.q = ms.value; const pos = ms.selectionStart; UI.renderSidebar(); const n = document.getElementById("markupSearch"); n.focus(); n.setSelectionRange(pos, pos); }, 200); };
    }
    if (t === "layers") c.querySelectorAll("input[data-layer]").forEach(cb => { cb.onchange = () => setLayer(Number(cb.dataset.layer), cb.checked); });
  },
  // Re-render lists that show markups (keeps the thumbnails as they are)
  renderSidebarIfList: function () {
    const t = State.sidebarTab;
    if (t === "comments" || t === "markups") {
      if (document.activeElement?.closest?.("#sidebarContent")) return;
      this.renderSidebar();
    } else if (t === "thumbs" && State.pdf) {
      document.querySelectorAll(".thumb").forEach(el => {
        const n = annotationsForPage(Number(el.dataset.page)).length;
        const num = el.querySelector(".thumb-num");
        if (num) num.innerHTML = el.dataset.page + (n ? ` · <span title="Markups on this page">${n} ✎</span>` : "");
      });
    }
  },
  markListSelection: function () {
    document.querySelectorAll("#sidebarContent .list-item").forEach(el => el.classList.toggle("selected", el.dataset.ann === State.selectedAnnotationId));
  },
  jumpTo: async function (id) {
    const a = State.annotations[id]; if (!a) return;
    if (a.pageNumber !== State.currentPage || !slots.has(a.pageNumber)) await goToPage(a.pageNumber);
    await drawPage(a.pageNumber);
    selectAnnotation(id);
    document.querySelector(`.annotation-layer g[data-ann-id="${id}"]`)?.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
  },
  openRightPanel: function (title, html, kind = "other") {
    panelKind = kind;
    document.getElementById("rightPanel").style.display = "flex";
    document.getElementById("rightPanelTitle").textContent = title;
    document.getElementById("rightPanelBody").innerHTML = html;
  },
  closeRightPanel: function () { panelAnnId = null; panelKind = null; document.getElementById("rightPanel").style.display = "none"; },
  closePropertiesIfAnnotation: function () { if (panelKind === "annotation") this.closeRightPanel(); },
  showProperties: function (id) {
    const a = State.annotations[id]; if (!a) return;
    panelAnnId = id;
    const title = a.kind === "cloud_review" ? `Review issue #${a.issueNumber ?? "?"}` : (KIND_LABELS[a.kind] || "Markup");
    this.openRightPanel(title, propertiesHtml(a), "annotation");
    bindProperties(a);
  },
  // light: only refresh read-only values (used while dragging style sliders)
  refreshProperties: function (light) {
    if (panelKind !== "annotation" || !panelAnnId) return;
    const a = State.annotations[panelAnnId];
    if (!a) { this.closeRightPanel(); return; }
    const body = document.getElementById("rightPanelBody");
    if (light || (body.contains(document.activeElement) && document.activeElement.matches("input,textarea,select"))) {
      if (MEASURE_KINDS.has(a.kind)) { const mv = body.querySelector(".measure-box .mv"); if (mv) mv.textContent = measureOf(a).label; }
      return;
    }
    const top = body.scrollTop;
    this.showProperties(panelAnnId);
    document.getElementById("rightPanelBody").scrollTop = top;
  },
  // Kept for older callers
  openCommentPanel: function (id) { selectAnnotation(id); },
  flipSelected: function () {
    const a = State.annotations[State.selectedAnnotationId]; if (!a) return;
    snapshot(); a.side = a.side === -1 ? 1 : -1;
    markDirty(); refreshAnnotations();
  },
  rotateSelected: function (deg) {
    const a = State.annotations[State.selectedAnnotationId]; if (!a) return;
    snapshot(); a.rotation = (((a.rotation || 0) + deg) % 360 + 360) % 360;
    markDirty(); refreshAnnotations(); this.refreshProperties();
  },
  addReply: function (annotationId) {
    const el = document.getElementById("replyBody");
    const body = el?.value.trim();
    if (!body) return;
    snapshot();
    const c = { id: makeId(), annotationId, parentId: null, author: State.author, body, createdAt: nowIso(), status: "none" };
    State.comments[c.id] = c;
    markDirty();
    el.value = "";
    this.refreshProperties(); this.renderSidebarIfList();
  },
  setCommentStatus: function (annotationId, status) {
    snapshot();
    const c = { id: makeId(), annotationId, parentId: null, author: State.author, body: (status === "accepted" ? "Accepted" : "Rejected"), createdAt: nowIso(), status };
    State.comments[c.id] = c;
    markDirty();
    this.refreshProperties(); this.renderSidebarIfList();
    toast("Marked " + status);
  },
  deleteAnnotation: function (id) { deleteAnnotation(id); this.closeRightPanel(); },
};
window.UI = UI;

// =====================================================================
// Navigation and zoom
// =====================================================================
async function setZoom(z, anchor) {
  if (!State.pdf) return;
  const v = document.getElementById("viewer");
  const old = State.zoom;
  z = clamp(Math.round(z * 100) / 100, 0.25, 6);
  if (z === old) { renderViewControls(); return; }
  // keep the point under the cursor (or the centre of the screen) in place
  const vr = v.getBoundingClientRect();
  const ax = anchor ? anchor.x : v.clientWidth / 2, ay = anchor ? anchor.y : v.clientHeight / 2;
  let target = null;
  for (const [p, wrap] of slots) {
    const r = wrap.getBoundingClientRect();
    if (vr.top + ay >= r.top - 8 && vr.top + ay <= r.bottom + 8 && (!isTwoUp() || (vr.left + ax >= r.left - 8 && vr.left + ax <= r.right + 8))) {
      target = { p, fx: (vr.left + ax - r.left) / r.width, fy: (vr.top + ay - r.top) / r.height }; break;
    }
  }
  State.zoom = z;
  if (target) State.currentPage = target.p;
  viewKey = "";
  await renderPage(State.currentPage, { keepScroll: false });
  const wrap = target && slots.get(target.p);
  if (wrap) {
    const r = wrap.getBoundingClientRect();
    v.scrollTop += r.top + target.fy * r.height - (vr.top + ay);
    v.scrollLeft += r.left + target.fx * r.width - (vr.left + ax);
  }
  renderViewControls();
}
window.setZoom = setZoom;
window.zoomIn = () => setZoom(State.zoom * 1.2);
window.zoomOut = () => setZoom(State.zoom / 1.2);
window.fitWidth = async () => { if (State.pdf) await setZoom(await fitWidthZoom()); };
window.fitPage = async () => { if (State.pdf) await setZoom(await fitPageZoom()); };
window.prevPage = () => {
  if (!State.pdf) return;
  const n = isTwoUp() ? spreadStart(State.currentPage) - 2 : State.currentPage - 1;
  if (n >= 1) goToPage(n); else if (State.currentPage > 1) goToPage(1);
};
window.nextPage = () => {
  if (!State.pdf) return;
  const n = isTwoUp() ? spreadStart(State.currentPage) + 2 : State.currentPage + 1;
  if (n <= State.pdf.numPages) goToPage(n);
};
async function goToPage(n) {
  n = parseInt(n, 10);
  if (!State.pdf || !(n >= 1 && n <= State.pdf.numPages)) { updatePageUI(); return; }
  if (State.draft) cancelDraft();
  if (State.editingId) stopEditing();
  if (n !== State.currentPage && State.selectedAnnotationId && State.annotations[State.selectedAnnotationId]?.pageNumber !== n) selectAnnotation(null);
  await renderPage(n, { keepScroll: false });
  if (State.activeTab === "measure" || State.activeTab === "markup") UI.renderRibbon();
  if (State.sidebarTab === "bookmarks") UI.renderSidebar();
}
window.goToPage = goToPage;
window.rotateView = (deg) => {
  if (!State.pdf) return;
  State.viewRotation = deg === 0 ? 0 : (State.viewRotation + 90) % 360;
  renderPage(State.currentPage);
};

// Ctrl + wheel zooms around the cursor
document.getElementById("viewer").addEventListener("wheel", (e) => {
  if (!(e.ctrlKey || e.metaKey) || !State.pdf) return;
  e.preventDefault();
  const r = e.currentTarget.getBoundingClientRect();
  setZoom(State.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), { x: e.clientX - r.left, y: e.clientY - r.top });
}, { passive: false });

// =====================================================================
// Dialogs
// =====================================================================
let modalOnClose = null;
function showModal(html, { onClose, wide } = {}) {
  closeModal();
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay"; overlay.id = "modalOverlay";
  overlay.innerHTML = `<div class="modal${wide ? " wide" : ""}" role="dialog">${html}</div>`;
  overlay.onmousedown = (e) => { if (e.target === overlay) closeModal(); };
  document.body.appendChild(overlay);
  modalOnClose = onClose || null;
}
window.showModal = showModal;
// silent: closed by the dialog's own OK button, so onClose (cancel) isn't called
function closeModal(silent) {
  const el = document.getElementById("modalOverlay");
  if (!el) return;
  el.remove();
  const cb = modalOnClose; modalOnClose = null;
  if (cb && silent !== true) cb();
}
window.closeModal = closeModal;

function showShortcutsModal() {
  const row = (k, a) => `<tr><td>${k}</td><td>${a}</td></tr>`;
  showModal(`<h3>Keyboard shortcuts</h3>
    <table class="sc-table"><tbody>
    ${row("Ctrl O / Ctrl S", "Open / save a copy with markups")}
    ${row("Ctrl F, F3, Shift F3", "Find, next match, previous match")}
    ${row("Ctrl Z / Ctrl Y", "Undo / redo")}
    ${row("Ctrl + / Ctrl − / Ctrl wheel", "Zoom")}
    ${row("Ctrl D", "Duplicate the selected markup")}
    ${row("← / → (or PgUp / PgDn)", "Previous / next page")}
    ${row("Space / Shift Space", "Scroll down / up")}
    ${row("I", "Select and copy text")}
    ${row("F11", "Full screen")}
    ${row("Shift T", "Show or hide the floating draw toolbar")}
    ${row("Arrow keys with a markup selected", "Nudge it (Shift for 10×)")}
    ${row("Delete", "Delete the selected markup")}
    ${row("Right-click / Enter / double-click", "Finish a polyline, polygon, cloud polygon, area or perimeter")}
    ${row("Backspace while drawing", "Remove the last point")}
    ${row("Shift while drawing", "Straight level or upright line (draws freely when Ortho is on)")}
    ${row("F8 / F10", "Ortho on or off / Polar 15° steps on or off")}
    ${row("Ctrl X / Ctrl C / Ctrl V", "Cut / copy / paste the selected markup")}
    ${row("Alt while drawing or measuring", "Turn off snapping")}
    ${row("Esc", "Cancel the current tool or dialog")}
    ${row("V / H / E", "Select / hand / eraser")}
    ${row("M / K / D", "Measure length / callout / review cloud")}
    ${row("U / W / S", "Highlight / underline / strikethrough")}
    ${row("N / T", "Sticky note / text box")}
    ${row("P / R / O / L / A / C", "Pen / rectangle / ellipse / line / arrow / cloud")}
    </tbody></table>
    <div class="actions"><button class="primary" onclick="closeModal()">Close</button></div>`);
}
window.showShortcutsModal = showShortcutsModal;

// =====================================================================
// Opening files
// =====================================================================
document.getElementById("fileInput").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (file) await loadPdfBytes(new Uint8Array(await file.arrayBuffer()), file.name, file.path || null);
};
document.body.addEventListener("dragover", (e) => { e.preventDefault(); });
document.body.addEventListener("drop", async (e) => {
  e.preventDefault();
  const file = [...e.dataTransfer.files].find(f => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
  if (!file) { if (e.dataTransfer.files.length) toast("Drop a PDF file to open it"); return; }
  let filePath = null;
  try { filePath = window.electronAPI?.pathForFile ? window.electronAPI.pathForFile(file) : null; } catch {}
  await loadPdfBytes(new Uint8Array(await file.arrayBuffer()), file.name, filePath);
});

// =====================================================================
// Keyboard
// =====================================================================
const TOOL_KEYS = { v: "select", h: "hand", i: "textselect", u: "highlight", w: "underline", s: "strike", n: "sticky", t: "text", p: "freehand", r: "rect", o: "ellipse", l: "line", a: "arrow", c: "cloud", d: "cloud_review", e: "eraser", m: "dimension", k: "callout" };
const TOOL_TAB = { select: "home", hand: "home", textselect: "home", highlight: "annotate", underline: "annotate", strike: "annotate", sticky: "annotate", text: "annotate", callout: "annotate", cloud_review: "annotate", cloud: "draw", freehand: "draw", rect: "draw", ellipse: "draw", line: "draw", arrow: "draw", eraser: "draw", dimension: "measure" };

function isTyping() {
  const el = document.activeElement, tag = el?.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!el?.isContentEditable;
}

// Ctrl+X, C and V, and the Edit menu. Selected page text and text boxes keep the normal behaviour.
for (const [ev, run] of [["copy", copyMarkup], ["cut", cutMarkup]]) {
  document.addEventListener(ev, (e) => {
    const a = State.annotations[State.selectedAnnotationId];
    if (!a || isTyping() || String(window.getSelection())) return;
    e.preventDefault();
    e.clipboardData?.setData("text/plain", annSummary(a));
    run();
  });
}
document.addEventListener("paste", (e) => {
  if (!clip || isTyping() || document.getElementById("modalOverlay")) return;
  e.preventDefault(); pasteMarkup();
});

document.addEventListener("keyup", (e) => { if (e.key === "Shift") refreshDraft(); });
document.addEventListener("keydown", (e) => {
  const typing = isTyping();
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === "Escape") {
    if (document.getElementById("modalOverlay")) { closeModal(); return; }
    if (typing) return; // the text editor handles its own Esc
    if (State.draft) { cancelDraft(); return; }
    if (cancelCalloutPlacing()) return;
    if (State.moveTip) { State.moveTip = null; setStatus(TOOL_HINTS[State.activeTool] || "Ready"); return; }
    if (State.activeTool !== "select") { setActiveTool("select"); return; }
    if (State.selectedAnnotationId) { selectAnnotation(null); return; }
    UI.closeRightPanel();
    return;
  }
  if (mod) {
    const k = e.key.toLowerCase();
    if (k === "o") { e.preventDefault(); UI.openPdf(); }
    else if (k === "s") { e.preventDefault(); UI.savePdf(); }
    else if (k === "f") { e.preventDefault(); openSearch(); }
    else if (k === "p") { e.preventDefault(); window.printPdf(); }
    else if (typing) return;
    else if (k === "z" && !e.shiftKey) { e.preventDefault(); window.undo(); }
    else if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); window.redo(); }
    else if (k === "d" && State.selectedAnnotationId) { e.preventDefault(); duplicateAnnotation(State.selectedAnnotationId); }
    else if (e.key === "=" || e.key === "+") { e.preventDefault(); window.zoomIn(); }
    else if (e.key === "-") { e.preventDefault(); window.zoomOut(); }
    else if (e.key === "0") { e.preventDefault(); window.fitWidth(); }
    return;
  }
  if (e.key === "Shift" && !e.repeat) refreshDraft(e);
  if (e.key === "F8" || e.key === "F10") { e.preventDefault(); if (!e.repeat) window.toggleDraftMode(e.key === "F8" ? "ortho" : "polar"); return; }
  if (e.key === "F11") { e.preventDefault(); window.toggleFullScreen(); return; }
  if (typing || document.getElementById("modalOverlay")) return;
  if (e.key === "F3") {
    e.preventDefault();
    if (State.search?.matches?.length) gotoMatch(e.shiftKey ? -1 : 1); else openSearch();
    return;
  }
  if (State.draft) {
    if (e.key === "Enter") { e.preventDefault(); finishDraft(); return; }
    if (e.key === "Backspace") {
      e.preventDefault();
      const d = State.draft;
      if (d.points.length > 1) { d.points.pop(); clearPreview(document.querySelector(`.annotation-layer[data-page-num="${d.pageNum}"]`)); }
      else cancelDraft();
      return;
    }
  }
  const sel = State.annotations[State.selectedAnnotationId];
  if (sel && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); UI.deleteAnnotation(sel.id); return; }
  if (sel && e.key.startsWith("Arrow") && canMove(sel)) {
    e.preventDefault();
    const step = (e.shiftKey ? 10 : 1) / State.zoom;
    // arrow keys move on screen, so undo the view rotation
    let dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
    let dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
    for (let r = 0; r < State.viewRotation; r += 90) [dx, dy] = [dy, -dx];
    if (!e.repeat) snapshot();
    translateAnn(sel, dx, dy); markDirty(); refreshAnnotations(); UI.refreshProperties(true);
    return;
  }
  if (!State.pdf) return;
  if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); window.prevPage(); return; }
  if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); window.nextPage(); return; }
  if (e.key === " " || ((e.key === "ArrowDown" || e.key === "ArrowUp") && !sel)) {
    e.preventDefault();
    const v = document.getElementById("viewer");
    const step = e.key === " " ? v.clientHeight * 0.85 : 60;
    const dir = e.key === "ArrowUp" || (e.key === " " && e.shiftKey) ? -1 : 1;
    if (isContinuous() || (dir > 0 ? v.scrollTop + v.clientHeight < v.scrollHeight - 2 : v.scrollTop > 0)) v.scrollBy({ top: dir * step });
    else if (dir > 0) window.nextPage(); else window.prevPage();
    return;
  }
  if (e.key === "Home") { goToPage(1); return; }
  if (e.key === "End") { goToPage(State.pdf.numPages); return; }
  if (e.shiftKey && e.key.toLowerCase() === "t") { e.preventDefault(); window.toggleFloatBar(); return; }
  const t = !e.altKey && TOOL_KEYS[e.key.toLowerCase()];
  if (t) {
    if (TOOL_TAB[t] && TOOL_TAB[t] !== State.activeTab && !document.querySelector(`#ribbon .rbtn[data-tool="${t}"]`)) UI.switchTab(TOOL_TAB[t]);
    setActiveTool(t);
  }
});

// Search bar
{
  const inp = document.getElementById("searchInput");
  let debounce = null;
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); if (State.search?.query === inp.value) gotoMatch(e.shiftKey ? -1 : 1); else runSearch(); }
    else if (e.key === "Escape") { e.preventDefault(); closeSearch(); }
    e.stopPropagation();
  });
  inp.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(runSearch, 300); });
  document.getElementById("searchPrev").onclick = () => gotoMatch(-1);
  document.getElementById("searchNext").onclick = () => gotoMatch(1);
  document.getElementById("searchClose").onclick = () => closeSearch();
  document.getElementById("searchCase").onchange = () => runSearch();
}

// Warn before closing with unsaved markups in a browser. In the desktop app
// main.cjs asks instead: a beforeunload block there would silently stop the
// window from closing.
window.addEventListener("beforeunload", (e) => {
  if (State.dirty && !window.electronAPI) { e.preventDefault(); e.returnValue = ""; }
});
// Used by the close dialog's Save button: true once the markups are saved
window.saveForClose = async () => { await UI.savePdf(); return !State.dirty; };

// =====================================================================
// Electron integration
// =====================================================================
if (window.electronAPI?.onPdfLoaded) window.electronAPI.onPdfLoaded((d) => loadPdfBytes(d.bytes, d.fileName, d.filePath));
window.electronAPI?.onMenuSave?.(() => UI.savePdf());
window.electronAPI?.onMenuFind?.(() => openSearch());
window.electronAPI?.onMenuShortcuts?.(() => showShortcutsModal());
window.electronAPI?.onMenuPrint?.(() => window.printPdf());
window.isDirty = () => State.dirty;

// =====================================================================
// Start
// =====================================================================
if (State.darkMode) document.body.classList.add("dark");
document.getElementById("appVersion").textContent = "v" + APP_VERSION;
renderViewControls();
renderDraftModes();
document.body.classList.toggle("tool-select", State.activeTool === "select");
renderEmptyState();
UI.renderRibbon();
UI.renderSidebar();
updateTitle();
setStatus("Open a PDF to start");
window.appReady = true;
setupTouch();
window.electronAPI?.rendererReady?.();
