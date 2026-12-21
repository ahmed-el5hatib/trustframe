import type { Report } from "../types";

const VERDICT_CLASS: Record<string, string> = {
  strong_generation_evidence: "gen",
  no_evidence_found: "auth",
  conflicting_evidence: "mixed",
};

function kb(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function Headline({ report }: { report: Report }) {
  const { headline, verdict, file } = report;
  return (
    <section className={`headline ${VERDICT_CLASS[verdict.code] ?? "mixed"}`}>
      <div className="headline-top">
        <div className="headline-file">
          <h1 title={file.path}>{file.name}</h1>
          <div className="muted">
            {file.width} &times; {file.height} &middot; {file.format} &middot; {kb(file.bytes)}
            {file.has_alpha ? " \u00b7 alpha" : ""}
          </div>
        </div>
        <div className={`verdict-chip ${VERDICT_CLASS[verdict.code] ?? "mixed"}`}>
          {verdict.label}
        </div>
      </div>

      <div className="scoreline">
        <div className="score gen">
          <span className="num">{headline.generated_pct}%</span>
          <span className="cap">AI-generated</span>
        </div>
        <div className="score-bar" aria-hidden>
          <div className="fill gen" style={{ width: `${headline.generated_pct}%` }} />
          <div className="fill auth" style={{ width: `${headline.authentic_pct}%` }} />
        </div>
        <div className="score auth">
          <span className="num">{headline.authentic_pct}%</span>
          <span className="cap">authentic</span>
        </div>
      </div>

      <p className="sentence">{headline.sentence}</p>
      <p className="explain">
        The split is a likelihood computed from the evidence found in this file, weighted by what
        each layer could actually measure. It is not a probability that the image is authentic, and
        no layer here can prove that.
      </p>

      {report.decay && (
        <div className={`decay ${report.decay.remaining_pct >= 75 ? "good" : report.decay.remaining_pct >= 40 ? "mid" : "bad"}`}>
          <div className="decay-top">
            <span className="decay-num">{report.decay.remaining_pct}%</span>
            <span className="decay-label">of the evidence this file could carry survived</span>
          </div>
          <div className="decay-bar">
            <div className="decay-fill" style={{ width: `${report.decay.remaining_pct}%` }} />
          </div>
          <p className="decay-sentence">{report.decay.sentence}</p>
          {report.decay.causes.length > 0 && (
            <ul className="decay-causes">
              {report.decay.causes.map((cause) => (
                <li key={cause.cause}>
                  <strong>{cause.cause}</strong> <span className="muted">−{cause.weight}</span>
                  <div className="muted">{cause.detail}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="headline-foot">
        <span className={`conf ${verdict.confidence}`}>{verdict.confidence} confidence</span>
        <span className="muted">
          {headline.basis_layers} of {headline.total_layers} layers carried a measurable signal
        </span>
      </div>
    </section>
  );
}
