/**
 * Runs the TrustFrame engine (the same Python modules the desktop app bundles)
 * inside this browser tab with Pyodide. Nothing here talks to a server: the only
 * requests are for the Python runtime and for the engine's own source files.
 */

const PYODIDE_VERSION = "0.27.2";
const CDN = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
const ENGINE_DIR = new URL("engine/tfcore/", self.location.href).href;

const ENGINE_FILES = [
  "__init__.py", "analyze.py", "cli.py", "common.py", "compression.py", "decay.py",
  "forensics.py", "lab.py", "model_layer.py", "provenance.py", "rebuild.py",
  "signals.py", "verdict.py",
];

let pyodide = null;
let loaded = 0;
let lastPost = 0;

function post(message, transfer) {
  self.postMessage(message, transfer || []);
}

function progress() {
  const now = Date.now();
  if (now - lastPost < 120) return;
  lastPost = now;
  post({ type: "download", loaded, files: completedFiles.size, total: expectedFiles.length });
}

/** Count bytes as they arrive, so the page can show a real progress bar. */
function countDownloads() {
  const original = self.fetch.bind(self);
  self.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    const response = await original(input, init);
    if (!response.ok || !response.body || (response.headers.get("content-type") || "").includes("text/html")) {
      return response;
    }
    const reader = response.body.getReader();
    const stream = new ReadableStream({
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          if (expectedFiles.includes(url)) completedFiles.add(url);
          progress();
          return;
        }
        loaded += value.byteLength;
        progress();
        controller.enqueue(value);
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    });
    return new Response(stream, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}

let expectedFiles = [];
const completedFiles = new Set();

async function listRuntimeFiles() {
  // The lock file names the wheels; the core files have fixed names. Counting files
  // that finish is exact, unlike a byte total taken from content-length headers,
  // which report the compressed size while the browser hands us the decompressed one.
  expectedFiles = [CDN + "pyodide.js", CDN + "pyodide.asm.js", CDN + "pyodide.asm.wasm",
                   CDN + "python_stdlib.zip"];
  try {
    const lock = await (await self.fetch(CDN + "pyodide-lock.json")).json();
    for (const name of ["numpy", "pillow"]) {
      const entry = lock.packages && lock.packages[name];
      if (entry && entry.file_name) expectedFiles.push(CDN + entry.file_name);
    }
  } catch (error) {
    /* without the lock we still have the core files to count */
  }
  post({ type: "download", loaded, files: 0, total: expectedFiles.length });
}

