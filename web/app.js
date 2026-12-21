import { reportBlocks, STATUS_LABEL } from "./model.js?v=1.0.8";
import { analyzeLight } from "./light.js?v=1.0.9";
import { blocksToPdf } from "./pdf.js";

const LAYER_NAMES = {
  provenance: "provenance and metadata",
  compression: "compression and file forensics",
  signals: "signal inspection",
  cfa: "CFA and demosaicing",
  jpeg_ghost: "JPEG ghost",
  spectrum: "frequency spectrum",
  ela_map: "error level and noise map",
  prnu: "PRNU",
  conformal: "conformal",
  model: "detector model",
};

const state = {
  ready: false,
  version: "",
  busy: false,
  file: null,
  report: null,
  artifacts: [],
  rebuild: null,
  nextId: 1,
  mode: "engine",
  rules: null,
  pendingFile: null,
};

const el = (id) => document.getElementById(id);
const ui = {
  drop: el("drop"),
  fileInput: el("file"),
  boot: el("boot"),
  bootBar: el("boot-bar"),
  bootText: el("boot-text"),
  status: el("status"),
  statusText: el("status-text"),
  error: el("error"),
  report: el("report"),
  actions: el("actions"),
  card: el("card"),
  cardWrap: el("card-wrap"),
  engine: el("engine-version"),
};

let worker = null;

/* ---------------------------------------------------------------- startup */

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("sw.js").catch(() => {
    /* caching is an optimisation; the page works without it */
  });
}

function startWorker() {
  const memory = navigator.deviceMemory;
  const forced = new URLSearchParams(location.search).has("force");
  if (!forced && typeof memory === "number" && memory > 0 && memory <= 2) {
    // Chrome reports the device's memory class, coarsely. At 2 GB and below the engine
    // has not survived a start in our tests, so say so instead of downloading 12 MB
    // and dying halfway.
    showFatal("lowmemory", `navigator.deviceMemory = ${memory} GB`);
    return;
  }
  worker = new Worker("worker.js");
  worker.onmessage = onWorkerMessage;
  worker.onerror = (event) => showError(`The engine worker stopped: ${event.message || "unknown error"}`);
  worker.postMessage({ cmd: "init" });
}

function onWorkerMessage(event) {
  const message = event.data || {};
  switch (message.type) {
    case "download": {
      // Progress counts files that finished, not bytes against an estimated total:
      // content-length headers report the compressed size while the browser hands us
      // the decompressed bytes, so a byte total can be passed and look broken.
      const files = message.files || 0;
      const total = message.total || 0;
      const mb = (message.loaded / 1048576).toFixed(1);
      const share = total > 0 ? files / total : 0;
      ui.bootBar.style.width = `${Math.round(5 + 55 * share)}%`;
      ui.bootText.textContent = total > 0
        ? `Downloading the analysis engine: ${files} of ${total} files, ${mb} MB received`
        : `Downloading the analysis engine: ${mb} MB received`;
      break;
    }
    case "stage": {
      ui.bootText.textContent = message.text;
      const stageProgress = { "Starting Python": 65, "Loading numpy and Pillow": 80, "Reading the TrustFrame engine": 92 };
      if (stageProgress[message.text]) ui.bootBar.style.width = `${stageProgress[message.text]}%`;
      break;
    }
    case "fatal":
      enableLightPath(message.reason).then((handled) => {
        if (!handled) showFatal(message.reason, message.detail);
      });
      break;
    case "ready":
      state.ready = true;
      state.version = message.version;
      ui.engine.textContent = `engine ${message.version}`;
      ui.bootBar.style.width = "100%";
      ui.boot.hidden = true;
      setStatus(`Engine ${message.version} ready. Drop an image, or try a sample.`);
      document.body.classList.add("ready");
      break;
    case "layer": {
      const name = LAYER_NAMES[message.label] || message.label;
      setStatus(`Layer ${message.index + 1} of ${message.total}: ${name}`);
      break;
    }
    case "report":
      state.busy = false;
      state.report = message.report;
      state.artifacts = message.artifacts || [];
      state.rebuild = null;
      renderReport();
      setStatus(`Report ready for ${message.report.file.name}.`);
      break;
    case "rebuilt":
      state.busy = false;
      state.rebuild = { result: message.result, bytes: new Uint8Array(message.bytes) };
      drawChainCard(state.rebuild.result);
      state.cardBlob = null;
      ui.card.toBlob((blob) => { state.cardBlob = blob; }, "image/png");
      ui.cardWrap.hidden = false;
      setStatus("Rebuild finished. The edit chain card and the rebuilt file are below.");
      updateActionButtons();
      break;
    case "error":
      state.busy = false;
      showError(message.message || "The engine reported an error.");
      setStatus("Something went wrong.");
      break;
    default:
      break;
  }
}

