import { test } from "node:test";
import assert from "node:assert/strict";
import * as A from "../renderer/drawing-audit.mjs";

// a stand-in for pdf.js's OPS table
const OPS = { save: 10, restore: 11, transform: 12, setLineWidth: 2, stroke: 20, closeStroke: 21, fillStroke: 24, constructPath: 91,
  beginText: 31, endText: 32, setFont: 37, setTextMatrix: 42, moveText: 40, showText: 44, showSpacedText: 45,
  beginMarkedContentProps: 70, endMarkedContent: 71, beginMarkedContent: 69, setGState: 9, setHScale: 35,
  setCharSpacing: 33, setWordSpacing: 34, setTextRise: 39, setLeading: 36, setLeadingMoveText: 41, nextLine: 43,
  nextLineShowText: 46, nextLineSetSpacingShowText: 47, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75 };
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
