// Offline cache for the web version (iPad and other browsers). The desktop app doesn't use it.
// The build stamps VERSION on each deploy, so a new version replaces the old files.
const VERSION = "__BUILD__";
const CACHE = "opdf-" + VERSION;
const CORE = [
  "./", "./index.html", "./app.mjs", "./markup-geometry.mjs", "./drawing-audit.mjs", "./ocr.mjs",
  "./pdf.min.mjs", "./pdf.worker.min.mjs", "./pdf-lib.min.js", "./fontkit.umd.min.js", "./regenerator-runtime.js",
  "./wasm/jbig2.wasm", "./wasm/openjpeg.wasm", "./wasm/qcms_bg.wasm",
  "./fonts/noto-sans-bengali.woff", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("opdf-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Files come from the cache first; anything else (the OCR engine and its language data) is cached the first time it loads.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === "basic") c.put(req, res.clone());
    return res;
  }));
});