function classify(error) {
  const detail = String((error && (error.stack || error.message)) || error);
  const low = detail.toLowerCase();
  let reason = "unknown";
  if (/out of memory|allocation failed|cannot allocate|memory access out of bounds|oom|aborted\(|table index is out of bounds|maximum call stack/.test(low)) {
    reason = "memory";
  } else if (/failed to fetch|networkerror|load failed|err_|http 4|http 5|404|offline/.test(low)) {
    reason = "network";
  } else if (/webassembly|instantiate|compile error|magic word/.test(low)) {
    reason = "wasm";
  }
  return { reason, detail: detail.slice(0, 900) };
}

async function init() {
  post({ type: "stage", text: "Downloading the analysis engine" });
  countDownloads();
  await listRuntimeFiles();

  importScripts(CDN + "pyodide.js");
  pyodide = await loadPyodide({ indexURL: CDN });

  post({ type: "stage", text: "Loading numpy and Pillow" });
  await pyodide.loadPackage(["numpy", "pillow"], {
    messageCallback: () => {},
    errorCallback: (message) => post({ type: "error", message }),
  });

  post({ type: "stage", text: "Reading the TrustFrame engine" });
  pyodide.FS.mkdirTree("/lib/tfcore");
  for (const name of ENGINE_FILES) {
    const response = await self.fetch(ENGINE_DIR + name);
    if (!response.ok) throw new Error(`engine file ${name}: HTTP ${response.status}`);
    const text = await response.text();
    if (text.includes("<html") && text.length < 4000) {
      throw new Error(`engine file ${name} came back as a web page, not source`);
    }
    pyodide.FS.writeFile("/lib/tfcore/" + name, text);
  }
  pyodide.runPython("import sys\nsys.path.insert(0, '/lib')");

  const version = pyodide.runPython("import tfcore\ntfcore.ENGINE_VERSION");
  let heapMB = null;
  try {
    heapMB = Math.round(pyodide._module.HEAP8.length / 1048576);
  } catch (error) {
    /* a number for the report, not a requirement */
  }
  post({ type: "ready", version, heapMB });
}

function extension(name, mime) {
  const lower = (name || "").toLowerCase();
  const match = lower.match(/\.(jpe?g|png|webp|gif|bmp|tiff?|avif|heic|heif)$/);
  if (match) return "." + match[1];
  const byMime = {
    "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
    "image/gif": ".gif", "image/bmp": ".bmp", "image/tiff": ".tif",
    "image/avif": ".avif", "image/heic": ".heic", "image/heif": ".heif",
  };
  return byMime[mime] || ".jpg";
}

async function analyze({ id, name, mime, buffer }) {
  try {
    const dir = `/work/${id}`;
    pyodide.FS.mkdirTree(dir);
    const path = `${dir}/input${extension(name, mime)}`;
    pyodide.FS.writeFile(path, new Uint8Array(buffer));

    pyodide.globals.set("_tf_progress", (i, total, label) => {
      post({ type: "layer", id, index: i, total, label });
    });
    const json = await pyodide.runPythonAsync(`
import json
from tfcore.analyze import analyze_file
_report = analyze_file(${JSON.stringify(path)}, artifact_dir=${JSON.stringify(dir + "/art")}, progress=_tf_progress)
json.dumps(_report)
`);
    const report = JSON.parse(json);
    // Inside the tab the file lives at a made-up path; report the name the visitor
    // chose, so the report does not talk about /work/run3/input.jpg.
    report.file.name = name || report.file.name;
    report.file.path = report.file.name;
    report.environment = "browser";

    const artifacts = [];
    for (const artifact of report.artifacts || []) {
      try {
        const bytes = pyodide.FS.readFile(artifact.path);
        artifacts.push({ id: artifact.id, label: artifact.label, bytes: bytes.buffer });
      } catch (error) {
        artifacts.push({ id: artifact.id, label: artifact.label, missing: true });
      }
    }
    post({ type: "report", id, report, artifacts }, artifacts.map((a) => a.bytes).filter(Boolean));
  } catch (error) {
    post({ type: "error", id, message: `${error && error.message ? error.message : error}` });
  }
}

async function rebuild({ id, name, mime, buffer, transform }) {
  try {
    const dir = `/work/${id}`;
    pyodide.FS.mkdirTree(dir);
    const path = `${dir}/input${extension(name, mime)}`;
    pyodide.FS.writeFile(path, new Uint8Array(buffer));

    const json = await pyodide.runPythonAsync(`
import json
from tfcore.rebuild import rebuild
_result = rebuild(${JSON.stringify(path)}, ${JSON.stringify(dir + "/out")}, transform=${JSON.stringify(transform)})
json.dumps(_result)
`);
    const result = JSON.parse(json);
    // The rebuilt file is named after the visitor's file, not the tab's scratch path.
    const base = String(name || "image").replace(/\.[^.]+$/, "") || "image";
    if (result.report && result.report.file) {
      result.report.file.name = `${base}-rebuilt.png`;
      result.report.file.path = result.report.file.name;
    }
    const rebuilt = pyodide.FS.readFile(result.output);
    post({ type: "rebuilt", id, result, bytes: rebuilt.buffer }, [rebuilt.buffer]);
  } catch (error) {
    post({ type: "error", id, message: `${error && error.message ? error.message : error}` });
  }
}

self.addEventListener("message", (event) => {
  const message = event.data || {};
  if (message.cmd === "init") init().catch((error) => post({ type: "fatal", ...classify(error) }));
  else if (message.cmd === "analyze") analyze(message);
  else if (message.cmd === "rebuild") rebuild(message);
});
