import { useEffect, useRef, useState } from "react";

type LabApi = {
  runLab: (path: string) => Promise<any>;
  sanitize: (path: string) => Promise<any>;
  savePdf: (report: any, images: any) => Promise<string | null>;
  imageDataUrl: (path: string, max?: number) => Promise<string | null>;
  showItem: (path: string) => Promise<void>;
  rebuild: (path: string, transform: string) => Promise<any>;
  saveCard: (result: any) => Promise<string | null>;
};

function pct(value: number | undefined): string {
  return typeof value === "number" ? `${value}%` : "–";
}

export default function Lab({
  api,
  imagePath,
  imageName,
  currentPct,
  autoRun,
}: {
  api: LabApi;
  imagePath?: string;
  imageName?: string;
  currentPct?: number;
  autoRun?: boolean;
}) {
  const [lab, setLab] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sanitized, setSanitized] = useState<any>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [rebuild, setRebuild] = useState<any>(null);
  const [rebuildTransform, setRebuildTransform] = useState("roundtrip_resize");
  const [cardSaved, setCardSaved] = useState<string | null>(null);

  const started = useRef(false);
  useEffect(() => {
    if (autoRun && imagePath && !started.current) {
      started.current = true;
      void run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, imagePath]);

  const run = async () => {
    if (!imagePath) return;
    setBusy(true);
    setError(null);
    setSanitized(null);
    setSaved(null);
    try {
      const result = await api.runLab(imagePath);
      setLab(result);
      if (autoRun) {
        try {
          setRebuild(await api.rebuild(imagePath, rebuildTransform));
        } catch {
          /* the lab result still stands on its own */
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runSanitize = async () => {
    if (!imagePath) return;
    setBusy(true);
    setError(null);
    try {
      setSanitized(await api.sanitize(imagePath));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runRebuild = async () => {
    if (!imagePath) return;
    setBusy(true);
    setError(null);
    setCardSaved(null);
    try {
      setRebuild(await api.rebuild(imagePath, rebuildTransform));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const saveCard = async () => {
    if (!rebuild) return;
    const path = await api.saveCard(rebuild);
    if (path) setCardSaved(path);
  };

  const exportSanitize = async () => {
    if (!sanitized) return;
    const original = await api.imageDataUrl(sanitized.output, 1400);
    const path = await api.savePdf(sanitized.report, { original: original ?? undefined });
    if (path) setSaved(path);
  };

  if (!imagePath) {
    return (
      <section className="empty">
        <h1>Detector Lab</h1>
        <p className="lead">
          Analyse an image in the Inspector first, then come back here. The Lab runs that
          image through a fixed set of transforms and measures what each one did to the
          evidence.
        </p>
      </section>
    );
  }

  return (
    <section className="lab">
      <header className="lab-head">
        <div>
          <h1>Detector Lab</h1>
          <p className="lead">
            Runs <strong>{imageName}</strong> through a fixed transform set and reports what
            each transform did to the evidence. It measures; it does not search for a
            transform that hides anything.
          </p>
        </div>
        <div className="lab-actions">
          <button className="primary" disabled={busy} onClick={run}>
            {busy ? "Working…" : "Run the transform set"}
          </button>
          <button className="ghost" disabled={busy} onClick={runSanitize}>
            Sanitize a copy
          </button>
        </div>
      </header>

      <div className="lab-note">
        <strong>Read this before the numbers.</strong> A transform can lower the score by
        destroying evidence. That is not the same as making the image original: a watermark
        embedded in the pixels, or a detector trained on the generator, is unaffected. The
        current score for this file is {pct(currentPct)}.
      </div>

      {error && <div className="banner error">{error}</div>}
      {saved && <div className="banner ok">Report saved to <span className="mono">{saved}</span></div>}

      {lab && (
        <div className="lab-results">
          <div className="lab-source">
            <span>Source</span>
            <strong>{lab.source.name}</strong>
            <span className="lab-score">{pct(lab.source.summary.generated_pct)}</span>
            <span className="muted">
              {lab.source.summary.basis_layers} of 3 layers carried evidence
            </span>
          </div>

          {lab.transforms.map((entry: any) => {
            const before = entry.before?.generated_pct;
            const after = entry.after?.generated_pct;
            const delta = typeof before === "number" && typeof after === "number" ? after - before : null;
            return (
              <article key={entry.id} className="lab-row">
                <div className="lab-row-head">
                  <div>
                    <h3>{entry.label}</h3>
                    <div className="muted">{entry.detail}</div>
                  </div>
                  <div className="lab-pair">
                    <span className="before">{pct(before)}</span>
                    <span className="arrow">→</span>
                    <span className={`after ${delta && delta < 0 ? "down" : delta && delta > 0 ? "up" : ""}`}>
                      {pct(after)}
                    </span>
                  </div>
                </div>
                <p className="lab-note-line">{entry.note}</p>
                {entry.lost_findings?.length > 0 && (
                  <ul className="lab-lost">
                    {entry.lost_findings.map((item: any) => (
                      <li key={item.title}>
                        <span className="lost-points">−{Math.abs(item.points)}</span>
                        {item.title} <span className="muted">({item.layer})</span>
                      </li>
                    ))}
                  </ul>
                )}
                {entry.visual && (
                  <div className="lab-visual">
                    {entry.visual.ssim === null ? (
                      <span className="muted">{entry.visual.compared}</span>
                    ) : (
                      <>
                        <span><strong>SSIM {entry.visual.ssim}</strong></span>
                        <span className="muted">PSNR {entry.visual.psnr} dB</span>
                        <span className="muted">visual cost against the original</span>
                      </>
                    )}
                  </div>
                )}
                {entry.output && (
                  <div className="lab-output">
                    <span className="muted">
                      Output: {entry.output.width} × {entry.output.height} ·{" "}
                      {Math.round(entry.output.bytes / 1024)} KB
                    </span>
                    <button className="link" onClick={() => void api.showItem(entry.output.path)}>
                      Show file
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <section className="rebuild">
        <div className="rebuild-head">
          <div>
            <h2>Rebuild</h2>
            <p className="lead">
              Strip metadata, run one round trip, re-encode. The inverse restores the
              appearance, not the data: the detail the fingerprint lives in is gone, and
              every step is written into an edit chain you can read and repeat.
            </p>
          </div>
          <div className="rebuild-actions">
            <select
              value={rebuildTransform}
              onChange={(e) => setRebuildTransform(e.target.value)}
              className="select"
            >
              <option value="roundtrip_resize">Downscale to 50% and back</option>
              <option value="roundtrip_jpeg">JPEG encode and decode</option>
            </select>
            <button className="primary" disabled={busy} onClick={runRebuild}>
              Rebuild a copy
            </button>
          </div>
        </div>

        {cardSaved && (
          <div className="banner ok">
            Edit-chain card saved to <span className="mono">{cardSaved}</span>
          </div>
        )}

        {rebuild && (
          <article className="lab-row rebuild-card">
            <div className="lab-row-head">
              <div>
                <h3>{rebuild.transform_label}</h3>
                <div className="muted">Edit chain, recorded by the engine.</div>
              </div>
              <div className="lab-pair">
                <span className="before">{pct(rebuild.before?.generated_pct)}</span>
                <span className="arrow">→</span>
                <span className="after down">{pct(rebuild.after?.generated_pct)}</span>
              </div>
            </div>
            <div className="lab-visual">
              <span><strong>SSIM {rebuild.visual?.ssim}</strong></span>
              <span className="muted">PSNR {rebuild.visual?.psnr} dB</span>
              <span className="muted">
                {rebuild.visual?.width} × {rebuild.visual?.height}
              </span>
            </div>
            <ol className="chain">
              {rebuild.chain?.map((step: any) => (
                <li key={step.index}>
                  <span className="chain-action">{step.action}</span>
                  <span className="chain-params mono">{JSON.stringify(step.params)}</span>
                  <span className="chain-at">{step.at}</span>
                </li>
              ))}
            </ol>
            <p className="lab-note-line">{rebuild.note}</p>
            <div className="lab-output">
              <button className="link" onClick={() => void api.showItem(rebuild.output)}>
                Show the rebuilt file
              </button>
              <button className="link" onClick={saveCard}>
                Save the edit-chain card (PNG)
              </button>
            </div>
          </article>
        )}
      </section>

      {sanitized && (
        <article className="lab-row sanitize">
          <div className="lab-row-head">
            <div>
              <h3>Sanitize</h3>
              <div className="muted">Metadata stripped and the image re-encoded.</div>
            </div>
            <div className="lab-pair">
              <span className="before">{pct(sanitized.before.generated_pct)}</span>
              <span className="arrow">→</span>
              <span className="after">{pct(sanitized.after.generated_pct)}</span>
            </div>
          </div>
          <ul className="lab-lost">
            {sanitized.removed.map((item: string) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="lab-note-line">{sanitized.note}</p>
          <div className="lab-output">
            <button className="link" onClick={() => void api.showItem(sanitized.output)}>
              Show the sanitized file
            </button>
            <button className="link" onClick={exportSanitize}>
              Export its report as PDF
            </button>
          </div>
        </article>
      )}
    </section>
  );
}
