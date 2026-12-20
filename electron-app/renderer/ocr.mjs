// Offline OCR for scanned pages.
// Tesseract (tesseract.js, WebAssembly) and its English and Bangla language data ship in ./ocr,
// so nothing is downloaded. The engine starts on first use and stays loaded for the session.

const BASE = new URL("./ocr/", import.meta.url).href;

export const LANGUAGES = [
  { code: "eng", label: "English" },
  { code: "ben", label: "Bangla" },
  { code: "eng+ben", label: "English and Bangla" },
];

let Tesseract = null;
let worker = null, workerLangs = "";
let onProgress = null;
let abort = null; // rejects the recognition in progress when OCR is stopped

async function getWorker(langs) {
  if (worker && workerLangs === langs) return worker;
  if (worker) { await worker.terminate().catch(() => {}); worker = null; }
  if (!Tesseract) Tesseract = (await import("./ocr/tesseract.esm.min.js")).default;
  worker = await Tesseract.createWorker(langs, Tesseract.OEM.LSTM_ONLY, {
    workerPath: BASE + "worker.min.js",
    corePath: BASE,
    langPath: BASE.replace(/\/$/, ""),
    gzip: true,
    workerBlobURL: false,
    cacheMethod: "none",
    logger: (m) => { if (onProgress && m && typeof m.progress === "number") onProgress(m.status || "", m.progress); },
  });
  // keep spaces between words as Tesseract sees them; treat the page as blocks of text
  await worker.setParameters({ preserve_interword_spaces: "1", tessedit_pageseg_mode: "3" });
  workerLangs = langs;
  return worker;
}

// Recognise one image (a canvas). Returns lines of words with boxes in the image's pixels.
// Each line: { baseline: {x0, y0, x1, y1} | null, words: [{ text, x0, y0, x1, y1, conf }] }
// opts.sparse: find scattered text, as on a drawing, instead of reading blocks of text
export async function recognize(canvas, langs, progress, opts = {}) {
  onProgress = progress || null;
  try {
    const stopped = new Promise((_, reject) => { abort = reject; });
    const w = await Promise.race([getWorker(langs || "eng"), stopped]);
    await w.setParameters({ tessedit_pageseg_mode: opts.sparse ? "11" : "3" });
    const { data } = await Promise.race([w.recognize(canvas, {}, { blocks: true, text: false, hocr: false, tsv: false }), stopped]);
    const lines = [];
    for (const block of data.blocks || []) {
      for (const para of block.paragraphs || []) {
        for (const line of para.lines || []) {
          const words = [];
          for (const wd of line.words || []) {
            const text = (wd.text || "").trim();
            if (!text || wd.confidence < 20) continue;
            words.push({ text, x0: wd.bbox.x0, y0: wd.bbox.y0, x1: wd.bbox.x1, y1: wd.bbox.y1, conf: wd.confidence });
          }
          if (words.length) lines.push({ baseline: line.baseline && line.baseline.has_baseline !== false ? line.baseline : null, words });
        }
      }
    }
    return lines;
  } finally { onProgress = null; abort = null; }
}

export async function terminate() {
  if (abort) { abort(new Error("OCR stopped")); abort = null; }
  if (worker) { const w = worker; worker = null; workerLangs = ""; await w.terminate().catch(() => {}); }
}

// Characters in the Bengali Unicode block (used to pick the font for the invisible text)
export const isBangla = (ch) => { const c = ch.codePointAt(0); return c >= 0x0980 && c <= 0x09ff; };
