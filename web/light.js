/**
 * The light path: provenance, file structure and compression, in plain JavaScript.
 *
 * It exists for browsers that cannot start the Python engine (phones, mostly). It runs
 * the same rules as the engine: every pattern, weight and threshold comes from
 * light-rules.json, which the Pages build exports from tfcore. It does not run the
 * pixel layers, and it does not print a number for anything it did not measure.
 */

const IJG_LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];

// A JPEG stores quantisation tables in zigzag order; the IJG table above is in natural
// order, and Pillow compares in natural order too. Without this the quality estimate
// comes out two or three points low.
const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const r3 = (v) => (v === null || v === undefined ? null : Math.round(v * 1000) / 1000);

function finding(title, detail, strength, direction, points, evidence) {
  return { title, detail, strength, direction, points, evidence: evidence || {} };
}

/* ------------------------------------------------------------------ parsing */

function qualityFromTables(table) {
  if (!table || table.length < 64) return null;
  let total = 0;
  for (let i = 0; i < 64; i += 1) {
    if (IJG_LUMA[i] === 0) continue;
    total += table[i] / IJG_LUMA[i];
  }
  const ratio = total / 64;
  if (ratio <= 1) return Math.round(Math.max(1, Math.min(100, 100 - ratio * 50)));
  return Math.round(Math.max(1, Math.min(100, 50 / ratio)));
}

function tableDistance(table, quality) {
  if (quality === null) return null;
  const scale = quality < 50 ? 5000 / quality : 200 - 2 * quality;
  let sum = 0;
  for (let i = 0; i < 64; i += 1) {
    const expect = Math.max(1, Math.min(255, Math.round((IJG_LUMA[i] * scale + 50) / 100)));
    sum += Math.abs(table[i] - expect) / expect;
  }
  return sum / 64;
}

/** Walk the JPEG marker segments. Returns header facts, EXIF text and XMP text. */
function readJpeg(bytes) {
  const out = {
    format: "JPEG", width: 0, height: 0, progressive: false, subsampling: null,
    quantTables: [], exifFields: {}, xmp: "", hasExif: false, markers: [],
  };
  let i = 2;
  while (i < bytes.length - 4) {
    if (bytes[i] !== 0xff) { i += 1; continue; }
    const marker = bytes[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    if (marker === 0xda) { out.markers.push("SOS"); break; }
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    const start = i + 4;
    const end = i + 2 + length;
    out.markers.push(marker.toString(16));
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      out.height = (bytes[start + 1] << 8) | bytes[start + 2];
      out.width = (bytes[start + 3] << 8) | bytes[start + 4];
      const components = bytes[start + 5];
      out.progressive = marker === 0xc2;
      const factors = [];
      for (let c = 0; c < components; c += 1) {
        const base = start + 6 + c * 3;
        factors.push([bytes[base + 1] >> 4, bytes[base + 1] & 0x0f]);
      }
      if (factors.length >= 2) {
        const [hy, hv] = factors[0];
        const [cy, cv] = factors[1];
        if (hy === 1 && hv === 1 && cy === 1 && cv === 1) out.subsampling = "4:4:4";
        else if (hy === 2 && hv === 1 && cy === 1 && cv === 1) out.subsampling = "4:2:2";
        else if (hy === 2 && hv === 2 && cy === 1 && cv === 1) out.subsampling = "4:2:0";
        else out.subsampling = `${hy}x${hv}`;
      }
    } else if (marker === 0xdb) {
      let p = start;
      while (p < end) {
        const precision = bytes[p] >> 4;
        const table = new Array(64).fill(0);
        p += 1;
        for (let k = 0; k < 64; k += 1) {
          const value = precision === 0 ? bytes[p] : (bytes[p] << 8) | bytes[p + 1];
          p += precision === 0 ? 1 : 2;
          table[ZIGZAG[k]] = value;
        }
        out.quantTables.push(table);
      }
    } else if (marker === 0xe1) {
      const isExif = bytes[start] === 0x45 && bytes[start + 1] === 0x78 && bytes[start + 2] === 0x69 && bytes[start + 3] === 0x66;
      const isXmp = bytes[start] === 0x68 && bytes[start + 1] === 0x74 && bytes[start + 2] === 0x74;
      if (isExif) {
        out.hasExif = true;
        out.exifFields = { ...out.exifFields, ...readExif(bytes.subarray(start + 6, end)) };
      } else if (isXmp) {
        out.xmp += latin1(bytes.subarray(start + 29, end));
      }
    }
    i = end;
  }
  return out;
}

