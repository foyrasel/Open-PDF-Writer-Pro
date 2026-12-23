// Open PDF Writer — Electron main process
const { app, BrowserWindow, dialog, ipcMain, shell, Menu } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

const APP_VERSION = "2.6.0";
let mainWindow = null;
let rendererReady = false;
let pendingOpen = null;      // a PDF path to open once the renderer is ready
let allowClose = false;
let closing = false;

async function confirmClose() {
  const win = mainWindow;
  if (!win) return;
  let dirty = false;
  try { dirty = await win.webContents.executeJavaScript("typeof window.isDirty === 'function' && window.isDirty()", true); } catch { dirty = false; }
  if (dirty) {
    const { response } = await dialog.showMessageBox(win, {
      type: "warning", title: "Unsaved markups",
      message: "Save your markups before closing?",
      detail: "Markups that are not saved will be lost.",
      buttons: ["Save…", "Close without saving", "Cancel"], defaultId: 0, cancelId: 2, noLink: true,
    });
    if (response === 2) return;
    if (response === 0) {
      let saved = false;
      try { saved = await win.webContents.executeJavaScript("window.saveForClose ? window.saveForClose() : false", true); } catch { saved = false; }
      if (!saved) return; // save was cancelled or failed: keep the window open
    }
  }
  allowClose = true;
  if (!win.isDestroyed()) win.close();
}

// One window only: a second launch (e.g. double-clicking another PDF) hands its file to us.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => {
    const p = pdfFromArgs(argv);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    if (p) openPath(p);
  });
}

// macOS: file dropped on the dock icon or opened from Finder.
app.on("open-file", (e, p) => { e.preventDefault(); openPath(p); });

function pdfFromArgs(argv) {
  const args = (argv || []).slice(app.isPackaged ? 1 : 2);
  return args.find(a => typeof a === "string" && a.toLowerCase().endsWith(".pdf") && fs.existsSync(a)) || null;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400, height: 900, minWidth: 800, minHeight: 600,
    title: "Open PDF Writer",
    backgroundColor: "#fff7ed",
    autoHideMenuBar: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  rendererReady = false;
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  // Dropping a file onto the window must never navigate away from the app.
  mainWindow.webContents.on("will-navigate", (e) => e.preventDefault());

  // Closing with unsaved markups: offer Save, Close without saving or Cancel.
  // The close is stopped first (it can't be stopped after an await), then the
  // window closes for real once the answer allows it.
  mainWindow.on("close", (e) => {
    if (allowClose || !mainWindow) return;
    e.preventDefault();
    if (closing) return;
    closing = true;
    confirmClose().finally(() => { closing = false; });
  });
  mainWindow.on("closed", () => { mainWindow = null; allowClose = false; });
}

function send(channel, payload) {
  if (mainWindow) mainWindow.webContents.send(channel, payload);
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ label: app.name, submenu: [{ role: "about" }, { type: "separator" }, { role: "quit" }] }] : []),
    { label: "File", submenu: [
      { label: "Open PDF…", accelerator: "CmdOrCtrl+O", click: () => openPdfDialog() },
      { label: "Save a Copy with Markups…", accelerator: "CmdOrCtrl+S", click: () => send("menu:save") },
      { label: "Print…", accelerator: "CmdOrCtrl+P", click: () => send("menu:print") },
      { type: "separator" },
      { label: "Find…", accelerator: "CmdOrCtrl+F", click: () => send("menu:find") },
      { type: "separator" },
      isMac ? { role: "close" } : { role: "quit" },
    ] },
    { label: "Edit", submenu: [
      { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" },
    ]},
    { label: "View", submenu: [
      { role: "reload" },
      { type: "separator" }, { role: "togglefullscreen" },
      { type: "separator" }, { role: "toggleDevTools" },
    ]},
    { label: "Help", submenu: [
      { label: "Keyboard Shortcuts", accelerator: "CmdOrCtrl+/", click: () => send("menu:shortcuts") },
      { label: "About", click: () => {
        dialog.showMessageBox(mainWindow, {
          type: "info", title: "About", message: "Open PDF Writer v" + APP_VERSION,
          detail: "Free, open-source PDF reader, writer and engineering markup tool.\nMeasure to scale, clouds, callouts, stamps, structural symbols, review lists, page operations and forms.\nBuilt with Electron + PDF.js + pdf-lib.\nMIT License.",
          buttons: ["OK"],
        });
      }},
    ]},
  ]));
}