/* -------------------------------------------------------------- messaging */

function setStatus(text) {
  ui.status.hidden = false;
  ui.statusText.textContent = text;
}

function showError(text) {
  ui.error.hidden = false;
  ui.error.textContent = text;
}

function clearError() {
  ui.error.hidden = true;
  ui.error.textContent = "";
}

const FATAL_TEXT = {
  memory: {
    title: "This browser could not start the analysis engine",
    body: "It ran out of memory while starting. The engine is a full Python runtime with " +
      "numpy and Pillow inside it, and a phone gives a browser tab far less memory than a " +
      "desktop does. Nothing was uploaded and nothing was lost.",
    hint: "Try again on a desktop browser, or use the desktop app, which does the same work " +
      "with the memory it needs.",
  },
  wasm: {
    title: "This browser could not start the analysis engine",
    body: "WebAssembly did not run here, so the engine could not load. Some browsers and " +
      "locked-down modes block it.",
    hint: "Try a current desktop Chrome, Edge, Firefox or Safari, or use the desktop app.",
  },
  network: {
    title: "The analysis engine could not be downloaded",
    body: "The page could not fetch the engine files. Nothing about your image was sent anywhere.",
    hint: "Check the connection and reload the page.",
  },
  lowmemory: {
    title: "This device looks too small to run the analysis engine",
    body: "The browser reports 2 GB of memory or less. The engine is a full Python runtime " +
      "with numpy and Pillow inside it, and it has not started successfully on a device " +
      "that small. Nothing was uploaded.",
    hint: "The desktop app does the same work and is the reliable path on a phone-sized " +
      "device. If you want to try anyway, it may still fail.",
  },
  unknown: {
    title: "The analysis engine stopped while starting",
    body: "It failed before it could read anything, so no report was produced and no image left this tab.",
    hint: "Reload the page. If it happens again, the technical detail below says where it stopped.",
  },
};

function showFatal(reason, detail) {
  const text = FATAL_TEXT[reason] || FATAL_TEXT.unknown;
  state.busy = false;
  ui.boot.hidden = true;
  ui.status.hidden = true;
  const panel = el("fatal");
  if (!panel) {
    showError(`${text.title}. ${text.body}`);
    return;
  }
  el("fatal-title").textContent = text.title;
  el("fatal-body").textContent = text.body;
  el("fatal-hint").textContent = text.hint;
  el("fatal-detail").textContent = detail || "(no detail reported)";
  const force = el("fatal-force");
  if (force) force.hidden = reason !== "lowmemory";
  panel.hidden = false;
  panel.scrollIntoView({ behavior: "smooth", block: "center" });
}

/* ------------------------------------------------------------------ input */

async function handleFile(file) {
  if (!file) return;
  clearError();
  if (state.mode === "light") {
    await analyzeWithLight(file);
    return;
  }
  if (!state.ready) {
    showError("The engine is still starting. Try again in a moment.");
    return;
  }
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|gif|bmp|tiff?|avif|heic|heif)$/i.test(file.name)) {
    showError(`${file.name} does not look like an image file.`);
    return;
  }
  if (state.busy) return;

  state.busy = true;
  state.file = file;
  state.pendingFile = file;
  state.report = null;
  state.rebuild = null;
  ui.cardWrap.hidden = true;
  ui.report.innerHTML = "";
  ui.actions.hidden = true;
  setStatus(`Reading ${file.name}\u2026`);

  const buffer = await file.arrayBuffer();
  const id = `run${state.nextId++}`;
  const copy = buffer.slice(0);
  worker.postMessage(
    { cmd: "analyze", id, name: file.name, mime: file.type, buffer: copy },
    [copy],
  );
}

