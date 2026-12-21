import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("trustframe", {
  info: () => ipcRenderer.invoke("app:info"),
  openImages: () => ipcRenderer.invoke("dialog:open-images"),
  openFolder: () => ipcRenderer.invoke("dialog:open-folder"),
  analyze: (paths: string[]) => ipcRenderer.invoke("analyze", paths),
  imageDataUrl: (filePath: string, maxSize?: number) =>
    ipcRenderer.invoke("image:data-url", filePath, maxSize),
  runLab: (imagePath: string) => ipcRenderer.invoke("lab:run", imagePath),
  rebuild: (imagePath: string, transform: string) => ipcRenderer.invoke("rebuild:run", imagePath, transform),
  saveCard: (result: any) => ipcRenderer.invoke("rebuild:card", result),
  sanitize: (imagePath: string) => ipcRenderer.invoke("lab:sanitize", imagePath),
  savePdf: (report: any, images: any) => ipcRenderer.invoke("report:save-pdf", report, images),
  showItem: (filePath: string) => ipcRenderer.invoke("shell:show-item", filePath),
  artifactsDir: () => ipcRenderer.invoke("artifacts:dir"),
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  onProgress: (cb: (p: { done: number; total: number; file: string }) => void) => {
    const handler = (_event: unknown, payload: { done: number; total: number; file: string }) => cb(payload);
    ipcRenderer.on("analyze:progress", handler);
    return () => ipcRenderer.removeListener("analyze:progress", handler);
  },
  onDemoLab: (cb: () => void) => {
    ipcRenderer.on("demo:lab", () => cb());
  },
  onDemoPaths: (cb: (paths: string[]) => void) => {
    ipcRenderer.on("demo:paths", (_event, paths: string[]) => cb(paths));
  },
});
