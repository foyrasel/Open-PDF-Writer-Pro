import { test } from "node:test";
import assert from "node:assert/strict";
import * as A from "../renderer/drawing-audit.mjs";

// a stand-in for pdf.js's OPS table
const OPS = { save: 10, restore: 11, transform: 12, setLineWidth: 2, stroke: 20, closeStroke: 21, fillStroke: 24, constructPath: 91,
  beginText: 31, endText: 32, setFont: 37, setTextMatrix: 42, moveText: 40, showText: 44, showSpacedText: 45,
  beginMarkedContentProps: 70, endMarkedContent: 71, beginMarkedContent: 69, setGState: 9, setHScale: 35,
  setCharSpacing: 33, setWordSpacing: 34, setTextRise: 39, setLeading: 36, setLeadingMoveText: 41, nextLine: 43,
  nextLineShowText: 46, nextLineSetSpacingShowText: 47, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, setTextRenderingMode: 38, paintImageXObject: 85 };
const mm = (v) => v / A.MM_PER_PT;
const glyphs = (s) => [...s].map(c => ({ unicode: c, width: 600, isSpace: c === " " }));

test("paper sizes are recognised either way round", () => {
  assert.equal(A.matchPaper(420, 297).id, "A3");
  assert.equal(A.matchPaper(594, 841).id, "A1");
  assert.equal(A.matchPaper(300, 300), null);
});

test("text is sorted into titles, dimensions and notes", () => {
  assert.equal(A.classifyText("7000"), "dim");
  assert.equal(A.classifyText("2'-6\""), "dim");
  assert.equal(A.classifyText("Ø16 @150"), "dim");
  assert.equal(A.classifyText("DRAWING NO. S-201"), "title");
  assert.equal(A.classifyText("FIRST FLOOR", "TITLE"), "title");
  assert.equal(A.classifyText("COVER 40 MM"), "note");
  assert.equal(A.classifyText("ANY", "S-DIMS"), "dim");
});

test("height limits follow the paper", () => {
  const a1 = A.presetRules("A1"), a0 = A.presetRules("A0"), a4 = A.presetRules("A4");
  assert.equal(a1.note.min, 2.5); assert.equal(a0.note.min, 3.5); assert.equal(a4.title.min, 5);
  assert.equal(A.checkHeight(1.8, a1.note).status, "small");
  assert.equal(A.checkHeight(2.5, a1.note).status, "ok");
  assert.equal(A.checkHeight(9, a1.note).status, "big");
});

test("line weights: standard, odd, thin and hairline", () => {
  assert.equal(A.checkWeight(0.35).status, "ok");
  assert.equal(A.checkWeight(0.42).status, "odd");
  assert.equal(A.checkWeight(0.05).status, "thin");
  assert.equal(A.checkWeight(0).status, "hair");
  assert.equal(A.checkWeight(0.42, []).status, "ok");
});

test("operator list: widths, text sizes and layers come out in printed units", () => {
  const fn = [], args = [];
  const op = (f, a = null) => { fn.push(f); args.push(a); };
  op(OPS.beginMarkedContentProps, ["OC", { type: "OCG", id: "5R" }]);
  op(OPS.setLineWidth, [mm(0.5)]);
  op(OPS.constructPath, [OPS.stroke, [], [0, 0, 100, 0]]);
  op(OPS.endMarkedContent);
  // a scaled block: width 0.5 at half scale prints at 0.25
  op(OPS.save); op(OPS.transform, [0.5, 0, 0, 0.5, 0, 0]); op(OPS.setLineWidth, [mm(0.5)]);
  op(OPS.constructPath, [OPS.stroke, [], [0, 0, 10, 10]]); op(OPS.restore);
  // fill only: not counted
  op(OPS.constructPath, [22, [], [0, 0, 1, 1]]);
  op(OPS.beginMarkedContentProps, ["OC", { type: "OCG", id: "6R" }]);
  op(OPS.beginText); op(OPS.setFont, ["F1", mm(2.5) / 0.716]); op(OPS.moveText, [100, 200]); op(OPS.showText, [glyphs("COVER 40")]);
  op(OPS.endText); op(OPS.endMarkedContent);
  const raw = A.analyzeOperatorList({ fnArray: fn, argsArray: args }, OPS);
  assert.equal(raw.strokes.length, 2);
  assert.equal(A.roundMm(raw.strokes[0].width * A.MM_PER_PT), 0.5);
  assert.equal(A.roundMm(raw.strokes[1].width * A.MM_PER_PT), 0.25);
  assert.equal(raw.strokes[0].layer, "5R");
  assert.equal(raw.texts.length, 1);
  assert.equal(raw.texts[0].str, "COVER 40");
  assert.equal(raw.texts[0].layer, "6R");
  assert.ok(raw.texts[0].box[0] >= 99 && raw.texts[0].box[0] <= 101);
  const rep = A.auditPage(raw, { rules: A.presetRules("A3"), allowedWeights: A.CAD_LINEWEIGHTS, minPrint: 0.13, layerName: (id) => ({ "5R": "S-BEAM", "6R": "S-TEXT" })[id] || "" });
  assert.equal(rep.texts[0].hmm, 2.5);
  assert.equal(rep.texts[0].status, "ok");
  assert.deepEqual(rep.weights.map(w => w.width), [0.25, 0.5]);
  assert.deepEqual(rep.layers.map(l => l.name), ["", "S-BEAM", "S-TEXT"]);
});

