const { contextBridge, ipcRenderer, webUtils } = require("electron");

function listen(channel) {
  return (cb) => {
    const h = (_e, d) => cb(d);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  };
}

contextBridge.exposeInMainWorld("electronAPI", {
  isElectron: true,
  openPdf: () => ipcRenderer.invoke("dialog:open-pdf"),
  openRecent: (filePath) => ipcRenderer.invoke("file:open-recent", filePath),
  electronSavePdf: (bytes, suggestedName, nearPath) =>
    ipcRenderer.invoke("dialog:save-pdf", bytes, suggestedName, nearPath),
  saveFiles: (files, nearPath) => ipcRenderer.invoke("dialog:save-files", files, nearPath),
  // Real path of a file dropped on the window (needed for "Recent files").
  pathForFile: (file) => { try { return webUtils.getPathForFile(file) || null; } catch { return null; } },
  rendererReady: () => ipcRenderer.send("renderer:ready"),
  onPdfLoaded: listen("pdf:loaded"),
  onMenuSave: listen("menu:save"),
  onMenuFind: listen("menu:find"),
  onMenuPrint: listen("menu:print"),
  onMenuShortcuts: listen("menu:shortcuts"),
});
