import { app } from "electron";
import path from "node:path";
import fs from "node:fs";
import { spawn } from "node:child_process";

export type EngineResult = {
  engine_version: string;
  count: number;
  reports: any[];
};

function engineRoot(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, "engine");
  return path.join(app.getAppPath(), "engine");
}

export function engineCommand(): { cmd: string; args: string[]; cwd: string } {
  const root = engineRoot();
  if (app.isPackaged) {
    const exe = process.platform === "win32" ? "tf-core.exe" : "tf-core";
    return { cmd: path.join(root, exe), args: [], cwd: root };
  }
  const script = path.join(root, "tf_core.py");
  const python = process.platform === "win32" ? "python" : "python3";
  return { cmd: python, args: [script], cwd: root };
}

export function artifactDir(): string {
  const dir = path.join(app.getPath("userData"), "artifacts");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function analyze(
  paths: string[],
  onProgress?: (done: number, total: number, file: string) => void,
): Promise<EngineResult> {
  const { cmd, args, cwd } = engineCommand();
  const out = artifactDir();
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, [...args, "--analyze", ...paths, "--out-dir", out, "--progress"], {
      cwd,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => {
      const text = d.toString();
      stderr += text;
      for (const line of text.split(/\r?\n/)) {
        const m = line.match(/^PROGRESS (\d+) (\d+) (.*)$/);
        if (m && onProgress) onProgress(Number(m[1]), Number(m[2]), m[3]);
      }
    });
    child.on("error", (err) => reject(new Error(`Engine failed to start: ${err.message}`)));
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`Engine exited with code ${code}. ${stderr.slice(0, 400)}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout) as EngineResult);
      } catch (err) {
        reject(new Error(`Engine returned unreadable output. ${String(err)}`));
      }
    });
  });
}

export function engineVersion(): Promise<string> {
  const { cmd, args, cwd } = engineCommand();
  return new Promise((resolve) => {
    const child = spawn(cmd, [...args, "--version"], { cwd, windowsHide: true });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.on("close", () => {
      try {
        resolve(JSON.parse(stdout).engine_version ?? "unknown");
      } catch {
        resolve("unknown");
      }
    });
    child.on("error", () => resolve("unavailable"));
  });
}

function runJson(extraArgs: string[], onProgress?: (done: number, total: number, label: string) => void): Promise<any> {
  const { cmd, args, cwd } = engineCommand();
  const out = artifactDir();
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, [...args, ...extraArgs, "--out-dir", out, "--progress"], { cwd, windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => {
      const text = d.toString();
      stderr += text;
      for (const line of text.split(/\r?\n/)) {
        const m = line.match(/^PROGRESS (\d+) (\d+) (.*)$/);
        if (m && onProgress) onProgress(Number(m[1]), Number(m[2]), m[3]);
      }
    });
    child.on("error", (err) => reject(new Error(`Engine failed to start: ${err.message}`)));
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`Engine exited with code ${code}. ${stderr.slice(0, 400)}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (err) {
        reject(new Error(`Engine returned unreadable output. ${String(err)}`));
      }
    });
  });
}

export function runLab(imagePath: string, onProgress?: (done: number, total: number, label: string) => void) {
  return runJson(["--lab", imagePath], onProgress);
}

export function sanitizeImage(imagePath: string) {
  return runJson(["--sanitize", imagePath]);
}

export function runRebuild(imagePath: string, transform: string) {
  return runJson(["--rebuild", imagePath, "--rebuild-transform", transform]);
}
