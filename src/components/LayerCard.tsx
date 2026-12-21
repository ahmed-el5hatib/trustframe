import { useState } from "react";
import type { Layer } from "../types";

const STATUS_LABEL: Record<string, string> = {
  generated: "Generation indicators",
  authentic: "No indicators",
  inconclusive: "Nothing decisive",
  informational: "Not scored",
  unavailable: "Not available",
  needs_reference: "Needs a reference",
};

function metricRows(layer: Layer): [string, string][] {
  const m = layer.metrics ?? {};
  const rows: [string, string][] = [];
  const add = (label: string, value: unknown) => {
    if (value === undefined || value === null || value === "") return;
    rows.push([label, String(value)]);
  };
  if (layer.id === "provenance") {
    add("C2PA manifest", m.c2pa?.manifest_present ? "present" : "absent");
    add("Claim generator", m.c2pa?.claim_generator);
    add("Metadata fields", m.metadata_count);
    add("EXIF", m.exif_present ? "present" : "absent");
  } else if (layer.id === "compression") {
    add("JPEG quality estimate", m.jpeg?.quality_estimate);
    add("Chroma subsampling", m.jpeg?.chroma_subsampling ?? "n/a");
    add("Quantisation tables", m.jpeg?.quant_tables);
    add("Block grid ratio", m.blockiness?.ratio);
    add("Recompression dip", m.recompression?.best_dip
      ? `q${m.recompression.best_dip.quality} (${(m.recompression.best_dip.dip * 100).toFixed(1)}%)`
      : "none");
    add("ELA mean / p99", `${m.ela?.mean} / ${m.ela?.p99}`);
    add("Resampling peak", m.resampling?.peak_prominence);
  } else if (layer.id === "signals") {
    add("Noise floor", `${m.noise_std} grey levels (photos 1.7-5.3)`);
    add("Channel noise correlation", `${m.channel_noise_correlation?.mean} (photos 0.71-0.91)`);
    add("Noise uniformity", `${m.noise_uniformity?.block_cv} (photos 0.6-1.1)`);
    add("Spectral slope", m.spectrum_slope);
    add("High-frequency ratio", m.high_frequency_ratio);
    add("Upsampling peak", m.upsampling_peak_prominence);
    add("Clipped pixels", m.clipped_fraction);
  } else if (layer.id === "model") {
    add("Bundled model", m.bundled ? "yes" : "no");
  }
  return rows;
}

export default function LayerCard({ layer }: { layer: Layer }) {
  const [open, setOpen] = useState(false);
  const rows = metricRows(layer);
  return (
    <article className={`layer-card ${layer.status}`}>
      <header>
        <div>
          <h3>{layer.name}</h3>
          <div className="layer-status">{STATUS_LABEL[layer.status] ?? layer.status}</div>
        </div>
        <div className={`layer-score ${layer.score === null ? "none" : ""}`}>
          {layer.score === null ? (
            <span className="dash">not scored</span>
          ) : (
            <>
              {layer.score}
              <small>/100</small>
            </>
          )}
        </div>
      </header>

      <p className="layer-summary">{layer.summary}</p>

      <ul className="findings">
        {layer.findings.map((finding, index) => (
          <li key={index} className={`finding ${finding.strength}`}>
            <div className="finding-title">
              {finding.title}
              {finding.points ? (
                <span className="points">
                  {finding.points > 0 ? "+" : ""}
                  {finding.points}
                </span>
              ) : null}
            </div>
            <p>{finding.detail}</p>
          </li>
        ))}
      </ul>

      {rows.length > 0 && (
        <>
          <button className="disclose" onClick={() => setOpen(!open)}>
            {open ? "Hide measurements" : "Show measurements"}
          </button>
          {open && (
            <table className="metrics">
              <tbody>
                {rows.map(([label, value]) => (
                  <tr key={label}>
                    <th>{label}</th>
                    <td>{value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </article>
  );
}
