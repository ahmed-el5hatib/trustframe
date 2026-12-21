"""Measure the engine over a labelled sample and print a table.

Usage: python3 tools/calibrate.py /tmp/samples/calib /tmp/samples/real_*.jpg

Prints one row per image: the metrics the thresholds in signals.py depend on,
plus the headline percentage, so the thresholds can be set from measurement
instead of guesswork.
"""
import glob
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from tfcore.analyze import analyze_file  # noqa: E402


def label_of(path):
    name = os.path.basename(path).lower()
    if name.startswith(("aiart", "gen", "generated")):
        return "generated"
    return "real"


def main():
    paths = []
    for arg in sys.argv[1:]:
        paths.extend(sorted(glob.glob(arg)))
    rows = []
    for p in paths:
        try:
            r = analyze_file(p, artifact_dir="/tmp/calib-artifacts")
        except Exception as exc:
            print("FAIL", p, exc, file=sys.stderr)
            continue
        layers = {l["id"]: l for l in r["layers"]}
        sig = layers["signals"].get("metrics", {})
        comp = layers["compression"].get("metrics", {})
        rows.append({
            "file": os.path.basename(p),
            "label": label_of(p),
            "size": "%dx%d" % (r["file"]["width"], r["file"]["height"]),
            "pct": r["headline"]["generated_pct"],
            "basis": r["headline"]["basis_layers"],
            "chan": (sig.get("channel_noise_correlation") or {}).get("mean"),
            "noise": sig.get("noise_std"),
            "cv": (sig.get("noise_uniformity") or {}).get("block_cv"),
            "hf": sig.get("high_frequency_ratio"),
            "slope": sig.get("spectrum_slope"),
            "peak": sig.get("upsampling_peak_prominence"),
            "q": (comp.get("jpeg") or {}).get("quality_estimate"),
            "verdict": r["verdict"]["code"][:12],
        })
    keys = ["file", "label", "size", "pct", "basis", "chan", "noise", "cv", "hf",
            "slope", "peak", "q", "verdict"]
    print(",".join(keys))
    for row in rows:
        print(",".join(str(row.get(k)) for k in keys))
    with open("/tmp/calibration.json", "w") as fh:
        json.dump(rows, fh, indent=2)


if __name__ == "__main__":
    main()
