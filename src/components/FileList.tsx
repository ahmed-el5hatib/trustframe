import type { AnalysisItem } from "../types";

const DOT: Record<string, string> = {
  strong_generation_evidence: "gen",
  no_evidence_found: "auth",
  conflicting_evidence: "mixed",
};

export default function FileList({
  items,
  selected,
  onSelect,
}: {
  items: AnalysisItem[];
  selected: number;
  onSelect: (index: number) => void;
}) {
  return (
    <ul className="file-list">
      {items.map((item, index) => {
        const report = item.report;
        const code = report.verdict?.code ?? "conflicting_evidence";
        return (
          <li key={`${report.file.path}-${index}`}>
            <button
              className={`file-row ${index === selected ? "active" : ""}`}
              onClick={() => onSelect(index)}
            >
              <span className="thumb">
                {item.thumb ? <img src={item.thumb} alt="" /> : <span className="no-thumb" />}
              </span>
              <span className="file-meta">
                <span className="file-name" title={report.file.path}>
                  {report.file.name}
                </span>
                <span className="file-sub">
                  {report.error
                    ? "could not be read"
                    : (report.headline?.basis_layers ?? 0) === 0
                      ? "no evidence either way"
                      : `${report.headline.generated_pct}% AI-generated`}
                </span>
              </span>
              <span className={`dot ${DOT[code]}`} aria-label={report.verdict?.label} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
