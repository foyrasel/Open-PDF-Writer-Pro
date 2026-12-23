// Unit tests for the measuring and drawing maths. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import * as G from "../renderer/markup-geometry.mjs";

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test("paper points to real length at a drawing scale", () => {
  near(G.paperPtToRealMm(72, 1), 25.4);
  // 6000 mm at 1:100 is 60 mm on paper, which is 170.08 pt
  near(G.paperPtToRealMm(60 / G.PT_TO_MM, 100), 6000, 1e-9);
});

test("polygon area, perimeter and centroid", () => {
  const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  near(G.polygonArea(sq), 100);
  near(G.polylineLength(sq), 30);
  near(G.polylineLength(sq, true), 40);
  const c = G.polygonCentroid(sq); near(c.x, 5); near(c.y, 5);
});

test("angle at a vertex", () => {
  near(G.angleAt({ x: 10, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 10 }), 90);
  near(G.angleAt({ x: 10, y: 0 }, { x: 0, y: 0 }, { x: -10, y: 0 }), 180);
});

test("scale parsing, labels and snapping to a standard scale", () => {
  assert.equal(G.parseScale("1:100"), 100);
  assert.equal(G.parseScale("1/50"), 50);
  assert.equal(G.parseScale("200"), 200);
  assert.equal(G.parseScale("abc"), null);
  assert.equal(G.parseScale("1:0"), null);
  assert.equal(G.scaleLabel(100), "1:100");
  assert.equal(G.nearestStandardScale(100.05), 100);
  assert.equal(G.nearestStandardScale(137), null);
});

test("unit conversion and length formatting", () => {
  near(G.toMm(6, "m"), 6000);
  near(G.toMm(1, "ft"), 304.8);
  assert.ok(Number.isNaN(G.toMm(1, "furlong")));
  assert.equal(G.formatLength(10583.33, "mm"), "10,583 mm");
  assert.equal(G.formatLength(10583.33, "m"), "10.583 m");
  assert.equal(G.formatFeetInches(304.8 * 12 + 25.4 * 4 + 25.4 * 3 / 8), "12'-4 3/8\"");
  assert.equal(G.formatArea(112.007e6, "m"), "112.007 m²");
});

test("measurement labels match what the app shows", () => {
  const ratio = 100;
  const dim = G.measureValues({ kind: "dimension", x: 100, y: 650, x2: 400, y2: 650 }, ratio, "mm");
  assert.equal(dim.label, "10,583 mm");
  const area = G.measureValues({ kind: "area", points: [{ x: 100, y: 200 }, { x: 400, y: 200 }, { x: 400, y: 500 }, { x: 100, y: 500 }] }, ratio, "mm");
  assert.equal(area.label, "112.007 m²");
  assert.equal(area.detail, "Perimeter 42,333 mm");
  const ang = G.measureValues({ kind: "angle", points: [{ x: 0, y: 10 }, { x: 0, y: 0 }, { x: 10, y: 0 }] }, ratio, "mm");
  assert.equal(ang.label, "90.0°");
});

test("text for the saved PDF keeps engineering symbols readable", () => {
  assert.deepEqual(G.toWinAnsi("Ø16 @ 150 c/c"), { text: "Ø16 @ 150 c/c", replaced: 0 });
  assert.equal(G.toWinAnsi("σ ≥ 0.85 fc").text, "sigma >= 0.85 fc");
  assert.equal(G.toWinAnsi("Δ ≤ L/250").text, "Delta <= L/250");
  assert.equal(G.toWinAnsi("line1\nline2").text, "line1\nline2");
});

test("cloud and arrow paths are well formed", () => {
  const cloud = G.cloudPath(0, 0, 100, 50);
  assert.match(cloud, /^M/);
  assert.ok(!/NaN/.test(cloud));
  const arrow = G.arrowHeadPath({ x: 0, y: 0 }, { x: 50, y: 0 }, 8);
  assert.ok(!/NaN/.test(arrow));
});

test("every structural symbol draws without NaN", () => {
  for (const k of Object.keys(G.SYMBOLS)) {
    const shapes = G.symbolShapes(k, 100, 100, 30, 28);
    assert.ok(Array.isArray(shapes) && shapes.length > 0, k);
    assert.ok(!/NaN/.test(JSON.stringify(shapes)), k);
  }
});

test("Ortho keeps lines exactly level or upright and Polar uses 15° steps", () => {
  const o = { x: 10, y: 20 };
  assert.deepEqual(G.snapAngle(o, { x: 110, y: 45 }, 90), { x: 110, y: 20 });
  assert.deepEqual(G.snapAngle(o, { x: 0, y: 90 }, 90), { x: 10, y: 90 });
  assert.deepEqual(G.snapAngle(o, { x: -90, y: 21 }, 15), { x: -90, y: 20 });
  const p = G.snapAngle(o, { x: 110, y: 78 }, 15); // near 30°
  near(Math.atan2(p.y - o.y, p.x - o.x) * 180 / Math.PI, 30, 1e-9);
});

test("callout leaders meet the balloon's outline", () => {
  assert.deepEqual(G.calloutAnchor("rect", 0, 0, 100, 20, { x: 150, y: 10 }), { x: 100, y: 10 });
  const e = G.calloutAnchor("ellipse", 0, 0, 100, 50, { x: 200, y: 25 });
  near(e.x, 100); near(e.y, 25);
  assert.deepEqual(G.calloutAnchor("triangle", 0, 0, 100, 50, { x: 50, y: 90 }), { x: 50, y: 50 });
  // the text rectangle's top corners sit on the triangle's sides
  assert.deepEqual(G.calloutTextRect("triangle", 0, 0, 100, 50), { x: 25, y: 25, w: 50, h: 25 });
});

test("cloud arcs bulge outward whichever way the outline was drawn", () => {
  const minY = (d) => Math.min(...[...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(m => +m[2]));
  const sq = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }, { x: 0, y: 60 }];
  for (const d of [G.cloudPath(0, 0, 60, 60), G.cloudPolygonPath(sq), G.cloudPolygonPath([...sq].reverse())]) assert.ok(minY(d) < -2);
});
