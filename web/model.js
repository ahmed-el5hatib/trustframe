/**
 * Turns an engine report into blocks.
 *
 * The page and the PDF both render these blocks, so the downloaded report says the
 * same thing in the same order as the one on screen.
 */

export const STATUS_LABEL = {
  generated: "Generation indicators",
  authentic: "No indicators",
  inconclusive: "Nothing decisive",
  informational: "Not scored",
  unavailable: "Not available",
  needs_reference: "Needs a reference",
  failed: "Layer failed",
};

const pct = (n) => `${Math.round(n)}%`;

function num(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
  return String(v);
}

/** The measurement rows under each layer, mirroring the desktop report. */
export function metricsRows(layer) {
  const m = layer.metrics || {};
  const rows = [];
  const add = (label, value) => {
    const v = num(value);
    if (v !== null) rows.push([label, v]);
  };
  switch (layer.id) {
    case "provenance": {
      const c2pa = m.c2pa || {};
      add("C2PA manifest", c2pa.manifest_present ? "present" : "absent");
      if (c2pa.claim_generator) add("Claim generator", c2pa.claim_generator);
      add("Metadata fields", m.metadata_count);
      add("EXIF", m.exif_present ? "present" : "absent");
      break;
    }
    case "compression": {
      add("Format", m.format);
      add("Dimensions", (m.size || []).join(" x "));
      add("JPEG quality estimate", (m.jpeg || {}).quality_estimate);
      add("Chroma subsampling", (m.jpeg || {}).chroma_subsampling ?? "n/a");
      add("Quantisation tables", (m.jpeg || {}).quant_tables);
      add("8-pixel block ratio", (m.blockiness || {}).ratio);
      const dip = (m.recompression || {}).best_dip;
      add("Recompression dip", dip ? `quality ${dip.quality} (${(dip.dip * 100).toFixed(1)}%)` : "none found");
      const ela = m.ela || {};
      add("ELA mean / p99", ela.mean === undefined ? null : `${ela.mean} / ${ela.p99}`);
      const res = m.resampling || {};
      add("Resampling peak", res.peak_prominence);
      break;
    }
    case "signals": {
      add("Noise floor", m.noise_std === undefined ? null : `${m.noise_std} grey levels`);
      add("Channel noise correlation", (m.channel_noise_correlation || {}).mean);
      add("Noise uniformity (block CV)", (m.noise_uniformity || {}).block_cv);
      add("Spectral slope", m.spectrum_slope);
      add("High-frequency ratio", m.high_frequency_ratio);
      add("Upsampling peak prominence", m.upsampling_peak_prominence);
      add("Clipped pixels", m.clipped_fraction);
      break;
    }
    case "cfa": {
      add("Checkerboard peak over median", (m.checkerboard || {}).peak_over_median);
      add("Channel spectrum low energy", (m.channel_spectrum || {}).low_energy);
      add("Channel spectrum high median", (m.channel_spectrum || {}).high_median);
      break;
    }
    case "jpeg_ghost": {
      const dip = (m.recompression || {}).best_dip;
      add("Second block grid", dip ? `quality ${dip.quality} (${(dip.dip * 100).toFixed(1)}%)` : "none found");
      break;
    }
    case "spectrum": {
      add("Spectral slope", m.slope);
      break;
    }
    case "ela_map": {
      const ela = m.ela || {};
      add("ELA mean / p99", ela.mean === undefined ? null : `${ela.mean} / ${ela.p99}`);
      add("Block coefficient of variation", m.block_cv);
      break;
    }
    case "prnu": {
      add("Reference fingerprint", m.reference ? "supplied" : "none supplied");
      add("Method", m.method);
      break;
    }
    case "conformal": {
      add("Calibration set", m.calibration_set ? "supplied" : "none supplied");
      add("Coverage", m.coverage);
      break;
    }
    case "model": {
      add("Bundled model", m.bundled ? "yes" : "none in this build");
      break;
    }
  }
  return rows;
}

