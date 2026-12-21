/** Builds the print-ready HTML that becomes the PDF report. */

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const STATUS_LABEL: Record<string, string> = {
  generated: "Generation indicators",
  authentic: "No indicators",
  inconclusive: "Nothing decisive",
  informational: "Not scored",
  unavailable: "Not available",
  needs_reference: "Needs a reference",
};

function pct(n: number): string {
  return `${Math.round(n)}%`;
}

function findingsHtml(layer: any): string {
  const items = (layer.findings ?? []).map((f: any) => {
    const points = f.points ? ` <span class="pts">${f.points > 0 ? "+" : ""}${f.points}</span>` : "";
    return `<li class="finding ${esc(f.strength)}">
      <div class="finding-title">${esc(f.title)}${points}</div>
      <div class="finding-detail">${esc(f.detail)}</div>
    </li>`;
  });
  return `<ul class="findings">${items.join("")}</ul>`;
}

function metricsTable(layer: any): string {
  const m = layer.metrics ?? {};
  const rows: string[] = [];
  const add = (label: string, value: unknown) => {
    if (value === undefined || value === null || value === "") return;
    rows.push(`<tr><th>${esc(label)}</th><td>${esc(value)}</td></tr>`);
  };
  if (layer.id === "provenance") {
    add("C2PA manifest", m.c2pa?.manifest_present ? "present" : "absent");
    if (m.c2pa?.claim_generator) add("Claim generator", m.c2pa.claim_generator);
    add("Metadata fields", m.metadata_count);
    add("EXIF", m.exif_present ? "present" : "absent");
  }
  if (layer.id === "compression") {
    add("Format", m.format);
    add("Dimensions", (m.size ?? []).join(" x "));
    add("JPEG quality estimate", m.jpeg?.quality_estimate);
    add("Chroma subsampling", m.jpeg?.chroma_subsampling ?? "n/a");
    add("Quantisation tables", m.jpeg?.quant_tables);
    add("8-pixel block ratio", m.blockiness?.ratio);
    const dip = m.recompression?.best_dip;
    add("Recompression dip", dip ? `quality ${dip.quality} (${(dip.dip * 100).toFixed(1)}%)` : "none found");
    add("ELA mean / p99", `${m.ela?.mean} / ${m.ela?.p99}`);
  }
  if (layer.id === "signals") {
    add("Noise floor", `${m.noise_std} grey levels`);
    add("Channel noise correlation", m.channel_noise_correlation?.mean);
    add("Noise uniformity (block CV)", m.noise_uniformity?.block_cv);
    add("Spectral slope", m.spectrum_slope);
    add("High-frequency ratio", m.high_frequency_ratio);
    add("Upsampling peak prominence", m.upsampling_peak_prominence);
    add("Clipped pixels", m.clipped_fraction);
  }
  if (!rows.length) return "";
  return `<table class="metrics">${rows.join("")}</table>`;
}