async function loadSample(path, label) {
  clearError();
  setStatus(`Loading ${label}\u2026`);
  try {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const name = path.split("/").pop();
    await handleFile(new File([blob], name, { type: "image/jpeg" }));
  } catch (error) {
    showError(`Could not load the sample: ${error.message}`);
  }
}

function wireInputs() {
  ui.fileInput.addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    if (file) handleFile(file);
    event.target.value = "";
  });

  for (const button of document.querySelectorAll("[data-sample]")) {
    button.addEventListener("click", () => loadSample(button.dataset.sample, button.dataset.label || "the sample"));
  }

  const zone = ui.drop;
  ["dragenter", "dragover"].forEach((name) => {
    zone.addEventListener(name, (event) => {
      event.preventDefault();
      zone.classList.add("over");
    });
  });
  ["dragleave", "drop"].forEach((name) => {
    zone.addEventListener(name, (event) => {
      event.preventDefault();
      zone.classList.remove("over");
    });
  });
  zone.addEventListener("drop", (event) => {
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) handleFile(file);
  });
  // The "choose a file" button lives inside the zone, so it needs its own handler:
  // the zone's handler skips buttons to keep the sample links from opening the picker.
  const browse = el("browse");
  if (browse) {
    browse.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      ui.fileInput.click();
    });
  }
  zone.addEventListener("click", (event) => {
    if (event.target.closest("[data-sample]")) return;
    ui.fileInput.click();
  });
  zone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      ui.fileInput.click();
    }
  });

  window.addEventListener("paste", (event) => {
    const items = event.clipboardData && event.clipboardData.files;
    if (items && items.length) handleFile(items[0]);
  });
}

/* -------------------------------------------------------------- light path */

async function loadRules() {
  if (state.rules) return state.rules;
  const response = await fetch("light-rules.json");
  if (!response.ok) throw new Error(`light-rules.json: HTTP ${response.status}`);
  state.rules = await response.json();
  return state.rules;
}

async function enableLightPath(reason) {
  try {
    await loadRules();
  } catch (error) {
    return false;
  }
  state.mode = "light";
  ui.engine.textContent = "light path";
  ui.boot.hidden = true;
  ui.status.hidden = true;
  const panel = el("fatal");
  if (panel) panel.hidden = true;
  const banner = el("light-banner");
  if (banner) {
    banner.hidden = false;
    el("light-reason").textContent = reason === "memory"
      ? "The full engine ran out of memory starting in this browser."
      : "The full engine could not start in this browser.";
  }
  const pending = state.pendingFile;
  state.pendingFile = null;
  if (pending) await analyzeWithLight(pending);
  else setStatus("Light path ready: drop an image, or try a sample.");
  return true;
}

async function analyzeWithLight(file) {
  clearError();
  state.busy = true;
  setStatus(`Reading ${file.name} with the light path\u2026`);
  try {
    const rules = await loadRules();
    const bytes = await file.arrayBuffer();
    state.file = file;
    state.report = await analyzeLight(bytes, file.name, rules);
    state.artifacts = [];
    state.rebuild = null;
    renderReport();
    setStatus(`Report ready for ${file.name}, from the light path.`);
  } catch (error) {
    showError(`The light path could not read this file: ${error.message}`);
  } finally {
    state.busy = false;
  }
}