export function reportBlocks(report, opts = {}) {
  const head = report.headline || {};
  const verdict = report.verdict || {};
  const file = report.file || {};
  const blocks = [];

  const dims = file.width && file.height ? `${file.width} x ${file.height}` : "";
  blocks.push({
    kind: "header",
    brand: "TrustFrame",
    subtitle: "Image evidence report",
    meta: [file.name || "image", [dims, file.format].filter(Boolean).join(" \u00b7 "), report.generated_at || ""],
  });

  blocks.push({
    kind: "verdict",
    generated: head.generated_pct ?? 50,
    authentic: head.authentic_pct ?? 50,
    label: verdict.label || "",
    confidence: verdict.confidence || "",
    sentence: head.sentence || "",
    disclaimer:
      "The percentages are a likelihood computed from the evidence found in this file, " +
      "weighted by how much each layer could actually measure. They are not a probability " +
      "that the image is authentic, and no layer can prove authenticity.",
  });

  if (opts.figures && opts.figures.length) {
    blocks.push({ kind: "figures", figures: opts.figures });
  }

  if (report.decay) {
    blocks.push({
      kind: "section",
      title: "Evidence decay",
      status: report.decay.partial
        ? "how much of the evidence this path can judge survived"
        : "how much of the evidence survived",
      scoreText: report.decay.partial && report.decay.decided_points
        ? `${report.decay.remaining_pct}% of ${report.decay.decided_points} points`
        : `${report.decay.remaining_pct}%`,
      summary: report.decay.sentence,
      findings: (report.decay.causes || []).map((c) => ({
        title: c.cause,
        detail: c.detail,
        points: -c.weight,
        strength: "moderate",
      })),
      metrics: [],
      note: report.decay.note,
    });
  }

  if (report.rebuild) {
    const rb = report.rebuild;
    blocks.push({
      kind: "section",
      title: "Rebuild applied",
      status: rb.transform_label || "",
      scoreText: `${rb.before?.generated_pct ?? "?"}% \u2192 ${rb.after?.generated_pct ?? "?"}%`,
      summary: rb.note || "",
      findings: (rb.chain || []).map((s) => ({
        title: `${s.index}. ${s.action}`,
        detail: `${JSON.stringify(s.params)} \u00b7 ${s.at}`,
        points: 0,
        strength: "info",
      })),
      metrics: [
        ["SSIM against the original", rb.visual?.ssim],
        ["PSNR against the original", rb.visual?.psnr],
        ["Metadata removed", (rb.removed_metadata || []).join("; ") || "none found"],
      ].filter(([, v]) => v !== null && v !== undefined),
      note: "",
    });
  }

  for (const layer of report.layers || []) {
    blocks.push({
      kind: "section",
      title: layer.name || layer.id,
      status: STATUS_LABEL[layer.status] ?? layer.status ?? "",
      scoreText: layer.score === null || layer.score === undefined ? "not scored" : `${layer.score}/100`,
      summary: layer.summary || "",
      findings: layer.findings || [],
      metrics: metricsRows(layer),
      note: "",
    });
  }

  if (report.light) {
    blocks.push({
      kind: "section",
      title: "What this path did not run",
      status: "the full engine does more",
      scoreText: "not run here",
      summary:
        "This report came from the light path, which reads metadata, file structure and " +
        "compression in the page. The pixel layers below need the full engine, in the " +
        "desktop app or in this page's full mode. Nothing here guesses their results.",
      findings: (report.light.skipped || []).map((layer) => ({
        title: layer.name,
        detail: `Not run: ${layer.why}.`,
        points: 0,
        strength: "info",
      })),
      metrics: [],
      note: "",
    });
  }

  blocks.push({ kind: "limits", title: "What this report cannot tell you", items: report.limitations || [] });

  blocks.push({
    kind: "footer",
    lines: [
      `File: ${file.path || file.name || ""}`,
      `SHA-256: ${file.sha256 || ""}`,
      `TrustFrame ${report.engine_version || ""} \u00b7 ${opts.footerNote || ""}`,
    ].filter((l) => l.trim() !== ""),
  });

  return blocks;
}
