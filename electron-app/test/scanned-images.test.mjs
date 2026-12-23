import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import * as pdfjs from "../renderer/pdf.min.mjs";

// Newer JavaScript that PDF.js uses and Node 22 lacks
Promise.try ??= (fn, ...args) => new Promise((r) => r(fn(...args)));
for (const C of [Map, WeakMap]) C.prototype.getOrInsertComputed ??= function (k, fn) { if (!this.has(k)) this.set(k, fn(k)); return this.get(k); };
Uint8Array.prototype.toHex ??= function () { return Buffer.from(this).toString("hex"); };

pdfjs.GlobalWorkerOptions.workerSrc = new URL("../renderer/pdf.worker.min.mjs", import.meta.url).href;

// A 64 x 64 page image with a white square in the middle, in the fax (CCITT G4) format office scanners use
const FAX = "JqB4b/////yC43////////////////////+P////8AEAEA==";

function faxPdf() {
  const img = Buffer.from(FAX, "base64"), draw = "64 0 0 64 0 0 cm /I Do";
  const objs = [
    "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 64 64]/Contents 4 0 R/Resources<</XObject<</I 5 0 R>>>>>>",
    `<</Length ${draw.length}>>stream\n${draw}\nendstream`,
    `<</Type/XObject/Subtype/Image/Width 64/Height 64/BitsPerComponent 1/ColorSpace/DeviceGray/Filter/CCITTFaxDecode/DecodeParms<</K -1/Columns 64/Rows 64>>/Length ${img.length}>>stream\n${img.toString("latin1")}\nendstream`,
  ];
  let s = "%PDF-1.7\n"; const at = [];
  objs.forEach((o, i) => { at.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = s.length;
  s += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("")}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  return new Uint8Array(Buffer.from(s, "latin1"));
}

test("Fax-compressed scans decode with the bundled decoder", async () => {
  const doc = await pdfjs.getDocument({ data: faxPdf(), verbosity: 0, wasmUrl: fileURLToPath(new URL("../renderer/wasm/", import.meta.url)) }).promise;
  const page = await doc.getPage(1), ol = await page.getOperatorList();
  const i = ol.fnArray.indexOf(pdfjs.OPS.paintImageXObject);
  assert.ok(i >= 0, "the page draws its image");
  const img = await new Promise((r) => page.objs.get(ol.argsArray[i][0], r));
  assert.ok(img?.data, "the image was decoded");
  const bit = (x, y) => (img.data[y * 8 + (x >> 3)] >> (7 - (x & 7))) & 1;
  assert.deepEqual([bit(2, 2), bit(32, 32), bit(60, 60)], [0, 1, 0]);
  await doc.loadingTask.destroy();
});
