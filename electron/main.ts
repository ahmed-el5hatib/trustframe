import { app, BrowserWindow, dialog, ipcMain, nativeImage, shell } from "electron";
import path from "node:path";
import fs from "node:fs";
import { analyze, artifactDir, engineVersion, runLab, runRebuild, sanitizeImage } from "./engine";
import { buildCardHtml, buildReportHtml } from "./report";

let mainWindow: BrowserWindow | null = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: "#f6f6f8",
    title: "TrustFrame",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
    const demo = process.env.TRUSTFRAME_DEMO_PATHS;
    if (demo) {
      setTimeout(() => mainWindow?.webContents.send("demo:paths", demo.split(";").filter(Boolean)), 600);
      if (process.env.TRUSTFRAME_DEMO_SCROLL) {
        setTimeout(() => mainWindow?.webContents.executeJavaScript(
          `document.querySelector('.detail')?.scrollBy(0, ${Number(process.env.TRUSTFRAME_DEMO_SCROLL)})`), 42000);
      }
      if (process.env.TRUSTFRAME_DEMO_LAB) {
        setTimeout(() => mainWindow?.webContents.send("demo:lab"), 700);
      }
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("app:info", async () => ({
  version: app.getVersion(),
  engine: await engineVersion(),
  platform: process.platform,
}));

ipcMain.handle("dialog:open-images", async () => {
  const result = await dialog.showOpenDialog({
    title: "Choose images",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff", "avif", "heic", "mpo"] }],
  });
  return result.canceled ? [] : result.filePaths;
});

ipcMain.handle("dialog:open-folder", async () => {
  const result = await dialog.showOpenDialog({ title: "Choose a folder", properties: ["openDirectory"] });
  return result.canceled ? [] : result.filePaths;
});

ipcMain.handle("analyze", async (event, paths: string[]) => {
  const sender = event.sender;
  return analyze(paths, (done, total, file) => {
    sender.send("analyze:progress", { done, total, file });
  });
});

ipcMain.handle("lab:run", async (event, imagePath: string) => {
  const sender = event.sender;
  return runLab(imagePath, (done, total, label) => {
    sender.send("analyze:progress", { done, total, file: label });
  });
});

ipcMain.handle("rebuild:run", async (_event, imagePath: string, transform: string) =>
  runRebuild(imagePath, transform));

ipcMain.handle("rebuild:card", async (_event, result: any) => {
  const win = new BrowserWindow({ show: false, width: 900, height: 620, webPreferences: { offscreen: true } });
  try {
    const tmp = path.join(app.getPath("temp"), `trustframe-card-${Date.now()}.html`);
    fs.writeFileSync(tmp, buildCardHtml(result), "utf8");
    await win.loadFile(tmp);
    await new Promise((r) => setTimeout(r, 300));
    const image = await win.webContents.capturePage();
    const target = await dialog.showSaveDialog({
      title: "Save the edit-chain card",
      defaultPath: path.join(app.getPath("documents"), "trustframe-edit-chain.png"),
      filters: [{ name: "PNG image", extensions: ["png"] }],
    });
    if (target.canceled || !target.filePath) return null;
    fs.writeFileSync(target.filePath, image.toPNG());
    fs.unlinkSync(tmp);
    return target.filePath;
  } finally {
    win.destroy();
  }
});

ipcMain.handle("lab:sanitize", async (_event, imagePath: string) => sanitizeImage(imagePath));

ipcMain.handle("image:data-url", async (_event, filePath: string, maxSize?: number) => {
  try {
    const image = nativeImage.createFromPath(filePath);
    if (image.isEmpty()) return null;
    const size = image.getSize();
    const limit = maxSize ?? 1600;
    const longest = Math.max(size.width, size.height);
    const scaled = longest > limit
      ? image.resize({ width: Math.round((size.width * limit) / longest) })
      : image;
    return scaled.toDataURL();
  } catch {
    return null;
  }
});

ipcMain.handle("report:save-pdf", async (_event, report: any, images: any) => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  try {
    const html = buildReportHtml(report, images ?? {});
    const tmp = path.join(app.getPath("temp"), `trustframe-report-${Date.now()}.html`);
    fs.writeFileSync(tmp, html, "utf8");
    await win.loadFile(tmp);
    const pdf = await win.webContents.printToPDF({
      pageSize: "A4",
      printBackground: true,
      margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 },
    });
    const stem = String(report?.file?.name ?? "image").replace(/\.[^.]+$/, "");
    const target = await dialog.showSaveDialog({
      title: "Save the report",
      defaultPath: path.join(app.getPath("documents"), `trustframe-${stem}.pdf`),
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (target.canceled || !target.filePath) return null;
    fs.writeFileSync(target.filePath, pdf);
    fs.unlinkSync(tmp);
    return target.filePath;
  } finally {
    win.destroy();
  }
});

ipcMain.handle("shell:show-item", async (_event, filePath: string) => {
  shell.showItemInFolder(filePath);
});

ipcMain.handle("artifacts:dir", async () => artifactDir());