function latin1(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

const EXIF_TAGS = {
  0x010e: "ImageDescription", 0x010f: "Make", 0x0110: "Model", 0x0131: "Software",
  0x013b: "Artist", 0x013c: "HostComputer", 0x8298: "Copyright", 0x9286: "UserComment",
  0x000b: "ProcessingSoftware", 0x9c9b: "XPTitle",
};

function readExif(bytes) {
  const fields = {};
  if (bytes.length < 8) return fields;
  const little = bytes[0] === 0x49 && bytes[1] === 0x49;
  const u16 = (o) => (little ? bytes[o] | (bytes[o + 1] << 8) : (bytes[o] << 8) | bytes[o + 1]);
  const u32 = (o) => (little
    ? bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)
    : (bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]);
  const ifd0 = u32(4);
  const count = u16(ifd0);
  for (let i = 0; i < count; i += 1) {
    const entry = ifd0 + 2 + i * 12;
    const tag = u16(entry);
    const name = EXIF_TAGS[tag];
    if (!name) continue;
    const type = u16(entry + 2);
    const size = u32(entry + 4);
    if (type !== 2 && type !== 7 && type !== 1) continue;
    const offset = size > 4 ? u32(entry + 8) : entry + 8;
    if (offset + Math.min(size, 400) > bytes.length) continue;
    const text = latin1(bytes.subarray(offset, offset + Math.min(size, 400))).replace(/\0+$/, "").trim();
    if (text) fields[name] = text;
  }
  return fields;
}

/** PNG: chunks, text keys, eXIf presence. */
function readPng(bytes) {
  const out = { format: "PNG", width: 0, height: 0, exifFields: {}, xmp: "", hasExif: false, textKeys: [], quantTables: [], subsampling: null, progressive: false };
  let i = 8;
  while (i < bytes.length - 8) {
    const length = (bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3];
    const type = latin1(bytes.subarray(i + 4, i + 8));
    const start = i + 8;
    if (type === "IHDR") {
      out.width = (bytes[start] << 24) | (bytes[start + 1] << 16) | (bytes[start + 2] << 8) | bytes[start + 3];
      out.height = (bytes[start + 4] << 24) | (bytes[start + 5] << 16) | (bytes[start + 6] << 8) | bytes[start + 7];
    } else if (type === "tEXt" || type === "iTXt") {
      const text = latin1(bytes.subarray(start, start + Math.min(length, 2000)));
      const zero = text.indexOf("\0");
      if (zero > 0) out.textKeys.push([text.slice(0, zero), text.slice(zero + 1)]);
    } else if (type === "eXIf") {
      out.hasExif = true;
      out.exifFields = { ...out.exifFields, ...readExif(bytes.subarray(start, start + length)) };
    } else if (type === "IEND") {
      break;
    }
    i = start + length + 4;
  }
  return out;
}

async function sha256(bytes) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch (error) {
    return null;
  }
}

/* -------------------------------------------------------------------- layers */

function metadataText(header) {
  const chunks = [];
  for (const [key, value] of Object.entries(header.exifFields)) chunks.push([`EXIF ${key}`, value]);
  if (header.xmp) chunks.push(["XMP", header.xmp]);
  for (const [key, value] of header.textKeys || []) chunks.push([key, value]);
  return chunks;
}

