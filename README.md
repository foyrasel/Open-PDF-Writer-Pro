<div align="center">

<img src="docs/screenshots/welcome.png" width="120" alt="Open PDF Writer Pro" />

# Open PDF Writer Pro

**The free, open-source PDF reader + writer. No subscription. No account. No cloud.**

A complete desktop PDF editor and drawing markup tool for engineers. Annotate, measure
to scale, add structural symbols, run design reviews with cloud marks, rearrange pages,
fill forms and export, 100% offline, MIT licensed.

[![License: MIT](https://img.shields.io/badge/License-MIT-orange.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue)](https://github.com/foyrasel/Open-PDF-Writer-Pro/releases)
[![Electron](https://img.shields.io/badge/Electron-45-9feaf9?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![PDF.js](https://img.shields.io/badge/PDF.js-6.5-yellow)](https://mozilla.github.io/pdf.js/)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

**⭐ Star this repo if it saves you from a subscription! ⭐**

[Download for Windows](#-install) · [Run from source](#-run-from-source) · [Keyboard shortcuts](#️-keyboard-shortcuts)

</div>

---

## Why Open PDF Writer Pro?

| | **Open PDF Writer Pro** | Adobe Acrobat Reader | Foxit Free | Sumatra PDF |
|---|---|---|---|---|
| Price | **Free, MIT open source** | Free reader, paid editor | Free reader, paid editor | Free, open source |
| Annotations & drawing | ✅ all free | ⚠️ limited in free tier | ⚠️ limited in free tier | ❌ |
| Design review cloud marks | ✅ numbered issues + CSV export | 💰 Pro only | 💰 paid | ❌ |
| Page operations (rotate, extract, delete, merge, split, crop) | ✅ | 💰 Pro only | 💰 paid | ❌ |
| Full-text search | ✅ Ctrl+F, all matches highlighted | ✅ | ✅ | ✅ |
| Dark mode | ✅ | ✅ | ✅ | ⚠️ |
| Recent files | ✅ | ✅ | ✅ | ✅ |
| Works offline | ✅ 100% | ✅ | ⚠️ nags to sign in | ✅ |
| Telemetry / account required | **none** | nags to sign in | nags | none |
| Installer size | ~160 MB portable | 700 MB+ | 500 MB+ | **8 MB** |

*Comparison based on publicly documented free-tier features; last checked Nov 2026.*

> Sumatra is the right choice if you only read PDFs. Open PDF Writer Pro is for
> when you need to **mark them up, review them, and fix them** — without paying
> $180+/year for the privilege.

---

## Screenshots

**Page layouts**: single page, continuous scrolling, two pages, or two pages continuous, with zoom and full screen in the status bar:

![Page layouts](docs/screenshots/page-layouts.png)

**Measure to scale**: set the drawing scale (or calibrate from a known dimension), then
measure lengths, areas, perimeters and angles in mm, m or ft-in:

![Measure to scale](docs/screenshots/measure.png)

**Engineering markup**: supports, point loads, UDLs, moments, north arrow, callouts,
review clouds and stamps:

![Engineering markup](docs/screenshots/engineering.png)

**Drawing review tools**: rebar with bends and hooks, move text, text size, instruction notes, revision triangles, counts, openings and review stamps:

![Drawing review tools](docs/screenshots/review-tools.png)

**Drawing audit**: printed text heights, line weights and layers checked against the paper size, with each finding one click away:

![Drawing audit](docs/screenshots/drawing-audit.png)

**Fill in forms you receive** and place your signature, then save a copy that stays fillable:

![Fill in forms](docs/screenshots/fill-forms.png)

**Design review with cloud marks** — numbered issue badges, status tracking, comments:

![Design review](docs/screenshots/design-review.png)

**Full-text search (Ctrl+F)** with all matches highlighted, and **dark mode**:

<p align="center">
  <img src="docs/screenshots/search.png" width="49%" alt="Search" />
  <img src="docs/screenshots/dark-mode.png" width="49%" alt="Dark mode" />
</p>

**OCR for scanned PDFs**: read English and Bangla scans, then search, highlight and copy their text:

![OCR on a scanned page](docs/screenshots/ocr.png)

**Comments sidebar** — every note, reply, and review issue in one list:

<p align="center">
  <img src="docs/screenshots/comments.png" width="70%" alt="Comments sidebar" />
</p>

---

## Features

### Reading & navigation
- Open, read, zoom (25–600%), rotate view, thumbnails sidebar, bookmarks
- **Page layouts** — single page, continuous scrolling, two pages side by side, and two pages continuous, from the status bar or the View tab
- **Status bar zoom** — slider, preset menu, Fit width and Fit page, plus **full screen** reading (`F11`)
- **Select and copy text** with the Select Text tool (`I`), including text added by OCR
- **Links and contents** — click links inside the PDF to jump to the page, and open the PDF's own table of contents in the Marks panel
- **Remembers where you were** — each file reopens at the page and zoom you left it
- **Full-text search (Ctrl+F)** — every match highlighted, jump with `Enter`/`F3`, case toggle
- **Dark mode** — the app goes dark, your document stays readable
- **Recent files** — last 10 documents, one click to reopen (start screen + Home tab)
- **Keyboard-first** — every tool is one key away (see table below)

### Annotating & markup
- Highlight, underline, strikethrough (with color, width, opacity controls)
- Sticky notes, text boxes, 8 stamps (Approved, Draft, Final, Confidential, …)
- Drawing: pen (freehand), rectangle, ellipse, line, arrow, cloud, eraser, fill toggle
- Undo/redo, comments with replies, accept/reject status per comment

### Markup & Measure tab (new in v2.6)
- One tab with the clipboard, formatting, callouts, drawing, measuring, stamps and symbols
- **Straight lines like AutoCAD**: hold `Shift`, or turn on **Ortho** (`F8`), for level and upright lines; **Polar** (`F10`) locks to 15° steps. The buttons are also in the status bar
- **Nine callouts**: box, circle or triangle, with an arrow, a cloud box or a cloud around any outline
- **Highlighter pen and highlight box** that also work on scans
- **Formatting**: line ends (arrow, open arrow, dot, slash), fill colour and opacity, text colour, bold and no border
- **Cut, copy and paste** markups, also onto another page

### Measure to scale (new in v2.2)
- **Length, perimeter, area, angle and circle** tools with live readouts on the drawing
- **Drawing scale per page**: pick 1:50, 1:100, 1/4" = 1'-0" and more, type a custom scale, or **calibrate** by clicking both ends of a known dimension
- Units: mm, cm, m, ft-in, ft, in, switchable at any time
- **Snap to drawing and markups**: points snap to line ends, corners and middles in the PDF and on your markups (hold `Alt` to turn off for one point)
- **Measurements list** with total length and area across pages, exported to CSV

### Review tools inside AutoCAD (new)

Prefer to mark up the DWG itself? The [AutoCAD add-on](autocad-addon/README.md) has callouts, numbered review clouds,
highlighters, measuring, stamps and an issue list. It is new and has not been tried in a real AutoCAD yet.

### Engineering markup (new in v2.2)
- Structural symbols: pinned, roller and fixed supports, point load, UDL, moment, north arrow
- Dimension lines, callouts with a leader, cloud polygons, polylines and polygons
- **Rebar marks**: straight bar, L bend, 135° hook, U bar, lap splice and stirrup or tie, each with a bar label like `3-T16 @150`; flip the bend side in the panel
- **Bar dots and donuts**: click each bar cut in a section (filled dot) or mark it with a donut; the Symbol size slider sets the size
- **Bar callout**: a dot on the bar and a leader to the bar text on a line, like `3-T20 (TOP)`; the tool stays on and remembers the last text, so a row of callouts is quick
- **Drawing marks**: grid bubble, detail mark, section cut, level mark, weld symbol and bolt group
- **Drawing review marks**: move text (box the text, then click where it goes), text size, instruction note, insert text caret, missing dimension, checked and wrong marks, numbered revision triangles, count marks with a running total, slab or wall opening, and a hatched delete mark
- **Review stamps**: Approved, Approved as noted, Revise and resubmit, Not approved and For information
- Every markup can be selected, moved, resized, restyled, duplicated (`Ctrl+D`) and nudged with the arrow keys
- **Markups sidebar** with filters (measurements, review, text, symbols, shapes, forms)
- **Layers sidebar** to hide or show each kind of markup

### Design review (Acrobat/Bluebeam-style)
- **Cloud + Note** — draw a cloud around an issue; it gets an auto-numbered badge and opens a comment panel
- **Review cloud polygon** — the same numbered issue, drawn around any outline; right-click to finish
- **Cloud only** — visual grouping without a comment
- **Floating draw toolbar** (`Shift+T` or View → Draw Toolbar) — the drawing tools in a small bar you can drag anywhere over the page
- Issue lifecycle: 🔴 open → 🟢 accepted / 🔴 rejected / 🔵 completed
- **Review List** — table of all issues and revision triangles with click-to-navigate
- **Export CSV/TXT** — share the issue register with the project team

### Drawing audit before printing
- **Tools → Drawing Audit** (also on the Engineering tab) checks a CAD sheet the way it will print
- **Text and dimension heights** in printed mm against the paper size (A0 to A4 and ANSI), using the ISO 3098 / BS 8888 minimums: titles, dimensions and notes each have their own limits, and you can set your own
- **Line weights**: every weight used, with lines that are off the AutoCAD or ISO pen list, too thin to print well, or hairlines flagged
- **Layers** that AutoCAD wrote into the PDF, with the text, lines and weights on each, and layers that mix line weights
- **Scanned drawings and printed PDFs**: a scan's text heights are read from the picture with OCR (estimates, good to about 0.2 mm; line weights can't be measured on a scan), and PDFs made with Microsoft Print to PDF are read like CAD plots
- Click any finding to jump to it, **Mark issues on the drawing** to turn the findings into review marks, or **Export CSV** for the report

### Scanned PDFs (OCR, new)
- **Tools → OCR** reads the words in scanned pages, in **English, Bangla, or both**
- The text is added invisibly behind the scan: **search (Ctrl+F), highlight and copy** then work on it, and it stays in the saved PDF
- **Copy Text** (drag over any text) and **Page Text** (copy a whole page)
- Runs fully offline on your computer; nothing is uploaded
- Opening a scan shows a hint in the status bar

### Writing on PDFs you receive
- **Edit Text** (Annotate or Edit tab): click a line of text to change it; the old words are covered in white and your text goes on top in the same size and colour (the old words stay in the file underneath)
- **Fill in forms**: text boxes, checkboxes, radio buttons and lists in a received PDF become fillable over the page; Save writes the answers into the PDF's own fields, so the copy stays fillable
- **Signature** (Home or Edit tab): draw it, type it, or load a scan (the white paper is made see-through), then click to place it and drag its corners to size it; you can keep it on this computer for next time
- **Blank pages**: insert one or more, the same size as the current page or A4, A3, Letter or Legal
- **Images to PDF**: turn photos or scans (PNG, JPEG, WebP, BMP, GIF) into a new PDF, each as its own page, at the image size or fitted to A4 or Letter, or add them to the end of the open PDF

### Page operations (saved into the PDF)
- Rotate pages, extract pages by range, delete, insert from another PDF, move, split, merge, crop
- Markups move with their pages when you rotate, delete, insert or reorder pages

### Editing & output
- Add text, whiteout, embed images, edit document metadata (title, author, keywords)
- Form fields: text, checkbox, radio, signature
- Save a copy with all markups burned in as vector graphics (sticky notes stay as real PDF comments, form fields as real fields)
- Export pages as PNG or single-page PDFs with markups · export a markups CSV · print just the pages

---

## 📦 Install

### iPad (and any browser)
1. Open **https://foyrasel.github.io/Open-PDF-Writer-Pro/** in Safari
2. Tap **Share** → **Add to Home Screen**. It opens full screen like an app and works offline after the first visit
3. **Open** picks a PDF from Files; **Save** downloads the marked copy to Files → Downloads
- With an **Apple Pencil**, the Pencil draws and your finger scrolls; pinch with two fingers to zoom. Without a Pencil your finger draws. Change it under **View → Finger**
- Polylines, polygons, clouds and areas show **Finish**, **Undo point** and **Cancel** buttons while you draw
- Runs entirely on the iPad; nothing is uploaded

### Windows installer (recommended)
1. Download **`OpenPDFWriter-Setup-2.6.0.exe`** from [Releases](https://github.com/foyrasel/Open-PDF-Writer-Pro/releases)
2. Run it, pick where to install, and finish. You get Start menu and desktop shortcuts, and
   **Open PDF Writer** appears in *Open with* for every PDF
3. Uninstall any time from Windows Settings → Apps

> Windows may show "Windows protected your PC" because the app isn't code-signed yet.
> Click **More info** → **Run anyway**.

### Windows (portable, no install)
1. Download **`OpenPDFWriter-Portable-2.6.0.zip`** from [Releases](https://github.com/foyrasel/Open-PDF-Writer-Pro/releases)
2. Right-click → **Extract All…**
3. Double-click **`Open PDF Writer.exe`**

> If the app flashes and closes on launch, install the
> [Microsoft Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe) (one time).

### Run from source (Windows / macOS / Linux)
```bash
git clone https://github.com/foyrasel/Open-PDF-Writer-Pro.git
cd Open-PDF-Writer-Pro/electron-app
npm install
npm start
```

### Release on GitHub
1. Set the new version in `electron-app/package.json` and add `docs/release-notes/v<version>.md`
2. On the **Actions** tab, open **Build release** and press **Run workflow**
3. When it finishes, open **Releases**: a draft with the installer and zip is waiting. Check it and press **Publish release**

### Build your own binaries
```bash
cd electron-app
npm run dist:win     # Windows installer (setup .exe) and portable .zip (build on Windows, or Linux with wine)
npm run dist:mac     # macOS .dmg
npm run dist:linux   # Linux .AppImage
```

---

## ⌨️ Keyboard shortcuts

| Keys | Action | Keys | Action |
|---|---|---|---|
| `Ctrl+O` / `Ctrl+S` | Open / Save | `V` / `H` | Select / Hand |
| `Ctrl+F` | **Find text** | `U` / `W` / `S` | Highlight / Underline / Strike |
| `Enter` / `Shift+Enter` | Next / previous match | `N` / `T` | Sticky note / Text box |
| `F3` / `Shift+F3` | Next / previous match | `P` / `R` / `O` | Pen / Rectangle / Ellipse |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo | `L` / `A` / `C` | Line / Arrow / Cloud |
| `Ctrl+=` / `Ctrl+-` | Zoom in / out | `D` / `E` | Cloud + Note / Eraser |
| `←` / `→` | Previous / next page | `Delete` | Delete selected annotation |
| `M` / `K` | Measure length / Callout | `Ctrl+D` | Duplicate selected markup |
| Right-click / `Enter` / double-click | Finish a polyline, polygon, cloud polygon, area or perimeter | `Backspace` | Remove the last point while drawing |
| `I` | Select and copy text | `F11` | Full screen |
| `Shift+T` | Floating draw toolbar | | |
| `Space` / `Shift+Space` | Scroll down / up | `PgUp` / `PgDn` | Previous / next page |
| `Shift` (drawing) | Straight level or upright line | `Alt` (drawing) | Turn off snapping |
| `F8` / `F10` | Ortho / Polar 15° on or off | `Ctrl+X` / `C` / `V` | Cut / copy / paste a markup |
| `Esc` | Cancel the tool or close dialogs | `Ctrl+/` | Show all shortcuts |

---

## Design review workflow (30 seconds)

1. Open your drawing or spec (`Ctrl+O`)
2. **Annotate tab → Cloud + Note** (`D`) — drag a cloud around a problem area
3. Type the issue description in the panel that opens
4. Repeat for every issue — each gets the next number badge automatically
5. **Review List** — see all issues, jump to any of them
6. **Export CSV** — send the issue register to your team
7. As issues are resolved, set each one to Accepted / Rejected / Completed — the badge color updates on the drawing

---

## Measuring a drawing (30 seconds)

1. Open the drawing and go to the **Measure** tab
2. Pick the drawing scale for the page (for example 1:100), or press **Calibrate** and click both ends of a dimension you know
3. Press **Length** (`M`) and click two points, or **Area** and click around an outline, then `Enter`
4. Open the **Markups** sidebar and filter by Measurements to see totals, or export them to CSV

---

## Roadmap

- [x] Full-text search with match highlighting (v2.1)
- [x] Dark mode (v2.1)
- [x] Recent files (v2.1)
- [x] Design review cloud marks with numbered issues (v2.1)
- [x] Measure to scale with calibration, areas and angles (v2.2)
- [x] Structural symbols, callouts and dimension lines (v2.2)
- [ ] Keep markups editable after saving (save as PDF annotations, not flattened)
- [ ] PDF compare (diff two revisions side by side)
- [x] OCR for scanned documents, English and Bangla (v2.3)
- [x] Windows installer with Open with for PDFs (v2.3)
- [x] Continuous and two-page views, text selection, links and table of contents (v2.4)
- [x] Fill existing form fields, signatures, blank pages and images to PDF (v2.4)
- [x] Drawing audit and drawing review tools (v2.4)
- [x] iPad and browser version with Apple Pencil, offline (v2.5)
- [x] Ortho and Polar modes, snap to drawing, and the Markup & Measure tab (v2.6)
- [ ] Multi-language UI (help wanted!)
- [ ] Auto-update & code signing
- [ ] winget / Homebrew distribution

---

## Contributing

Issues and pull requests are welcome! There is no framework and no build step: the UI is
`electron-app/renderer/index.html` (layout and styles), `app.mjs` (the app) and
`markup-geometry.mjs` (measuring and drawing maths, with unit tests in `electron-app/test`).
Just edit and `npm start`, and run `npm test` before a pull request. See [CONTRIBUTING.md](CONTRIBUTING.md).

**Good first issues:** multi-language UI, new stamp types, macOS/Linux packaging & testing,
unit tests for the PDF operations.

## Tech stack

- **Electron 45** — cross-platform desktop shell
- **PDF.js 6.5** (Mozilla) — PDF rendering + text extraction
- **pdf-lib 1.17** — programmatic PDF manipulation
- **tesseract.js 6** — offline OCR (English and Bangla data bundled)
- Zero other runtime dependencies and no build step

## Known limitations

- **Password protection**: pdf-lib cannot encrypt PDFs; use [qpdf](https://github.com/qpdf/qpdf) (`qpdf --encrypt user owner 256 -- in.pdf out.pdf`)
- **Editing existing text**: PDFs don't support true text editing. **Edit Text** covers the old words in white and puts your text on top; the old words stay in the file underneath
- **iPad**: the web version can't open recent files or save over the original; Save downloads a new copy to Files
- **OCR accuracy** depends on the scan: clean, straight scans at 200 to 300 dpi read best. Handwriting and sideways pages aren't read. Check important numbers before relying on them
- **Saved markups are flattened**: Save writes a copy with markups drawn into the page, so they can't be moved again after reopening (sticky notes and form fields stay editable). Keep the original file for further edits.
- **Symbols in saved text**: the standard PDF fonts can't show every character, so on save `≥` becomes `>=`, `σ` becomes `sigma` and so on. On screen everything shows as typed.

## License

MIT © Open PDF Writer contributors — free for personal and commercial use.
