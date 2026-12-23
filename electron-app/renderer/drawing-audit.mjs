// Drawing audit: reads a PDF page's drawing commands (as pdf.js lists them)
// and reports printed text heights, line weights and layers, so a CAD sheet
// can be checked before it is printed. Pure functions, no DOM.

export const MM_PER_PT = 25.4 / 72;

// Paper sizes in mm (portrait width × height)
export const PAPERS = [
  { id: "A0", fam: "iso", w: 1189, h: 841 }, { id: "A1", fam: "iso", w: 841, h: 594 }, { id: "A2", fam: "iso", w: 594, h: 420 },
  { id: "A3", fam: "iso", w: 420, h: 297 }, { id: "A4", fam: "iso", w: 297, h: 210 },
  { id: "ANSI E", fam: "ansi", w: 1118, h: 864 }, { id: "ANSI D", fam: "ansi", w: 864, h: 559 }, { id: "ANSI C", fam: "ansi", w: 559, h: 432 },
  { id: "ANSI B", fam: "ansi", w: 432, h: 279 }, { id: "ANSI A", fam: "ansi", w: 279, h: 216 },
];

export function matchPaper(wmm, hmm, tol = 0.04) {
  const a = Math.max(wmm, hmm), b = Math.min(wmm, hmm);
  let best = null;
  for (const p of PAPERS) {
    const e = Math.max(Math.abs(a - p.w) / p.w, Math.abs(b - p.h) / p.h);
    if (e <= tol && (!best || e < best.e)) best = { p, e };
  }
  return best ? best.p : null;
}

// Printed height limits in mm. Minimums follow ISO 3098 / BS 8888 (ANSI: ASME
// Y14.2 typical); maximums are common office practice. The same table as the
// CAD text checker, so a sheet passes or fails the same way in both.
export function presetRules(paperId = "A1") {
  const big = paperId === "A0", a4 = paperId === "A4";
  const ansiLarge = /ANSI [DE]/.test(paperId), ansi = /ANSI/.test(paperId);
  const note = ansi ? 3.0 : big ? 3.5 : 2.5;
  const title = ansi ? (ansiLarge ? 6.0 : 5.0) : a4 ? 5.0 : 7.0;
  return {
    title: { name: "Titles and drawing numbers", min: title, max: 20 },
    dim: { name: "Dimensions", min: note, max: ansi ? 5 : a4 ? 3.5 : 5 },
    note: { name: "Notes and labels", min: note, max: a4 ? 5 : 7 },
  };
}

// AutoCAD's lineweights (mm). A plotted weight off this list usually means a
// scaled block, a plot style mistake or a weight typed by hand.
export const CAD_LINEWEIGHTS = [0.05, 0.09, 0.13, 0.15, 0.18, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.53, 0.6, 0.7, 0.8, 0.9, 1.0, 1.06, 1.2, 1.4, 1.58, 2.0, 2.11];
export const ISO_PENS = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1.0, 1.4, 2.0];