function provenanceLayer(bytes, header, rules) {
  const findings = [];
  const metrics = {};
  const lower = latin1(bytes).toLowerCase();
  const sourceTypes = [];
  for (const [needle, label, points] of rules.c2pa_source_types) {
    if (lower.includes(needle.toLowerCase())) sourceTypes.push({ label, points });
  }
  const markers = rules.c2pa_markers.filter((m) => lower.includes(m.toLowerCase()));
  metrics.c2pa = { manifest_present: markers.length > 0, manifest_markers: markers, source_types: sourceTypes, claim_generator: null };

  const chunks = metadataText(header);
  metrics.metadata_fields = chunks.map(([k, v]) => ({ field: k, value: String(v).slice(0, 200) }));
  metrics.exif_present = !!header.hasExif;
  metrics.metadata_count = chunks.length;

  if (sourceTypes.length) {
    const best = sourceTypes.reduce((a, b) => (b.points > a.points ? b : a));
    findings.push(finding("Content Credentials declare the source type",
      `The C2PA manifest states the image is ${best.label}.`,
      "strong", best.points > 0 ? "generated" : "authentic", best.points, { source_types: sourceTypes }));
  } else if (markers.length) {
    findings.push(finding("Content Credentials present but unreadable",
      "A C2PA manifest is embedded, but this path could not read a declared source type from it. Treat the provenance claim as unverified.",
      "weak", "neutral", 0, { markers }));
  }

  const blob = chunks.map(([, v]) => v).join("\n").toLowerCase();
  const hits = [];
  for (const [name, pattern] of rules.generator_signatures) {
    if (new RegExp(pattern).test(blob)) hits.push(name);
  }
  if (hits.length) {
    findings.push(finding("Generator signature in metadata",
      `The file names a generative tool: ${[...new Set(hits)].sort().join(", ")}.`,
      "strong", "generated", 80, { generators: [...new Set(hits)].sort() }));
    metrics.generator_hits = [...new Set(hits)].sort();
  }

  const params = rules.parameter_keys
    .filter(([pattern]) => new RegExp(pattern).test(blob))
    .map(([, label]) => label);
  if (params.length) {
    findings.push(finding("Diffusion pipeline parameters",
      `Metadata carries fields that only a diffusion pipeline writes: ${[...new Set(params)].sort().join(", ")}.`,
      "strong", "generated", 75, { fields: [...new Set(params)].sort() }));
  }

  const hasCamera = "Make" in header.exifFields || "Model" in header.exifFields;
  if (hasCamera && !hits.length) {
    findings.push(finding("Camera make and model recorded",
      "EXIF records a camera body. This is a claim in the file, not proof: EXIF can be written by any tool.",
      "weak", "authentic", -20, {}));
  }

  const editor = blob.match(/\b(photoshop|lightroom|capture one|gimp|affinity|darktable|snapseed|pixlr)\b/);
  if (editor && !hits.length) {
    findings.push(finding("Edited with a photo application",
      `Metadata names ${editor[1][0].toUpperCase()}${editor[1].slice(1)}. Ordinary editing says nothing about how the image was made.`,
      "info", "neutral", 0, {}));
  }

  if (!chunks.length && !markers.length) {
    findings.push(finding("No provenance data at all",
      "EXIF, XMP and C2PA are all absent. Most platforms strip metadata on upload, so this is common for a real photo too. It removes the one layer that could have settled the question.",
      "info", "neutral", 0, {}));
  }

  const points = findings.reduce((a, f) => a + f.points, 0);
  return {
    id: "provenance", name: "Provenance and metadata",
    score: points ? clamp(50 + points, 0, 100) : null,
    findings, metrics,
  };
}

