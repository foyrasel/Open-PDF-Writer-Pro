# Contributing to Open PDF Writer Pro

Thanks for helping build a free PDF editor! 🎉

## Getting started

```bash
git clone https://github.com/foyrasel/Open-PDF-Writer-Pro.git
cd Open-PDF-Writer-Pro/electron-app
npm install
npm start        # launches the app
```

## How the code is laid out

There is no framework and no build step: edit a file, restart `npm start`, done.

| File | Role |
|---|---|
| `renderer/index.html` | Page layout and all CSS |
| `renderer/app.mjs` | The app: ribbon, viewer, markup tools, sidebars, dialogs, saving |
| `renderer/ocr.mjs` | Offline OCR with tesseract.js (`renderer/ocr/` holds the engine and the English and Bangla data); `app.mjs` writes the result into the PDF as invisible text |
| `renderer/markup-geometry.mjs` | Pure maths for markups: scales, units, lengths, areas, angles, symbol and cloud paths |
| `test/*.test.mjs` | Unit tests for `markup-geometry.mjs` (`npm test`) |
| `main.cjs` | Electron main process — menus, native dialogs, IPC |
| `preload.cjs` | The sandbox bridge exposing `window.electronAPI` |

## Things to know before you change code

- **Annotation coordinates** are stored in display points (PDF points, 1/72") with a
  top-left origin at zoom 1, after the page's own rotation and crop are applied.
  Screen positions are derived at render time, and the same geometry (`prims()`) draws
  both the on-screen SVG and the saved PDF, so they always match.
- **Measurements** use the page's scale from `State.pageScales` (1 = not set).
- **Search highlights** use `pdfjsLib.Util.transform(viewport.transform, item.transform)`
  to map text items onto the current viewport — see `renderSearchHighlights()`.
- **Saving** flattens markups into the PDF with pdf-lib (`buildOutputPdf()`), using
  the inverse of each page's viewport transform. Text goes through `G.toWinAnsi()` first.
- Keep the UI strings in English; i18n is coming (help wanted!).

## Taking screenshots

```bash
npm run shots    # headless capture of docs/screenshots/*.png (needs Xvfb on Linux)
```

## Pull requests

1. Keep PRs focused — one feature or fix per PR
2. Run `npm test`, and test on a real PDF, including **Save** (markups must burn in correctly)
3. Update `README.md` if you add a user-visible feature
4. Screenshots for new UI are very welcome

## Good first issues

- Multi-language UI (strings are currently inline in `app.mjs`)
- New stamp types / annotation styles
- macOS & Linux packaging and testing
- Unit tests for page operations (extract/split/merge with pdf-lib)

## Reporting bugs

Please include: OS version, the PDF (if shareable), what you clicked, and what
happened vs. what you expected. Console output helps (`npm run dev`).