const TITLE_RE = /\btitles?\b|heading|dwg.?(no|num|title)|drawing.?(no|num|title)|sheet.?(no|num|title)/i;
const DIM_TEXT_RE = /^[\s\d.,'"°%xX×@Ø⌀Φφ±+\-/()=]*\d[\s\d.,'"°%xX×@Ø⌀Φφ±+\-/()=]*$/;
const DIM_LAYER_RE = /dim/i;

// Which rule a text item falls under: title, dimension or note
export function classifyText(str, layerName = "") {
  if (TITLE_RE.test(layerName) || TITLE_RE.test(str)) return "title";
  if (DIM_LAYER_RE.test(layerName) || DIM_TEXT_RE.test(str.trim())) return "dim";
  return "note";
}

export function checkHeight(hmm, rule, tol = 0.05) {
  if (rule.min > 0 && hmm < rule.min - tol) return { status: "small", why: `under ${rule.min} mm` };
  if (rule.max > 0 && hmm > rule.max + tol) return { status: "big", why: `over ${rule.max} mm` };
  return { status: "ok", why: "" };
}

// Line weight check: 0 is a hairline, very thin lines may not print, and
// weights off the allowed list are flagged.
export function checkWeight(wmm, allowed = CAD_LINEWEIGHTS, minPrint = 0.13, tol = 0.012) {
  if (wmm === 0) return { status: "hair", why: "hairline (width 0), prints at the thinnest the printer can" };
  if (wmm < minPrint - tol) return { status: "thin", why: `thinner than ${minPrint} mm, may not print clearly` };
  if (allowed.length && !allowed.some(a => Math.abs(a - wmm) <= tol)) return { status: "odd", why: "not a standard line weight" };
  return { status: "ok", why: "" };
}

export const roundMm = (v) => Math.round(v * 100) / 100;

// ---------- matrices: [a b c d e f], x' = a x + c y + e ----------
export const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const ID = [1, 0, 0, 1, 0, 0];
// pdf.js passes a matrix either as six numbers or as one typed array of six
const matArg = (args) => (args && args.length === 1 && args[0] && args[0].length === 6 ? Array.from(args[0]) : Array.from(args || ID));

// Walk a pdf.js operator list. Returns text runs (with their printed font
// size in points and box in PDF user space) and stroked paths (with printed
// width in points), each tagged with the optional content (layer) id it is in.
export function analyzeOperatorList(ol, OPS) {
  const texts = [], strokes = [];
  let images = 0, hidden = 0;
  const IMAGES = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat, OPS.paintInlineImageXObjectGroup, OPS.paintImageMaskXObjectGroup, OPS.paintImageMaskXObjectRepeat, OPS.paintSolidColorImageMask].filter(v => v !== undefined));
  const STROKES = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].filter(v => v !== undefined));
  let g = { ctm: ID, lw: 1, fontSize: 0, hscale: 1, cs: 0, ws: 0, rise: 0, leading: 0, mode: 0 };
  const stack = [];
  let tm = ID, tlm = ID;
  const mc = []; // marked content stack: layer id or null
  const layerNow = () => { for (let i = mc.length - 1; i >= 0; i--) if (mc[i]) return mc[i]; return null; };
  const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  const showGlyphs = (glyphs) => {
    let adv = 0, str = "";
    for (const gl of glyphs || []) {
      if (typeof gl === "number") { adv -= gl / 1000 * g.fontSize * g.hscale; continue; }
      if (!gl) continue;
      str += gl.unicode ?? gl.fontChar ?? "";
      adv += ((gl.width || 0) / 1000 * g.fontSize + g.cs + (gl.isSpace ? g.ws : 0)) * g.hscale;
    }
    const trm = mul(mul([1, 0, 0, 1, 0, g.rise], tm), g.ctm);
    // printed size: the font size times the length of the text's "up" vector
    const size = g.fontSize * Math.hypot(trm[2], trm[3]);
    // render modes 3 and 7 are invisible text, such as the text layer OCR adds over a scan
    if (str.trim() && size > 0 && (g.mode === 3 || g.mode === 7)) hidden++;
    else if (str.trim() && size > 0) {
      const fs = g.fontSize;
      const q = [apply(trm, 0, -0.2 * fs), apply(trm, adv, -0.2 * fs), apply(trm, 0, 0.9 * fs), apply(trm, adv, 0.9 * fs)];
      const xs = q.map(p => p[0]), ys = q.map(p => p[1]);
      texts.push({ str: str.replace(/\s+/g, " ").trim(), size, angle: Math.atan2(trm[1], trm[0]) * 180 / Math.PI, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], layer: layerNow() });
    }
    tm = mul([1, 0, 0, 1, adv, 0], tm);
  };
  const { fnArray, argsArray } = ol;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i], args = argsArray[i];
    switch (fn) {
      case OPS.save: stack.push({ ...g }); break;
      case OPS.restore: if (stack.length) g = stack.pop(); break;
      case OPS.transform: g.ctm = mul(matArg(args), g.ctm); break;
      case OPS.paintFormXObjectBegin: stack.push({ ...g }); if (Array.isArray(args?.[0]) || ArrayBuffer.isView(args?.[0])) g.ctm = mul(Array.from(args[0]), g.ctm); break;
      case OPS.paintFormXObjectEnd: if (stack.length) g = stack.pop(); break;
      case OPS.setLineWidth: g.lw = args[0]; break;
      case OPS.setGState: for (const [k, v] of args?.[0] || []) { if (k === "LW") g.lw = v; if (k === "Font" && Array.isArray(v)) g.fontSize = v[1]; } break;
      case OPS.beginText: tm = ID; tlm = ID; break;
      case OPS.setFont: g.fontSize = args[1]; break;
      case OPS.setHScale: g.hscale = (args[0] ?? 100) / 100; break;
      case OPS.setCharSpacing: g.cs = args[0]; break;
      case OPS.setWordSpacing: g.ws = args[0]; break;
      case OPS.setTextRise: g.rise = args[0]; break;
      case OPS.setLeading: g.leading = args[0]; break;
      case OPS.setTextRenderingMode: g.mode = args[0]; break;
      case OPS.setTextMatrix: tm = tlm = matArg(args); break;
      case OPS.moveText: tm = tlm = mul([1, 0, 0, 1, args[0], args[1]], tlm); break;
      case OPS.setLeadingMoveText: g.leading = -args[1]; tm = tlm = mul([1, 0, 0, 1, args[0], args[1]], tlm); break;
      case OPS.nextLine: tm = tlm = mul([1, 0, 0, 1, 0, -g.leading], tlm); break;
      case OPS.showText: case OPS.showSpacedText: showGlyphs(args[0]); break;
      case OPS.nextLineShowText: tm = tlm = mul([1, 0, 0, 1, 0, -g.leading], tlm); showGlyphs(args[0]); break;
      case OPS.nextLineSetSpacingShowText: g.ws = args[0]; g.cs = args[1]; tm = tlm = mul([1, 0, 0, 1, 0, -g.leading], tlm); showGlyphs(args[2]); break;
      case OPS.beginMarkedContentProps: {
        const p = args?.[1];
        let id = null;
        if (args?.[0] === "OC" && p) id = p.type === "OCG" ? p.id : (p.ids?.[0] ?? p.id ?? null);
        mc.push(id);
        break;
      }
      case OPS.beginMarkedContent: mc.push(null); break;
      case OPS.endMarkedContent: mc.pop(); break;
      case OPS.constructPath: {
        const paint = args?.[0];
        if (!STROKES.has(paint)) break;
        const mm = args[2];
        let box = null;
        if (mm && mm.length >= 4 && isFinite(mm[0])) {
          const c = [apply(g.ctm, mm[0], mm[1]), apply(g.ctm, mm[2], mm[1]), apply(g.ctm, mm[0], mm[3]), apply(g.ctm, mm[2], mm[3])];
          const xs = c.map(p => p[0]), ys = c.map(p => p[1]);
          box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        }
        strokes.push({ width: g.lw * scaleOf(g.ctm), box, layer: layerNow() });
        break;
      }
      default:
        if (STROKES.has(fn)) strokes.push({ width: g.lw * scaleOf(g.ctm), box: null, layer: layerNow() });
        else if (IMAGES.has(fn)) images++;
    }
  }
  return { texts, strokes, images, hidden };
}