async function readPdf(filePath) {
  const buffer = await fs.promises.readFile(filePath);
  // Send a plain Uint8Array: structured clone keeps it binary (no base64 or arrays).
  return { fileName: path.basename(filePath), filePath, bytes: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength) };
}

async function pickPdf() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Open PDF", properties: ["openFile"],
    filters: [{ name: "PDF files", extensions: ["pdf"] }],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
}

async function openPdfDialog() {
  if (!mainWindow) return;
  const p = await pickPdf();
  if (p) openPath(p);
}

async function openPath(filePath) {
  if (!mainWindow || !rendererReady) { pendingOpen = filePath; return; }
  try {
    send("pdf:loaded", await readPdf(filePath));
  } catch (err) {
    dialog.showErrorBox("Could not open file", `${filePath}\n\n${err.message}`);
  }
}

ipcMain.on("renderer:ready", () => {
  rendererReady = true;
  if (pendingOpen) { const p = pendingOpen; pendingOpen = null; openPath(p); }
});

ipcMain.handle("dialog:open-pdf", async () => {
  if (!mainWindow) return null;
  const p = await pickPdf();
  if (!p) return null;
  return readPdf(p);
});

// Reopen a recent file by absolute path (renderer passes a path it previously opened)
ipcMain.handle("file:open-recent", async (_evt, filePath) => {
  try {
    if (!mainWindow) return null;
    if (typeof filePath !== "string" || !path.isAbsolute(filePath) || !filePath.toLowerCase().endsWith(".pdf")) return null;
    return await readPdf(filePath);
  } catch {
    return null; // file moved or deleted
  }
});

const FILTERS = {
  pdf: [{ name: "PDF files", extensions: ["pdf"] }],
  csv: [{ name: "CSV files", extensions: ["csv"] }],
  txt: [{ name: "Text files", extensions: ["txt"] }],
  png: [{ name: "PNG images", extensions: ["png"] }],
};

function startFolder(nearPath) {
  if (typeof nearPath === "string" && path.isAbsolute(nearPath)) {
    const dir = path.dirname(nearPath);
    if (fs.existsSync(dir)) return dir;
  }
  return app.getPath("documents");
}

function safeName(name, fallback) {
  const base = path.basename(String(name || fallback)).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
  return base || fallback;
}

// Save one file. The dialog starts next to the open PDF, and replacing the open PDF needs a yes.
ipcMain.handle("dialog:save-pdf", async (_evt, bytes, suggestedName, nearPath) => {
  if (!mainWindow) return null;
  const name = safeName(suggestedName, "output.pdf");
  const ext = path.extname(name).slice(1).toLowerCase();
  const result = await dialog.showSaveDialog(mainWindow, {
    title: "Save",
    defaultPath: path.join(startFolder(nearPath), name),
    filters: FILTERS[ext] || [{ name: "All files", extensions: ["*"] }],
  });
  if (result.canceled || !result.filePath) return null;
  if (typeof nearPath === "string" && path.resolve(result.filePath) === path.resolve(nearPath)) {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: "warning", title: "Replace the original?",
      message: "This replaces the PDF you opened.",
      detail: "Markups are flattened into the page and can't be edited after saving. Keep a copy if you may need to change them.",
      buttons: ["Cancel", "Replace"], defaultId: 0, cancelId: 0,
    });
    if (response !== 1) return null;
  }
  try {
    await fs.promises.writeFile(result.filePath, Buffer.from(bytes));
  } catch (err) {
    const locked = ["EBUSY", "EPERM", "EACCES"].includes(err.code);
    return { error: locked ? `${path.basename(result.filePath)} is open in another program or the folder is read-only. Close it there, or save under another name.` : err.message };
  }
  return result.filePath;
});

// Save several files at once: ask for a folder once, never overwrite.
ipcMain.handle("dialog:save-files", async (_evt, files, nearPath) => {
  if (!mainWindow || !Array.isArray(files) || files.length === 0) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Choose a folder to save " + files.length + " files",
    defaultPath: startFolder(nearPath),
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const folder = result.filePaths[0];
  const written = [];
  for (const f of files) {
    const name = safeName(f && f.name, "file");
    const ext = path.extname(name), stem = path.basename(name, ext);
    let target = path.join(folder, name), n = 1;
    while (fs.existsSync(target)) target = path.join(folder, `${stem} (${n++})${ext}`);
    await fs.promises.writeFile(target, Buffer.from(f.bytes));
    written.push(target);
  }
  return { folder, files: written };
});

app.whenReady().then(() => {
  buildMenu();
  const p = pdfFromArgs(process.argv);
  if (p) pendingOpen = p;
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
