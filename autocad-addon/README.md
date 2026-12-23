# Review Tools for AutoCAD

Autodesk Design Review style markup, used directly on the drawing in AutoCAD.

**Not yet tried in a real AutoCAD.** The commands are tested in a simulator (see Tests). Try them on a copy of a drawing first.

## Install (Windows)

1. Close AutoCAD.
2. If you downloaded a zip, right-click it, choose **Properties**, tick **Unblock** if it is there, then extract it.
3. Press **Win + R**, type `%APPDATA%\Autodesk\ApplicationPlugins` and press Enter. Create the `ApplicationPlugins` folder if it is missing.
4. Copy the whole `ReviewTools.bundle` folder into it.
5. Start AutoCAD and open a drawing. Type `RV` for the tool window, or `RVBAR` for the toolbar.

If AutoCAD doesn't know the `RV` command, type `APPLOAD` and load `ReviewTools.bundle\Contents\ReviewTools.lsp`.

Made for full AutoCAD 2013 and later on Windows. AutoCAD LT 2024 and later can run AutoLISP, but the toolbar may not work there: use `RV`. Older AutoCAD LT can't run it.

## Tools

| Group | Commands |
|---|---|
| Callouts with an arrow | `RVBOX` `RVCIR` `RVTRI` |
| Callouts with a cloud box | `RVCBOX` `RVCCIR` `RVCTRI` |
| Callouts with a cloud around any outline | `RVPBOX` `RVPCIR` `RVPTRI` |
| Numbered issues | `RVISSUE` (box cloud), `RVPISSUE` (any outline), `RVREV` (revision triangle) |
| Draw | `RVCLOUD` cloud, `RVNOTE` text, `RVHL` highlight box, `RVHLP` highlighter |
| Measure | `RVLEN` length, `RVPER` path length, `RVAREA` area and perimeter, `RVANG` angle |
| Check marks | `RVTICK` right, `RVCROSS` wrong, `RVDIMQ` missing dimension, `RVCOUNT` count, `RVDEL` delete, `RVMOVE` move |
| Stamps | `RVSTAMP`, with your login name and the date |
| Issue list | `RVLIST` zoom to an issue and set Open, Accepted, Rejected or Completed. `RVCSV` exports for Excel |
| Manage | `RVSIZE` text height, `RVSHOW` show or hide marks, `RVCLEAR` erase all marks |

AutoCAD's own **Ortho (F8)**, **Polar (F10)**, **Shift** and **object snaps (F3)** work while you pick points.

Every mark goes on the `REVIEW` layer; the drafter's objects are not changed. The draftsman sees the marks as ordinary objects without installing anything.
Areas are given in m² when the drawing's units are millimetres. In a layout, draw inside a viewport to measure real sizes.

## Tests

```bash
pip install ezdxf
python3 autocad-addon/test/test_review_tools.py
```

This runs the commands in a small simulator and checks the objects they make. It does not cover AutoCAD's own dialogs and toolbar. `make_icons.py` redraws the toolbar icons.