/* --------------------------------------------------------------- reporting */

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function blocksToHtml(blocks) {
  const parts = [];
  for (const block of blocks) {
    if (block.kind === "header") {
      parts.push(`<div class="r-head">
        <div><div class="r-brand">Trust<span>Frame</span></div>
        <div class="r-sub">${escapeHtml(block.subtitle)}</div></div>
        <div class="r-meta">${block.meta.filter(Boolean).map((m) => `<div>${escapeHtml(m)}</div>`).join("")}</div>
      </div>`);
    } else if (block.kind === "verdict") {
      parts.push(`<section class="r-verdict">
        <div class="r-scores">
          <div class="r-big gen">${Math.round(block.generated)}%</div>
          <div class="r-split">
            <div class="r-bar"><div class="gen" style="width:${block.generated}%"></div><div class="auth" style="width:${block.authentic}%"></div></div>
            <div class="r-bar-label">AI-generated ${Math.round(block.generated)}% \u00b7 authentic ${Math.round(block.authentic)}%</div>
          </div>
          <div class="r-big auth">${Math.round(block.authentic)}%</div>
        </div>
        <div class="r-label">${escapeHtml(block.label)}</div>
        <div class="r-confidence">Confidence: ${escapeHtml(block.confidence)}</div>
        <p class="r-sentence">${escapeHtml(block.sentence)}</p>
        <p class="r-disclaimer">${escapeHtml(block.disclaimer)}</p>
      </section>`);
    } else if (block.kind === "figures") {
      parts.push(`<div class="r-figures">${block.figures
        .filter((f) => f && f.src)
        .map((f) => `<figure><img src="${f.src}" alt="${escapeHtml(f.label)}"><figcaption>${escapeHtml(f.label)}</figcaption></figure>`)
        .join("")}</div>`);
    } else if (block.kind === "section") {
      const findings = (block.findings || []).map((f) => `<li class="finding ${escapeHtml(f.strength || "info")}">
          <div class="finding-title">${escapeHtml(f.title)}${f.points ? ` <span class="pts">${f.points > 0 ? "+" : ""}${f.points}</span>` : ""}</div>
          ${f.detail ? `<div class="finding-detail">${escapeHtml(f.detail)}</div>` : ""}
        </li>`).join("");
      const metrics = (block.metrics || []).length
        ? `<table class="metrics">${block.metrics.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join("")}</table>`
        : "";
      parts.push(`<section class="r-section">
        <div class="r-section-head">
          <div><h3>${escapeHtml(block.title)}</h3><div class="r-status">${escapeHtml(block.status)}</div></div>
          <div class="r-score">${escapeHtml(block.scoreText)}</div>
        </div>
        ${block.summary ? `<p class="r-summary">${escapeHtml(block.summary)}</p>` : ""}
        ${findings ? `<ul class="findings">${findings}</ul>` : ""}
        ${metrics}
        ${block.note ? `<p class="r-note">${escapeHtml(block.note)}</p>` : ""}
      </section>`);
    } else if (block.kind === "limits") {
      parts.push(`<section class="r-limits"><h3>${escapeHtml(block.title)}</h3>
        <ul>${(block.items || []).map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul></section>`);
    } else if (block.kind === "footer") {
      parts.push(`<div class="r-foot">${block.lines.map((l) => `<div>${escapeHtml(l)}</div>`).join("")}</div>`);
    }
  }
  return parts.join("");
}

function currentFigures() {
  const figures = [];
  if (state.originalUrl) figures.push({ label: "The analysed file", src: state.originalUrl });
  const ela = state.artifacts.find((a) => a.id === "ela" && a.url);
  if (ela) figures.push({ label: "Error level analysis, amplified", src: ela.url });
  return figures;
}

function renderReport() {
  for (const artifact of state.artifacts) {
    if (artifact.bytes && !artifact.url) {
      artifact.url = URL.createObjectURL(new Blob([artifact.bytes], { type: "image/png" }));
    }
  }
  if (state.originalUrl) URL.revokeObjectURL(state.originalUrl);
  state.originalUrl = URL.createObjectURL(state.file);

  const blocks = reportBlocks(state.report, {
    figures: currentFigures(),
    footerNote: "analysis ran in this browser tab; nothing was uploaded.",
  });
  ui.report.innerHTML = blocksToHtml(blocks);
  ui.report.hidden = false;
  ui.actions.hidden = false;
  updateActionButtons();
  ui.report.scrollIntoView({ behavior: "smooth", block: "start" });
}

function updateActionButtons() {
  const pdf = el("download-pdf");
  if (pdf) pdf.disabled = !state.report;
  const rebuild = el("run-rebuild");
  if (rebuild) rebuild.disabled = !state.report || state.busy || state.mode === "light";
  const rebuildRow = document.querySelector(".action-row.rebuild");
  if (rebuildRow) rebuildRow.hidden = state.mode === "light";
}

/* -------------------------------------------------------------------- PDF */

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("could not read the image"));
    image.src = src;
  });
}

