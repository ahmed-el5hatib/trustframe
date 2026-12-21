/** Renders the PDF report for a saved report JSON. Used by the build checks.
 *  Usage: electron scripts/render-pdf.js report.json out.pdf
 */
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { buildReportHtml } = require("../dist-electron/report.js");

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const [, , reportPath, outPath] = process.argv;
  const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  let original;
  const ela = report.artifacts?.find((a) => a.id === "ela")?.path;
  let elaData;
  try {
    const img = require("electron").nativeImage.createFromPath(report.file.path);
    if (!img.isEmpty()) original = img.resize({ width: 520 }).toDataURL();
  } catch {}
  if (ela && fs.existsSync(ela)) {
    elaData = require("electron").nativeImage.createFromPath(ela).resize({ width: 520 }).toDataURL();
  }
  const html = buildReportHtml(report, { original, ela: elaData });
  const tmp = path.join(app.getPath("temp"), "trustframe-report-check.html");
  fs.writeFileSync(tmp, html, "utf8");
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadFile(tmp);
  const pdf = await win.webContents.printToPDF({
    pageSize: "A4",
    printBackground: true,
    margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 },
  });
  fs.writeFileSync(outPath, pdf);
  console.log("wrote", outPath, pdf.length, "bytes");
  app.quit();
});
