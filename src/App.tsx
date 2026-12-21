import { useCallback, useEffect, useMemo, useState } from "react";
import type { AnalysisItem, Report } from "./types";
import Headline from "./components/Headline";
import LayerCard from "./components/LayerCard";
import FileList from "./components/FileList";
import Lab from "./components/Lab";

type Api = {
  info: () => Promise<{ version: string; engine: string; platform: string }>;
  openImages: () => Promise<string[]>;
  openFolder: () => Promise<string[]>;
  analyze: (paths: string[]) => Promise<{ reports: Report[]; engine_version: string }>;
  imageDataUrl: (path: string, max?: number) => Promise<string | null>;
  savePdf: (report: Report, images: { original?: string; ela?: string }) => Promise<string | null>;
  runLab: (path: string) => Promise<any>;
  sanitize: (path: string) => Promise<any>;
  showItem: (path: string) => Promise<void>;
  pathForFile: (file: File) => string;
  onProgress: (cb: (p: { done: number; total: number; file: string }) => void) => () => void;
  onDemoPaths: (cb: (paths: string[]) => void) => void;
  onDemoLab: (cb: () => void) => void;
};

declare global {
  interface Window {
    trustframe?: Api;
  }
}

const LAYER_BLURB = [
  ["Provenance and metadata", "C2PA Content Credentials, EXIF, XMP and PNG text: what the file says about how it was made."],
  ["Compression and file forensics", "Quantisation tables, block grid, recompression dips, resampling and error level analysis."],
  ["Signal inspection", "Noise floor, channel noise correlation, spectral slope and upsampling peaks, with a photographic reference range."],
  ["Learned detector", "Not bundled in this build. It will only be added with a licence that allows shipping it and a measured error rate."],
];