async function jpegForPdf(src, maxEdge = 1100, quality = 0.86) {
  const image = await loadImage(src);
  const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0, width, height);
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  const binary = atob(dataUrl.split(",")[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return { bytes, width, height };
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function stemOf(name) {
  return String(name || "image").replace(/\.[^.]+$/, "").slice(0, 60) || "image";
}

async function downloadPdf() {
  if (!state.report) return;
  const button = el("download-pdf");
  button.disabled = true;
  button.textContent = "Building the PDF\u2026";
  try {
    const figures = [];
    for (const figure of currentFigures()) {
      try {
        const jpeg = await jpegForPdf(figure.src);
        figures.push({ label: figure.label, jpeg: jpeg.bytes, width: jpeg.width, height: jpeg.height });
      } catch (error) {
        /* a missing figure should not stop the report */
      }
    }
    const report = state.report;
    const blocks = reportBlocks(report, {
      figures,
      footerNote: "analysis ran in this browser tab; nothing was uploaded.",
    });
    const bytes = blocksToPdf(blocks, { footerLabel: "TrustFrame web" });
    download(new Blob([bytes], { type: "application/pdf" }), `trustframe-${stemOf(report.file.name)}.pdf`);
  } catch (error) {
    showError(`Could not build the PDF: ${error.message}`);
  } finally {
    button.disabled = false;
    button.textContent = "Download the PDF report";
  }
}

/* ----------------------------------------------------------------- chain card */

function wrapCanvasText(context, text, maxWidth) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (context.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawChainCard(result) {
  const canvas = ui.card;
  const W = 1400;
  const rows = result.chain || [];
  const note = result.note || "";
  const measure = document.createElement("canvas").getContext("2d");
  measure.font = "400 18px 'Segoe UI', Arial, sans-serif";
  const noteLines = wrapCanvasText(measure, note, W - 150).slice(0, 4);
  const H = 330 + rows.length * 34 + 40 + noteLines.length * 26 + 108;

  const scale = 2;
  canvas.width = W * scale;
  canvas.height = Math.round(H * scale);
  canvas.style.width = `${W / 2}px`;
  const context = canvas.getContext("2d");
  context.scale(scale, scale);

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, W, H);
  context.fillStyle = "#16161a";
  context.font = "700 30px 'Segoe UI', Arial, sans-serif";
  context.fillText("Trust", 56, 74);
  const trustWidth = context.measureText("Trust").width;
  context.fillStyle = "#1f3a5f";
  context.fillText("Frame", 56 + trustWidth, 74);
  context.fillStyle = "#6b6b75";
  context.font = "400 20px 'Segoe UI', Arial, sans-serif";
  context.fillText("Rebuild edit chain", 56, 102);
  context.textAlign = "right";
  context.fillText(`${result.transform_label || ""} \u00b7 ${(rows[0] && rows[0].at) || ""}`, W - 56, 102);
  context.textAlign = "left";

  context.strokeStyle = "#16161a";
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(56, 124);
  context.lineTo(W - 56, 124);
  context.stroke();

  context.fillStyle = "#16161a";
  context.font = "700 26px 'Segoe UI', Arial, sans-serif";
  context.fillText((result.report && result.report.file && result.report.file.name) || "image", 56, 176);

  const scores = [
    [`${result.before ? result.before.generated_pct : "\u2013"}%`, "before"],
    [`${result.after ? result.after.generated_pct : "\u2013"}%`, "after"],
    [`${result.visual ? result.visual.ssim : "\u2013"}`, "SSIM"],
    [`${result.visual ? result.visual.psnr : "\u2013"}`, "PSNR (dB)"],
  ];
  let x = 56;
  for (const [value, label] of scores) {
    context.fillStyle = "#16161a";
    context.font = "700 44px 'Segoe UI', Arial, sans-serif";
    context.fillText(String(value), x, 246);
    const valueWidth = context.measureText(String(value)).width;
    context.fillStyle = "#6b6b75";
    context.font = "400 17px 'Segoe UI', Arial, sans-serif";
    context.fillText(label.toUpperCase(), x, 272);
    x += Math.max(160, valueWidth + 90);
  }

  const columns = [56, 110, 400, 1030];
  let y = 330;
  context.fillStyle = "#6b6b75";
  context.font = "400 18px 'Segoe UI', Arial, sans-serif";
  ["#", "STEP", "PARAMETERS", "UTC TIME"].forEach((heading, index) => context.fillText(heading, columns[index], y));
  context.strokeStyle = "#d8d8de";
  context.lineWidth = 1.5;
  context.beginPath();
  context.moveTo(56, y + 12);
  context.lineTo(W - 56, y + 12);
  context.stroke();
  y += 44;

  for (const step of rows) {
    context.fillStyle = "#6b6b75";
    context.font = "400 18px 'Segoe UI', Arial, sans-serif";
    context.fillText(String(step.index), columns[0], y);
    context.fillStyle = "#16161a";
    context.font = "600 19px 'Segoe UI', Arial, sans-serif";
    context.fillText(step.action, columns[1], y);
    context.fillStyle = "#3a3a42";
    context.font = "400 17px Consolas, monospace";
    context.fillText(JSON.stringify(step.params), columns[2], y);
    context.fillStyle = "#6b6b75";
    context.font = "400 17px 'Segoe UI', Arial, sans-serif";
    context.fillText(step.at, columns[3], y);
    y += 34;
    context.strokeStyle = "#ececf1";
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(56, y - 12);
    context.lineTo(W - 56, y - 12);
    context.stroke();
  }

  y += 18;
  context.fillStyle = "#a31621";
  context.fillRect(56, y - 16, 3, noteLines.length * 26 + 10);
  context.fillStyle = "#3a3a42";
  context.font = "400 18px 'Segoe UI', Arial, sans-serif";
  for (const line of noteLines) {
    context.fillText(line, 74, y + 4);
    y += 26;
  }

  context.fillStyle = "#8a8a94";
  context.font = "400 16px 'Segoe UI', Arial, sans-serif";
  context.fillText(
    `Engine ${(rows[0] && rows[0].engine) || ""} \u00b7 to reproduce, run this same chain on the original file`,
    56, H - 44,
  );
  context.fillText("The rebuilt file carries Software: TrustFrame and this chain. No camera, device, timestamp or owner fields were invented.", 56, H - 22);
}

function downloadCard() {
  if (!state.rebuild) return;
  const name = `trustframe-${stemOf(state.file.name)}-chain-card.png`;
  if (state.cardBlob) {
    download(state.cardBlob, name);
    return;
  }
  ui.card.toBlob((blob) => download(blob, name), "image/png");
}

function downloadRebuilt() {
  if (!state.rebuild) return;
  const blob = new Blob([state.rebuild.bytes], { type: "image/png" });
  download(blob, `${stemOf(state.file.name)}-rebuilt.png`);
}

async function runRebuild(transform) {
  if (!state.report || !state.file) return;
  if (state.busy) return;
  state.busy = true;
  setStatus("Running the rebuild chain: this analyses the file again before and after.");
  updateActionButtons();
  const buffer = await state.file.arrayBuffer();
  const id = `rebuild${state.nextId++}`;
  const copy = buffer.slice(0);
  worker.postMessage({ cmd: "rebuild", id, name: state.file.name, mime: state.file.type, buffer: copy, transform }, [copy]);
}

/* -------------------------------------------------------------------- wire */

function wireActions() {
  el("download-pdf").addEventListener("click", downloadPdf);
  el("run-rebuild").addEventListener("click", () => runRebuild(el("rebuild-transform").value));
  el("download-card").addEventListener("click", downloadCard);
  const reload = el("fatal-reload");
  if (reload) reload.addEventListener("click", () => location.reload());
  const force = el("fatal-force");
  if (force) force.addEventListener("click", () => { location.href = `${location.pathname}?force=1`; });
  el("download-rebuilt").addEventListener("click", downloadRebuilt);
  el("another").addEventListener("click", () => {
    state.report = null;
    state.rebuild = null;
    ui.report.hidden = true;
    ui.actions.hidden = true;
    ui.cardWrap.hidden = true;
    ui.report.innerHTML = "";
    clearError();
    setStatus("Drop an image, or try a sample.");
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

wireInputs();
wireActions();
registerServiceWorker();
if (new URLSearchParams(location.search).get("light") === "1") {
  enableLightPath("forced");
} else {
  startWorker();
}