function compressionLayer(header, rules) {
  const findings = [];
  const metrics = { format: header.format, size: [header.width, header.height] };
  const isJpeg = header.format === "JPEG";
  let quality = null;
  let distance = null;

  if (isJpeg) {
    const table = header.quantTables[0] || null;
    quality = qualityFromTables(table);
    distance = table ? tableDistance(table, quality) : null;
    metrics.jpeg = {
      quality_estimate: quality,
      table_distance: r3(distance),
      chroma_subsampling: header.subsampling,
      progressive: header.progressive,
      quant_tables: header.quantTables.length,
    };
    if (distance !== null && distance > 0.25) {
      findings.push(finding("Non-standard quantisation tables",
        `The JPEG tables differ from the IJG tables by ${Math.round(distance * 100)}% at the implied quality. Camera and phone encoders use the standard tables; a custom encoder was involved.`,
        "info", "neutral", 0, { table_distance: r3(distance) }));
    }
    if (header.subsampling === "4:4:4") {
      findings.push(finding("Full colour resolution (4:4:4)",
        "No chroma subsampling. Phones and social platforms almost always subsample to 4:2:0, but cameras and desktop editors write 4:4:4 as well, so this is recorded and not counted as an indicator.",
        "info", "neutral", 0, {}));
    }
  }

  const size = `${header.width}x${header.height}`;
  if (rules.diffusion_sizes.some(([w, h]) => `${w}x${h}` === size)) {
    findings.push(finding("Exact native size of a diffusion model",
      `${size} is a standard output size for image models. Phones and cameras produce different, less round sizes, so this is a hint, not a finding.`,
      "weak", "generated", 12, { size: [header.width, header.height] }));
  }

  const longEdge = Math.max(header.width, header.height);
  metrics.platform_recompression = {
    long_edge: longEdge,
    quality_estimate: quality,
    subsampling: header.subsampling,
    likely: Boolean(isJpeg && longEdge <= 1600 && quality !== null && quality >= 60 && quality <= 88
      && (header.subsampling === "4:2:0" || header.subsampling === null)),
  };

  const points = findings.reduce((a, f) => a + f.points, 0);
  return {
    id: "compression", name: "Compression and file forensics",
    score: points ? clamp(50 + points, 0, 100) : null,
    findings, metrics,
  };
}

/* ------------------------------------------------------------- verdict rules */

function layerConfidence(layer, rules) {
  const strengths = layer.findings.filter((f) => f.points).map((f) => f.strength);
  if (!strengths.length) return 0;
  return Math.max(...strengths.map((s) => rules.strength_confidence[s] ?? 0.3));
}

function scored(layers, rules) {
  return layers
    .filter((l) => l.score !== null && l.score !== undefined)
    .map((l) => ({ layer: l, score: l.score, weight: (rules.layer_weights[l.id] ?? 0.5) * layerConfidence(l, rules) }))
    .filter((x) => x.weight > 0);
}

function headline(layers, platform, rules, totalLayers) {
  const list = scored(layers, rules);
  const totalWeight = list.reduce((a, x) => a + x.weight, 0);
  const generated = totalWeight <= 0 ? 50
    : Math.round(clamp(list.reduce((a, x) => a + x.score * x.weight, 0) / totalWeight, 0, 100));
  const basis = list.length;
  let strengthWord = "No confidence";
  if (basis >= totalLayers && totalLayers >= 3) strengthWord = "High confidence";
  else if (basis >= 2) strengthWord = "Moderate confidence";
  else if (basis === 1) strengthWord = "Low confidence";

  let sentence = basis === 0
    ? "No strong evidence in either direction: none of the layers could read anything decisive from this file. The 50/50 split is the absence of a finding, not a result."
    : `${strengthWord}, based on ${basis} of ${totalLayers} layers.`;
  if (basis > 0 && platform) {
    sentence += " The file was recompressed and resized, most likely by a messaging or social platform, which removes provenance data and weakens the pixel-level layers.";
  } else if (basis > 0 && basis < totalLayers) {
    sentence += " The remaining layers found nothing either way.";
  }
  return { generated_pct: generated, authentic_pct: 100 - generated, basis_layers: basis, total_layers: totalLayers, sentence };
}

