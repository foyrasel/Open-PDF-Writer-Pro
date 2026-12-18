// Screenshot driver: loads the real app, opens a PDF, captures the README screenshots.
// Usage: xvfb-run -a npx electron shot-driver.cjs <pdf-path> <out-dir>
// The screenshots in docs/screenshots use a one-page A3 framing plan drawn at 1:100.
const { app, BrowserWindow } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const args = process.argv.slice(1).filter(a => !a.startsWith("-") && !a.endsWith("shot-driver.cjs"));
const pdfPath = args[0] || "/tmp/sample.pdf";
const outDir = args[1] || "/tmp/shots";
fs.mkdirSync(outDir, { recursive: true });

let win;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const js = (code) => win.webContents.executeJavaScript(code, true);

app.commandLine.appendSwitch("no-sandbox");
// Fresh profile: no recent files or saved settings in the screenshots.
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "opdf-shots-")));
app.whenReady().then(async () => {
  win = new BrowserWindow({
    width: 1400, height: 900,
    webPreferences: {
      contextIsolation: true, nodeIntegration: false, sandbox: false,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));

  win.webContents.on("did-finish-load", async () => {
    try {
      await sleep(1200);
      await js(`if (document.body.classList.contains("dark")) toggleDarkMode()`);
      await sleep(300);
      await shot("welcome.png");

      const b64 = fs.readFileSync(pdfPath).toString("base64");
      await js(`loadPdfFromBase64(${JSON.stringify(b64)}, ${JSON.stringify(path.basename(pdfPath))}, ${JSON.stringify(pdfPath)})`);
      await sleep(1500);
      await js(`(async () => { State.author = "R. Engineer"; await fitPage(); setPageScale([1], 100); })()`);
      await sleep(800);

      // Markups are placed in page points, measured from the top-left of the page.
      await js(`(() => {
        const t = new Date().toISOString(), A = (o) => addAnnotation({ id: o.id || Math.random().toString(36).slice(2), author: "R. Engineer", createdAt: t, pageNumber: 1, opacity: 1, strokeWidth: 1.5, dash: "solid", fontSize: 10, ...o }, { select: false });
        A({ kind: "dimension", color: "#2563eb", x: 140, y: 380, x2: 310.08, y2: 380 });
        A({ kind: "dimension", color: "#2563eb", x: 310.08, y: 380, x2: 480.16, y2: 380 });
        A({ kind: "dimension", color: "#2563eb", x: 690, y: 692, x2: 690, y2: 550.3 });
        A({ id: "area1", kind: "area", color: "#16a34a", fill: "#16a34a", points: [{x:310.08,y:550.3},{x:480.16,y:550.3},{x:480.16,y:692},{x:310.08,y:692}] });
        A({ kind: "perimeter", color: "#9333ea", points: [{x:480.16,y:408.5},{x:650.24,y:408.5},{x:650.24,y:550.3}] });
        A({ kind: "angle", color: "#ea580c", points: [{x:140,y:280},{x:140,y:220},{x:210,y:180}] });
      })()`);
      await sleep(500);
      await js(`(() => { UI.switchTab("measure"); const a = State.annotations.area1; selectAnnotation(a.id); UI.showProperties(a.id); UI.switchSidebar("markups"); })()`);
      await sleep(300);
      await js(`fitPage()`);
      await sleep(900);
      await shot("measure.png");

      await js(`(() => {
        UI.closeRightPanel(); selectAnnotation(null);
        for (const id of Object.keys(State.annotations)) delete State.annotations[id];
        const t = new Date().toISOString(), A = (o) => addAnnotation({ id: o.id || Math.random().toString(36).slice(2), author: "R. Engineer", createdAt: t, pageNumber: 1, opacity: 1, strokeWidth: 2, dash: "solid", fontSize: 10, ...o }, { select: false });
        A({ kind: "symbol", sym: "pin", color: "#dc2626", x: 140, y: 692, size: 28, rotation: 0, label: "" });
        A({ kind: "symbol", sym: "roller", color: "#dc2626", x: 310.08, y: 692, size: 28, rotation: 0, label: "" });
        A({ kind: "symbol", sym: "fixed", color: "#dc2626", x: 650.24, y: 692, size: 28, rotation: 0, label: "" });
        A({ kind: "udl", color: "#2563eb", x: 140, y: 545, x2: 310.08, y2: 545, size: 22, label: "w = 25 kN/m" });
        A({ kind: "symbol", sym: "pointload", color: "#2563eb", x: 395, y: 545, size: 34, rotation: 0, label: "P = 120 kN" });
        A({ kind: "symbol", sym: "moment", color: "#9333ea", x: 565, y: 548, size: 28, rotation: 0, label: "M = 45 kNm" });
        A({ kind: "symbol", sym: "north", color: "#111827", x: 760, y: 230, size: 40, rotation: 0, label: "" });
        A({ id: "rc1", kind: "cloud_review", color: "#ea580c", x: 455, y: 380, width: 60, height: 60, issueNumber: 1, reviewStatus: "open", body: "Column C1 at B-3 clashes with the duct. Check the offset." });
        A({ id: "rc2", kind: "cloud_review", color: "#16a34a", x: 190, y: 420, width: 120, height: 45, issueNumber: 2, reviewStatus: "accepted", body: "Slab thickness 150 confirmed." });
        A({ kind: "callout", color: "#dc2626", strokeWidth: 1.5, x: 395, y: 552, bx: 560, by: 600, bw: 150, bh: 36, text: "Increase B2 to 300x700\\nfor 120 kN point load", fontSize: 10 });
        A({ kind: "stamp", color: "#16a34a", x: 985, y: 150, width: 120, height: 40, text: "Reviewed", sub: "R. Engineer", fontSize: 14, rotation: 0 });
        State.nextIssueNumber = 3;
        UI.switchTab("engineering"); UI.switchSidebar("comments");
      })()`);
      await sleep(900);
      await shot("engineering.png");

      await js(`(() => { selectAnnotation("rc1"); UI.openCommentPanel("rc1"); UI.switchTab("annotate"); })()`);
      await sleep(800);
      await shot("design-review.png");

      await js(`(async () => {
        UI.closeRightPanel(); selectAnnotation(null); UI.switchTab("home"); UI.switchSidebar("thumbs");
        openSearch();
        document.getElementById("searchInput").value = "300x600";
        await runSearch();
      })()`);
      await sleep(1200);
      await shot("search.png");

      await js(`toggleDarkMode()`);
      await sleep(700);
      await shot("dark-mode.png");
      await js(`UI.switchSidebar("comments")`);
      await sleep(600);
      await shot("comments.png");
      await js(`toggleDarkMode()`);

      console.log("SCREENSHOTS_DONE");
      process.exit(0);
    } catch (e) {
      console.error("DRIVER_ERROR", e);
      process.exit(1);
    }
  });
});

async function shot(name) {
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, name), img.toPNG());
  console.log("captured", name, img.getSize());
}
