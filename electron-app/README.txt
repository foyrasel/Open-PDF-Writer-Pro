Open PDF Writer Pro v2.3.0
==========================

A free, open-source desktop PDF editor and drawing markup tool for engineers.
Built with Electron + PDF.js + pdf-lib. MIT License.

NEW IN v2.3 - OCR FOR SCANNED PDFs
----------------------------------
Tools tab:
  OCR        : Reads the words in scanned pages, in English, Bangla or both.
               The text is added invisibly behind the scan, so Find (Ctrl+F),
               Highlight and copying work on it, and it stays in the saved PDF.
               Runs on this computer; nothing is uploaded.
  Copy Text  : Drag over any text to copy it.
  Page Text  : Copies all the text on the current page.
Check important numbers after OCR: clean, straight scans read best, and
handwriting or sideways pages can't be read.

NEW IN v2.2 - MEASURE TO SCALE
------------------------------
Measure tab:
  Scale      : Pick the drawing scale for each page (1:50, 1:100,
               1/4" = 1'-0" and more), type a custom scale, or press
               Calibrate and click both ends of a dimension you know.
               "Apply to all pages" copies it to every page.
  Length (M) : Click two points.
  Perimeter  : Click points along a path, Enter or double-click to finish.
  Area       : Click around an outline, Enter to finish. Shows area and
               perimeter.
  Angle      : Angle between two lines.
  Circle     : Radius, diameter and area.
  Units      : mm, cm, m, ft-in, ft, in. Change them at any time.
Points snap to markup ends (hold Alt to turn off). Shift locks to 15 degrees.
Backspace removes the last point while drawing.

NEW IN v2.2 - ENGINEERING MARKUP
--------------------------------
Engineering tab: pinned, roller and fixed supports, point load, UDL, moment,
north arrow, dimension lines, callouts (K) and review clouds (D).
Draw tab: polyline, polygon and cloud polygon.
Select (V): click any markup to select it, then move it, resize it with the
handles, change its colour and style in the right panel, duplicate it
(Ctrl+D) or nudge it with the arrow keys.
Markups sidebar: every markup and measurement, with filters, total length and
total area. Layers sidebar: show or hide each kind of markup.
Tools tab: export a Markups CSV. PNG and single-page exports now include
markups.

FIXES IN v2.2
-------------
- Clicking a markup with Select now selects it; text boxes take typing
- Rotated pages show at the right size
- Saving works with symbols such as >= and sigma
- Markups move with their pages when you rotate, delete or reorder pages
- Saved markups match the screen (transparency, clouds, rotated pages)
- Sharp rendering on high-resolution screens
- You are asked before closing with unsaved markups
- Double-clicking a PDF, or "Open with", opens it in the app
- Print prints only the pages

QUICK START
-----------
1. Double-click "Open PDF Writer.exe"
2. Open a PDF (Ctrl+O or drag and drop)
3. Measure tab: set the page scale, then press Length and click two points
4. Annotate tab: Review Cloud, then drag a cloud around an issue and type it
5. Save (Ctrl+S) writes "<name>-marked.pdf" with all markups

SAVING
------
Save writes a copy with the markups drawn into the page, so they can't be
moved again after you reopen that copy (sticky notes and form fields stay
editable). Keep the original PDF if you want to keep editing. The standard PDF
fonts can't show every symbol, so in the saved copy ">=" stands in for the
greater-or-equal sign, "sigma" for the Greek letter, and so on.

KEYBOARD SHORTCUTS
------------------
Ctrl+O open · Ctrl+S save · Ctrl+F find · Ctrl+Z undo · Ctrl+Y redo
Ctrl+= / Ctrl+- zoom · Left / Right page · Esc cancel the tool
V select · H hand · M measure · K callout · D review cloud · E eraser
U highlight · N sticky note · T text box · P pen · R rectangle · A arrow
Ctrl+/ shows the full list in the app

IF THE APP CLOSES IMMEDIATELY
-----------------------------
Install Microsoft Visual C++ Redistributable (x64):
https://aka.ms/vs/17/release/vc_redist.x64.exe

SOURCE CODE
-----------
https://github.com/foyrasel/Open-PDF-Writer-Pro