// Points of the drawing itself that tools can snap to: the ends, corners and
// middles of its stroked lines, as [{ x, y, layer }] in PDF user space.
// Path data from pdf.js: 0 move, 1 line, 2 cubic curve, 3 quadratic curve, 4 close.
export function drawingSnapPoints(ol, OPS, limit = 300000) {
  const STROKES = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].filter(v => v !== undefined));
  const out = [], seen = new Set(), stack = [], mc = [];
  let ctm = ID;
  const layerNow = () => { for (let i = mc.length - 1; i >= 0; i--) if (mc[i]) return mc[i]; return null; };
  const add = (x, y, layer) => {
    const key = Math.round(x * 20) + "," + Math.round(y * 20) + "," + layer;
    if (!isFinite(x + y) || seen.has(key)) return;
    seen.add(key); out.push({ x, y, layer });
  };
  const { fnArray, argsArray } = ol;
  for (let i = 0; i < fnArray.length && out.length < limit; i++) {
    const args = argsArray[i];
    switch (fnArray[i]) {
      case OPS.save: stack.push(ctm); break;
      case OPS.restore: case OPS.paintFormXObjectEnd: if (stack.length) ctm = stack.pop(); break;
      case OPS.transform: ctm = mul(matArg(args), ctm); break;
      case OPS.paintFormXObjectBegin: stack.push(ctm); if (Array.isArray(args?.[0]) || ArrayBuffer.isView(args?.[0])) ctm = mul(Array.from(args[0]), ctm); break;
      case OPS.beginMarkedContentProps: { const p = args?.[1]; mc.push(args?.[0] === "OC" && p ? (p.type === "OCG" ? p.id : (p.ids?.[0] ?? p.id ?? null)) : null); break; }
      case OPS.beginMarkedContent: mc.push(null); break;
      case OPS.endMarkedContent: mc.pop(); break;
      case OPS.constructPath: {
        const path = args?.[1]?.[0];
        if (!STROKES.has(args?.[0]) || !path?.length) break;
        const layer = layerNow();
        let cur = null, start = null;
        const lineTo = (q) => {
          add(q[0], q[1], layer);
          if (cur && Math.hypot(q[0] - cur[0], q[1] - cur[1]) > 12) add((cur[0] + q[0]) / 2, (cur[1] + q[1]) / 2, layer);
          cur = q;
        };
        for (let k = 0; k < path.length;) {
          switch (path[k++]) {
            case 0: cur = start = apply(ctm, path[k], path[k + 1]); add(cur[0], cur[1], layer); k += 2; break;
            case 1: lineTo(apply(ctm, path[k], path[k + 1])); k += 2; break;
            case 2: cur = apply(ctm, path[k + 4], path[k + 5]); add(cur[0], cur[1], layer); k += 6; break;
            case 3: cur = apply(ctm, path[k + 2], path[k + 3]); add(cur[0], cur[1], layer); k += 4; break;
            case 4: if (start) lineTo(start); break;
            default: k = path.length; // unknown data: leave the rest of this path
          }
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------
// Scanned pages: estimate printed capital height from OCR word boxes.
// A word's box runs from its tallest letter to its lowest one, so the
// letters it holds say how the box height relates to the capital height
// (Arial-like proportions: caps 0.716 em, x-height 0.52, descender 0.21).
// ---------------------------------------------------------------------
const TALL = /[A-Z0-9bdfhiklt'"()[\]{}|/\\!?#%&@]/;
const DESC = /[gjpqy,;()[\]{}|/\\]/;
const SMALL = /[a-z]/;
export function capFromWord(text, h) {
  const t = String(text || "");
  if (!/[A-Za-z0-9]/.test(t) || !(h > 0)) return null;
  const tall = TALL.test(t), desc = DESC.test(t);
  if (tall && desc) return h * 0.716 / 0.926;
  if (tall) return h;
  if (desc) return h * 0.716 / 0.73;
  if (SMALL.test(t)) return h * 0.716 / 0.52;
  return null;
}

// OCR lines (word boxes in pixels of a canvas drawn at `scale` times the page in points)
// -> text items for auditPage, one per line, with `cap` in points and `dbox` in page points.
export function ocrLinesToTexts(lines, scale, minConf = 60) {
  const out = [];
  for (const line of lines || []) {
    const words = (line.words || []).filter(w => (w.conf ?? 100) >= minConf);
    const caps = words.map(w => capFromWord(w.text, (w.y1 - w.y0) / scale)).filter(v => v > 0).sort((a, b) => a - b);
    if (!caps.length) continue;
    const cap = caps[Math.floor((caps.length - 1) / 2)];
    const x0 = Math.min(...words.map(w => w.x0)) / scale, y0 = Math.min(...words.map(w => w.y0)) / scale;
    const x1 = Math.max(...words.map(w => w.x1)) / scale, y1 = Math.max(...words.map(w => w.y1)) / scale;
    out.push({ str: words.map(w => w.text).join(" "), cap, size: cap / 0.716, angle: 0, box: null, dbox: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, layer: null, ocr: true });
  }
  return out;
}

// Turn the raw runs into a report for one page.
// opts: { paper, rules, capRatio, allowedWeights, minPrint, layerName(id) }
export function auditPage(raw, opts) {
  const capRatio = opts.capRatio ?? 0.716;
  const layerName = opts.layerName || ((id) => id || "");
  const items = raw.texts.map(t => {
    const lname = layerName(t.layer);
    const cat = classifyText(t.str, lname);
    // OCR text carries a measured capital height; with "font size" chosen, convert it back
    const hmm = roundMm((t.cap ? (capRatio === 1 ? t.cap / 0.716 : t.cap) : t.size * capRatio) * MM_PER_PT);
    // OCR heights are estimates, so a scan is only flagged when it is clearly off (0.2 mm leeway)
    return { ...t, layerName: lname, cat, hmm, ...checkHeight(hmm, opts.rules[cat], t.ocr ? 0.2 : 0.05) };
  });
  const weights = new Map();
  for (const s of raw.strokes) {
    const w = roundMm(s.width * MM_PER_PT);
    if (!weights.has(w)) weights.set(w, { width: w, count: 0, layers: new Set(), boxes: [], ...checkWeight(w, opts.allowedWeights, opts.minPrint) });
    const e = weights.get(w);
    e.count++; e.layers.add(layerName(s.layer));
    if (s.box && e.boxes.length < 50) e.boxes.push(s.box);
  }
  const layers = new Map();
  const L = (id) => { const n = layerName(id); if (!layers.has(n)) layers.set(n, { name: n, texts: 0, strokes: 0, weights: new Set(), heights: new Set() }); return layers.get(n); };
  for (const t of items) { const l = L(t.layer); l.texts++; l.heights.add(t.hmm); }
  for (const s of raw.strokes) { const l = L(s.layer); l.strokes++; l.weights.add(roundMm(s.width * MM_PER_PT)); }
  return {
    images: raw.images || 0,
    hidden: raw.hidden || 0,
    ocr: raw.texts.some(t => t.ocr),
    texts: items,
    weights: [...weights.values()].sort((a, b) => a.width - b.width),
    layers: [...layers.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