test("a scanned page reports its images and nothing to measure", () => {
  const O = { ...OPS, paintImageXObject: 85 };
  const raw = A.analyzeOperatorList({ fnArray: [O.save, O.transform, O.paintImageXObject, O.restore], argsArray: [null, [842, 0, 0, 595, 0, 0], ["img_p0_1", 3300, 2300], null] }, O);
  assert.equal(raw.images, 1);
  assert.equal(raw.texts.length + raw.strokes.length, 0);
  assert.equal(A.auditPage(raw, { rules: A.presetRules("A3"), allowedWeights: [], minPrint: 0.13 }).images, 1);
});

test("matrices given as one typed array (Microsoft Print to PDF) are read too", () => {
  const raw = A.analyzeOperatorList({
    fnArray: [OPS.save, OPS.transform, OPS.beginText, OPS.setFont, OPS.setTextMatrix, OPS.showText, OPS.endText, OPS.restore],
    argsArray: [null, [new Float32Array([0.01, 0, 0, -0.01, 0, 1191])], null, ["F1", 327.68], [new Float32Array([1, 0, 0, -1, 4088, -1534])], [glyphs("BASEMENT 1")], null, null],
  }, OPS);
  assert.equal(raw.texts.length, 1);
  assert.equal(Math.round(raw.texts[0].size * 100) / 100, 3.28);
  assert.equal(raw.texts[0].str, "BASEMENT 1");
});

test("invisible text (an OCR layer over a scan) is counted but not measured", () => {
  const raw = A.analyzeOperatorList({
    fnArray: [OPS.beginText, OPS.setFont, OPS.setTextRenderingMode, OPS.setTextMatrix, OPS.showText, OPS.endText, OPS.paintImageXObject],
    argsArray: [null, ["F1", 10], [3], [1, 0, 0, 1, 10, 10], [glyphs("HIDDEN")], null, ["img1", 100, 100]],
  }, OPS);
  assert.equal(raw.texts.length, 0);
  assert.equal(raw.hidden, 1);
  assert.equal(raw.images, 1);
});

test("OCR word boxes give the capital height from the letters they hold", () => {
  assert.equal(A.capFromWord("BEAM", 30), 30);
  assert.equal(Math.round(A.capFromWord("area", 26) * 10) / 10, 35.8);
  assert.equal(Math.round(A.capFromWord("typ", 30) * 10) / 10, 23.2);
  assert.equal(A.capFromWord("--", 30), null);
  // a line of words 28 px tall on a canvas drawn at 4x: 7 pt cap -> 2.47 mm
  const texts = A.ocrLinesToTexts([{ words: [{ text: "ALL", x0: 40, y0: 100, x1: 90, y1: 128, conf: 95 }, { text: "REBAR", x0: 100, y0: 100, x1: 180, y1: 128, conf: 95 }, { text: "x", x0: 200, y0: 100, x1: 210, y1: 160, conf: 10 }] }], 4);
  assert.equal(texts.length, 1);
  assert.equal(texts[0].str, "ALL REBAR");
  assert.equal(texts[0].cap, 7);
  assert.deepEqual(texts[0].dbox, { x: 10, y: 25, w: 35, h: 7 });
  const rep = A.auditPage({ texts, strokes: [], images: 1 }, { rules: A.presetRules("A3"), capRatio: 0.716, allowedWeights: [] });
  assert.equal(rep.texts[0].hmm, 2.47);
  assert.equal(rep.ocr, true);
});

test("OCR heights get 0.2 mm leeway before they are flagged", () => {
  const rules = A.presetRules("A3");
  const t = (cap, ocr) => ({ str: "7000", cap, size: cap / 0.716, box: null, layer: null, ocr });
  const rep = A.auditPage({ texts: [t(2.37 / A.MM_PER_PT, true), t(2.2 / A.MM_PER_PT, true)], strokes: [] }, { rules, capRatio: 0.716, allowedWeights: [] });
  assert.deepEqual(rep.texts.map(x => x.status), ["ok", "small"]);
});

test("snap points: ends, corners and middles of stroked lines, moved by the current transform", () => {
  const O = { save: 10, restore: 11, transform: 12, stroke: 20, fill: 22, constructPath: 91 };
  const line = new Float32Array([0, 0, 0, 1, 100, 0]), box = new Float32Array([0, 0, 0, 1, 10, 0, 1, 10, 10, 1, 0, 10, 4]);
  const pts = A.drawingSnapPoints({
    fnArray: [O.save, O.transform, O.constructPath, O.restore, O.constructPath, O.constructPath],
    argsArray: [null, [2, 0, 0, 2, 5, 5], [O.stroke, [line], null], null, [O.stroke, [box], null], [O.fill, [new Float32Array([0, 77, 77, 1, 88, 88])], null]],
  }, O).map(p => [p.x, p.y]);
  assert.deepEqual(pts, [[5, 5], [205, 5], [105, 5], [0, 0], [10, 0], [10, 10], [0, 10]]);
});