export function buildReportHtml(report: any, images: { original?: string; ela?: string }): string {
  const head = report.headline ?? {};
  const verdict = report.verdict ?? {};
  const file = report.file ?? {};
  const layers = (report.layers ?? []).map((layer: any) => {
    const score = layer.score === null || layer.score === undefined
      ? `<span class="score muted">not scored</span>`
      : `<span class="score">${layer.score}<small>/100</small></span>`;
    return `<section class="layer">
      <div class="layer-head">
        <div>
          <h3>${esc(layer.name)}</h3>
          <div class="layer-status">${esc(STATUS_LABEL[layer.status] ?? layer.status)}</div>
        </div>
        ${score}
      </div>
      <p class="layer-summary">${esc(layer.summary)}</p>
      ${findingsHtml(layer)}
      ${metricsTable(layer)}
    </section>`;
  });

  const limitations = (report.limitations ?? []).map((l: string) => `<li>${esc(l)}</li>`).join("");

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>TrustFrame report - ${esc(file.name)}</title>
<style>
  @page { size: A4; margin: 14mm 14mm 16mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", -apple-system, "Helvetica Neue", Arial, sans-serif;
         color: #16161a; margin: 0; font-size: 10.5pt; line-height: 1.45; }
  header { display: flex; justify-content: space-between; align-items: flex-start;
           border-bottom: 2px solid #16161a; padding-bottom: 8px; margin-bottom: 14px; }
  .brand { font-size: 15pt; font-weight: 700; letter-spacing: 0.2px; }
  .brand span { color: #1f3a5f; }
  .sub { color: #5c5c66; font-size: 9pt; margin-top: 2px; }
  .meta { text-align: right; color: #5c5c66; font-size: 8.5pt; }
  .verdict { border: 1px solid #d8d8de; border-radius: 8px; padding: 14px 16px; margin-bottom: 14px; }
  .verdict-top { display: flex; align-items: baseline; gap: 14px; }
  .big { font-size: 30pt; font-weight: 700; line-height: 1; }
  .big.generated { color: #a31621; }
  .big.authentic { color: #1b5e20; }
  .split { flex: 1; }
  .bar { height: 10px; border-radius: 5px; overflow: hidden; display: flex; margin-top: 6px; }
  .bar .gen { background: #a31621; }
  .bar .auth { background: #1b5e20; }
  .verdict-label { font-size: 13pt; font-weight: 700; margin-top: 10px; }
  .confidence { color: #5c5c66; font-size: 9pt; text-transform: uppercase; letter-spacing: 0.6px; }
  .sentence { margin: 8px 0 0; }
  .disclaimer { color: #5c5c66; font-size: 9pt; margin-top: 8px; }
  .images { display: flex; gap: 12px; margin-bottom: 14px; }
  .images figure { margin: 0; flex: 1; }
  .images img { width: 100%; border: 1px solid #d8d8de; border-radius: 6px; }
  .images figcaption { color: #5c5c66; font-size: 8.5pt; margin-top: 3px; }
  .layer { border: 1px solid #e2e2e8; border-radius: 8px; padding: 12px 14px;
           margin-bottom: 10px; break-inside: avoid; }
  .layer-head { display: flex; justify-content: space-between; align-items: flex-start; }
  .layer h3 { margin: 0; font-size: 11.5pt; }
  .layer-status { color: #5c5c66; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.5px; }
  .score { font-size: 16pt; font-weight: 700; }
  .score small { font-size: 8pt; color: #5c5c66; font-weight: 400; }
  .score.muted { font-size: 9pt; color: #8a8a94; font-weight: 400; }
  .layer-summary { margin: 6px 0 8px; color: #2c2c33; }
  ul.findings { list-style: none; padding: 0; margin: 0 0 8px; }
  .finding { border-left: 3px solid #d8d8de; padding: 4px 0 4px 9px; margin-bottom: 6px; }
  .finding.strong { border-color: #a31621; }
  .finding.moderate { border-color: #8a6d00; }
  .finding.info { border-color: #b9b9c2; }
  .finding-title { font-weight: 600; }
  .pts { color: #8a8a94; font-weight: 400; font-size: 8.5pt; }
  .finding-detail { color: #3a3a42; font-size: 9.5pt; }
  table.metrics { width: 100%; border-collapse: collapse; font-size: 9pt; margin-top: 4px; }
  table.metrics th { text-align: left; color: #5c5c66; font-weight: 500; width: 42%;
                    border-top: 1px solid #ececf1; padding: 2px 0; }
  table.metrics td { border-top: 1px solid #ececf1; padding: 2px 0; }
  .limits { margin-top: 12px; break-inside: avoid; }
  .limits h3 { font-size: 10.5pt; margin: 0 0 4px; }
  .limits ul { margin: 0; padding-left: 16px; color: #3a3a42; font-size: 9pt; }
  footer { margin-top: 14px; border-top: 1px solid #d8d8de; padding-top: 6px;
           color: #7a7a84; font-size: 8pt; }
  footer div { margin-bottom: 2px; }
  .mono { font-family: "Consolas", "SF Mono", monospace; word-break: break-all; }
</style></head>
<body>
<header>
  <div>
    <div class="brand">Trust<span>Frame</span></div>
    <div class="sub">Image evidence report</div>
  </div>
  <div class="meta">
    <div>${esc(file.name)}</div>
    <div>${esc(file.width)} x ${esc(file.height)} &middot; ${esc(file.format)}</div>
    <div>${esc(report.generated_at)}</div>
  </div>
</header>

<section class="verdict">
  <div class="verdict-top">
    <div class="big generated">${pct(head.generated_pct ?? 50)}</div>
    <div class="split">
      <div class="bar">
        <div class="gen" style="width:${head.generated_pct ?? 50}%"></div>
        <div class="auth" style="width:${head.authentic_pct ?? 50}%"></div>
      </div>
      <div class="sub" style="margin-top:4px">AI-generated ${pct(head.generated_pct ?? 50)} &middot; authentic ${pct(head.authentic_pct ?? 50)}</div>
    </div>
    <div class="big authentic">${pct(head.authentic_pct ?? 50)}</div>
  </div>
  <div class="verdict-label">${esc(verdict.label)}</div>
  <div class="confidence">Confidence: ${esc(verdict.confidence)}</div>
  <p class="sentence">${esc(head.sentence)}</p>
  <p class="disclaimer">The percentages are a likelihood computed from the evidence found in
  this file, weighted by how much each layer could actually measure. They are not a
  probability that the image is authentic, and no layer can prove authenticity.</p>
</section>

${images.original || images.ela ? `<div class="images">
  ${images.original ? `<figure><img src="${images.original}" alt="the analysed image"><figcaption>The analysed file</figcaption></figure>` : ""}
  ${images.ela ? `<figure><img src="${images.ela}" alt="error level analysis"><figcaption>Error level analysis, amplified</figcaption></figure>` : ""}
</div>` : ""}

${report.decay ? `<section class="layer">
  <div class="layer-head">
    <div>
      <h3>Evidence decay</h3>
      <div class="layer-status">how much of the evidence survived</div>
    </div>
    <div class="score">${report.decay.remaining_pct}%</div>
  </div>
  <p class="layer-summary">${esc(report.decay.sentence)}</p>
  <ul class="findings">
    ${(report.decay.causes || []).map((c: any) => `<li class="finding moderate"><div class="finding-title">${esc(c.cause)} <span class="pts">-${c.weight}</span></div><div class="finding-detail">${esc(c.detail)}</div></li>`).join("")}
  </ul>
  <p class="disclaimer">${esc(report.decay.note)}</p>
</section>` : ""}

${report.sanitize ? `<section class="layer">
  <div class="layer-head">
    <div>
      <h3>Sanitize applied</h3>
      <div class="layer-status">recorded by the Detector Lab</div>
    </div>
    <div class="score">${pct(report.sanitize.before?.generated_pct ?? 50)} → ${pct(report.sanitize.after?.generated_pct ?? 50)}</div>
  </div>
  <p class="layer-summary">Metadata was stripped and the image re-encoded before this report was made.</p>
  <ul class="findings"><li class="finding info"><div class="finding-title">Removed</div>
  <div class="finding-detail">${(report.sanitize.removed || []).map(esc).join("; ")}</div></li></ul>
  <p class="layer-summary">${esc(report.sanitize.note)}</p>
</section>` : ""}

${layers.join("")}

<section class="limits">
  <h3>What this report cannot tell you</h3>
  <ul>${limitations}</ul>
</section>

<footer>
  <div>File: ${esc(file.path)}</div>
  <div>SHA-256: <span class="mono">${esc(file.sha256)}</span></div>
  <div>TrustFrame ${esc(report.engine_version)} &middot; analysis ran on this device; nothing was uploaded.</div>
</footer>
</body></html>`;
}

/** A small card describing a rebuild chain: steps, timestamps, before/after. */
export function buildCardHtml(result: any): string {
  const rows = (result.chain ?? []).map((step: any) => `
    <tr>
      <td class="idx">${step.index}</td>
      <td class="action">${esc(step.action)}</td>
      <td class="params">${esc(JSON.stringify(step.params))}</td>
      <td class="at">${esc(step.at)}</td>
    </tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: 900px 620px; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "Segoe UI", Arial, sans-serif; color: #16161a; background: #ffffff; padding: 26px 30px; }
    .top { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #16161a; padding-bottom: 8px; }
    .brand { font-size: 17px; font-weight: 700; }
    .brand span { color: #1f3a5f; }
    .sub { color: #6b6b75; font-size: 11px; }
    h1 { font-size: 15px; margin: 14px 0 4px; }
    .scores { display: flex; gap: 26px; margin: 10px 0 12px; }
    .score { font-size: 26px; font-weight: 700; }
    .score small { display: block; font-size: 10px; color: #6b6b75; font-weight: 400; text-transform: uppercase; letter-spacing: .6px; }
    table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    th { text-align: left; color: #6b6b75; font-weight: 500; border-bottom: 1px solid #d8d8de; padding: 4px 6px 4px 0; }
    td { border-bottom: 1px solid #ececf1; padding: 4px 6px 4px 0; vertical-align: top; }
    td.idx { width: 22px; color: #6b6b75; }
    td.action { width: 150px; font-weight: 600; }
    td.params { font-family: Consolas, monospace; font-size: 10.5px; color: #3a3a42; }
    td.at { width: 150px; color: #6b6b75; font-size: 10.5px; }
    .note { margin-top: 12px; font-size: 11px; color: #3a3a42; line-height: 1.5; border-left: 3px solid #a31621; padding-left: 9px; }
    .foot { margin-top: 10px; color: #8a8a94; font-size: 9.5px; }
  </style></head><body>
    <div class="top">
      <div><div class="brand">Trust<span>Frame</span></div><div class="sub">Rebuild edit chain</div></div>
      <div class="sub">${esc(result.transform_label)} &middot; ${esc((result.chain ?? [])[0]?.at ?? "")}</div>
    </div>
    <h1>${esc(result.report?.file?.name ?? "")}</h1>
    <div class="scores">
      <div class="score">${result.before?.generated_pct ?? "–"}%<small>before</small></div>
      <div class="score">${result.after?.generated_pct ?? "–"}%<small>after</small></div>
      <div class="score">${result.visual?.ssim ?? "–"}<small>SSIM</small></div>
      <div class="score">${result.visual?.psnr ?? "–"}<small>PSNR (dB)</small></div>
    </div>
    <table><thead><tr><th>#</th><th>Step</th><th>Parameters</th><th>UTC time</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <div class="note">${esc(result.note)}</div>
    <div class="foot">Engine ${esc(result.chain?.[0]?.engine ?? "")} &middot; reproduce: ${esc(result.report?.rebuild?.reproduce ?? "")}</div>
  </body></html>`;
}