export default function App() {
  const api = window.trustframe;
  const [items, setItems] = useState<AnalysisItem[]>([]);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState<{ done: number; total: number; file: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [info, setInfo] = useState<{ version: string; engine: string } | null>(null);
  const [detail, setDetail] = useState<{ original?: string; ela?: string }>({});
  const [tab, setTab] = useState<"inspect" | "lab">("inspect");
  const [demoLab, setDemoLab] = useState(false);

  const current = items[selected]?.report;

  useEffect(() => {
    api?.info().then((i) => setInfo({ version: i.version, engine: i.engine }));
    const off = api?.onProgress((p) => setBusy(p));
    api?.onDemoPaths((paths) => void run(paths));
    api?.onDemoLab(() => { setDemoLab(true); setTab("lab"); });
    return () => off?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let alive = true;
    setDetail({});
    if (!current) return;
    (async () => {
      const original = await api?.imageDataUrl(current.file.path, 1400);
      const elaPath = current.artifacts?.find((a) => a.id === "ela")?.path;
      const ela = elaPath ? await api?.imageDataUrl(elaPath, 900) : null;
      if (alive) setDetail({ original: original ?? undefined, ela: ela ?? undefined });
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.file.path]);

  const run = useCallback(
    async (paths: string[]) => {
      if (!api || !paths.length) return;
      setError(null);
      setSaved(null);
      setBusy({ done: 0, total: paths.length, file: paths[0] });
      try {
        const result = await api.analyze(paths);
        const next: AnalysisItem[] = [];
        for (const report of result.reports) {
          const thumb = report.error ? null : await api.imageDataUrl(report.file.path, 240);
          next.push({ report, thumb });
        }
        setItems((prev) => {
          const merged = [...next, ...prev];
          return merged;
        });
        setSelected(0);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(null);
      }
    },
    [api],
  );

  const onDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files ?? []);
    const paths = files.map((f) => api?.pathForFile(f) ?? "").filter(Boolean);
    if (paths.length) void run(paths);
  };

  const exportPdf = async () => {
    if (!api || !current) return;
    const path = await api.savePdf(current, detail);
    if (path) setSaved(path);
  };

  const counts = useMemo(() => {
    const out = { generated: 0, none: 0, conflicting: 0 };
    for (const item of items) {
      const code = item.report.verdict?.code;
      if (code === "strong_generation_evidence") out.generated += 1;
      else if (code === "no_evidence_found") out.none += 1;
      else out.conflicting += 1;
    }
    return out;
  }, [items]);

  return (
    <div
      className={`app ${dragging ? "dragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <header className="topbar">
        <div className="brand">
          <span className="mark" aria-hidden />
          TrustFrame
        </div>
        <div className="tagline">Local image evidence reports</div>
        <nav className="tabs">
          <button className={tab === "inspect" ? "tab active" : "tab"} onClick={() => setTab("inspect")}>
            Inspector
          </button>
          <button className={tab === "lab" ? "tab active" : "tab"} onClick={() => setTab("lab")}>
            Detector Lab
          </button>
        </nav>
        <div className="spacer" />
        <button className="ghost" onClick={async () => void run(await api!.openImages())}>
          Add images
        </button>
        <button className="ghost" onClick={async () => void run(await api!.openFolder())}>
          Add folder
        </button>
        <button className="primary" disabled={!current} onClick={exportPdf}>
          Export PDF report
        </button>
      </header>

      <div className="body">
        <aside className="sidebar">
          {items.length > 0 ? (
            <>
              <div className="sidebar-head">
                <span>{items.length} file{items.length === 1 ? "" : "s"}</span>
                <span className="muted">
                  {counts.generated} flagged &middot; {counts.none} no evidence &middot; {counts.conflicting} mixed
                </span>
              </div>
              <FileList items={items} selected={selected} onSelect={setSelected} />
            </>
          ) : (
            <div className="sidebar-empty">
              <p>Nothing analysed yet.</p>
              <p className="muted">Drop an image or a folder anywhere in this window.</p>
            </div>
          )}
          <div className="local-note">
            <strong>On this device only.</strong> No uploads, no account, no network calls during
            analysis.
          </div>
        </aside>

        {tab === "lab" && (
          <main className="detail">
            <Lab
              api={api as any}
              imagePath={current?.file.path}
              imageName={current?.file.name}
              currentPct={current?.headline.generated_pct}
              autoRun={demoLab}
            />
          </main>
        )}
        <main className={`detail ${tab === "lab" ? "hidden" : ""}`}>
          {error && <div className="banner error">{error}</div>}
          {saved && (
            <div className="banner ok">
              Report saved to <span className="mono">{saved}</span>{" "}
              <button className="link" onClick={() => void api?.showItem(saved)}>
                Show in folder
              </button>
            </div>
          )}

          {!current && !busy && (
            <section className="empty">
              <h1>Drop an image, or a whole folder</h1>
              <p className="lead">
                TrustFrame reads what the file itself can prove: its provenance, how it was
                compressed, and what its pixels measure. It reports evidence, not a yes or no.
              </p>
              <div className="empty-actions">
                <button className="primary" onClick={async () => void run(await api!.openImages())}>
                  Choose images
                </button>
                <button className="ghost" onClick={async () => void run(await api!.openFolder())}>
                  Choose a folder
                </button>
              </div>
              <ul className="layer-blurb">
                {LAYER_BLURB.map(([title, text]) => (
                  <li key={title}>
                    <span>{title}</span>
                    {text}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {current && (
            <>
              {current.error ? (
                <div className="banner error">
                  Could not analyse {current.file.name}: {current.error}
                </div>
              ) : (
                <>
                  <Headline report={current} />
                  <div className="layers">
                    {current.layers.map((layer) => (
                      <LayerCard key={layer.id} layer={layer} />
                    ))}
                  </div>
                  <section className="limits">
                    <h3>What this report cannot tell you</h3>
                    <ul>
                      {current.limitations.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </section>
                </>
              )}
            </>
          )}
        </main>
      </div>

      {busy && (
        <div className="progress">
          <div className="progress-bar" style={{ width: `${Math.round((busy.done / Math.max(1, busy.total)) * 100)}%` }} />
          <span>
            Analysing {busy.done} of {busy.total}: {busy.file.split(/[\\/]/).pop()}
          </span>
        </div>
      )}
      {dragging && <div className="drop-overlay">Drop to analyse</div>}
      {info && (
        <div className="statusbar">
          TrustFrame {info.version} &middot; engine {info.engine}
        </div>
      )}
    </div>
  );
}