function verdictOf(layers, head, platform, rules) {
  const list = scored(layers, rules);
  const scores = list.map((x) => x.score);
  const strongGenerated = layers.some((l) => l.findings.some((f) => f.direction === "generated" && f.strength === "strong"));
  const p = head.generated_pct;
  let code;
  let summary;
  if (head.basis_layers === 0) {
    code = "no_evidence_found";
    summary = "Nothing in this file could be measured, so there is no evidence of generation. That is not a clean bill of health: it means the question could not be answered from this file, and the 50/50 split is the absence of a finding rather than a result.";
  } else if (scores.length && Math.max(...scores) - Math.min(...scores) >= 45) {
    code = "conflicting_evidence";
    summary = "The layers disagree: one reads strong generation indicators while another reads none. That pattern usually means the file was processed after it was made.";
  } else if (strongGenerated && p >= 60) {
    code = "strong_generation_evidence";
    summary = "At least one layer carries strong, specific evidence that the image was produced by a generative model.";
  } else if (p >= 72) {
    code = "strong_generation_evidence";
    summary = "The measurable layers agree on generation indicators, though none of them alone is conclusive.";
  } else if (p <= 38 && !strongGenerated) {
    code = "no_evidence_found";
    summary = "No layer found evidence of generation. This is an absence of evidence, not proof that the image is authentic.";
  } else {
    code = "conflicting_evidence";
    summary = "The evidence is mixed: some indicators point to generation and some do not, without enough weight either way.";
  }
  if (platform && code === "no_evidence_found") summary += " Confidence is lowered further because the file was recompressed.";
  let confidence = "low";
  if (head.basis_layers >= 2 && !platform) confidence = "moderate";
  if (head.basis_layers >= 3 && strongGenerated && !platform) confidence = "high";
  return { code, label: rules.verdict_labels[code], confidence, summary };
}

function decayOf(prov, comp, platform, rules) {
  const w = rules.decay_weights;
  const causes = [];
  const present = [];
  let decided = 0;
  let remaining = 0;

  // provenance: fully decidable here
  decided += w.provenance;
  const hasProvenance = Boolean(
    (prov.metrics.c2pa || {}).manifest_present
    || prov.metrics.generator_hits
    || prov.metrics.exif_present
    || prov.findings.some((f) => f.points && (f.direction === "generated" || f.direction === "authentic")));
  if (hasProvenance) {
    remaining += w.provenance;
    present.push({ kind: "Provenance data", weight: w.provenance, detail: "The file still carries metadata that says something about where it came from." });
  } else {
    causes.push({ cause: "Metadata removed or never written", weight: w.provenance,
      detail: "EXIF, XMP and C2PA are all absent. A platform upload strips them; so does a generator that writes none." });
  }

  // original resolution: decidable only when the platform signature fires
  let resolutionDecided = false;
  if (platform) {
    resolutionDecided = true;
    decided += w.original_resolution;
    causes.push({ cause: "Resized after it was made", weight: w.original_resolution,
      detail: "A platform-typical size and quality: the image was scaled after it was produced." });
  }

  const undecided = [];
  if (!resolutionDecided) undecided.push({ kind: "Original resolution", weight: w.original_resolution, why: "needs the resampling trace, which is a pixel measurement" });
  undecided.push({ kind: "First-generation save", weight: w.first_generation, why: "needs the recompression curve" });
  undecided.push({ kind: "Intact pixel structure", weight: w.pixel_structure, why: "needs the signal measurements" });

  const totalPoints = Object.values(w).reduce((a, v) => a + v, 0);
  // Reported against the whole 100 points the engine weighs, so the number means the
  // same thing here as on the desktop; what could not be measured is stated, not hidden.
  const pct = totalPoints > 0 ? Math.round((100 * remaining) / totalPoints) : 0;
  const missing = undecided.reduce((a, u) => a + u.weight, 0);
  const unmeasured = ` ${missing} of the ${totalPoints} points could not be measured here and are not counted either way.`;
  let sentence;
  if (pct >= 75) sentence = `Most of the evidence this file could carry is still here (${pct}%).`;
  else if (pct >= 40) sentence = `About ${pct}% of the evidence is still here: ${causes.map((c) => c.cause.toLowerCase()).join("; ")}.`;
  else if (pct > 0) sentence = `Only ${pct}% of the evidence is still here: ${causes.map((c) => c.cause.toLowerCase()).join("; ")}. A confident verdict is not possible from this file.`;
  else sentence = `None of the evidence this file could carry survived: ${causes.map((c) => c.cause.toLowerCase()).join("; ")}. Any verdict would be a guess.`;
  sentence += unmeasured;

  return {
    remaining_pct: pct,
    lost_pct: 100 - pct,
    sentence,
    causes,
    present,
    undecided,
    partial: true,
    decided_points: decided,
    total_points: totalPoints,
    weights: w,
    note: `The weights are the engine's own (${w.provenance}, ${w.first_generation}, ${w.original_resolution}, ${w.pixel_structure}). ${decided} of the ${totalPoints} points could be measured here: ${undecided.map((u) => u.kind.toLowerCase()).join(", ")} each need a measurement this path does not run.`,
  };
}

/* -------------------------------------------------------------------- entry */

export async function analyzeLight(bytes, name, rules) {
  const view = new Uint8Array(bytes);
  const header = view[0] === 0x89 && view[1] === 0x50 ? readPng(view) : readJpeg(view);
  const prov = provenanceLayer(view, header, rules);
  const comp = compressionLayer(header, rules);
  const platform = (comp.metrics.platform_recompression || {}).likely;

  const layers = [prov, comp].map((layer) => ({
    ...layer,
    status: layer.score === null ? "inconclusive"
      : layer.score >= 65 ? "generated" : layer.score <= 35 ? "authentic" : "inconclusive",
    summary: layer.findings.filter((f) => f.points).length
      ? layer.findings.filter((f) => f.points).sort((a, b) => Math.abs(b.points) - Math.abs(a.points))[0].title + "."
      : (layer.id === "provenance" ? "Nothing readable about where the file came from." : "No indicators either way."),
    score_kind: "indicator strength, not a probability",
  }));

  const totalLayers = 2;
  const head = headline(layers, platform, rules, totalLayers);
  const final = verdictOf(layers, head, platform, rules);
  const decay = decayOf(prov, comp, platform, rules);

  const limitations = [
    "This report came from the light path: metadata, file structure and compression read in JavaScript. No layer can prove an image is authentic, and a clean report means no evidence was found, not that none exists.",
    "The pixel layers did not run: noise and frequency measurements, CFA, JPEG ghost, the ELA map, PRNU and the conformal layer need the full engine, which runs in the desktop app and in the browser's full mode.",
    "Metadata can be edited or stripped by anyone, and a C2PA manifest can be removed by re-saving the file.",
  ];

  return {
    schema: "trustframe.report/1",
    engine_version: `${rules.engine_version}-light`,
    generated_at: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    file: {
      name, path: name, bytes: view.length, sha256: await sha256(view),
      format: header.format, mime: header.format === "PNG" ? "image/png" : "image/jpeg",
      width: header.width, height: header.height,
      has_alpha: false, frames: 1, icc_profile: false,
    },
    headline: head,
    verdict: final,
    layers,
    context: { platform_recompression: comp.metrics.platform_recompression },
    limitations,
    decay,
    artifacts: [],
    light: {
      ran: ["provenance", "compression"],
      skipped: [
        { id: "signals", name: "Signal inspection", why: "needs the pixel measurements" },
        { id: "cfa", name: "CFA and demosaicing", why: "needs the pixel measurements" },
        { id: "jpeg_ghost", name: "JPEG ghost", why: "needs the recompression curve" },
        { id: "spectrum", name: "Frequency spectrum", why: "needs the pixel measurements" },
        { id: "ela_map", name: "ELA and noise map", why: "needs the pixel measurements" },
        { id: "prnu", name: "PRNU", why: "needs a reference fingerprint" },
        { id: "conformal", name: "Conformal verdict", why: "needs a calibration set" },
        { id: "model", name: "Learned detector", why: "no model is bundled" },
      ],
    },
  };
}
