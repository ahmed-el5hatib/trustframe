"""Evaluate the candidate signal score on the labelled sample."""
import glob
import sys

import numpy as np

sys.path.insert(0, "/workspace/trustframe/engine")
from tools.feature_probe import features  # noqa: E402


def clamp(v, lo=0.0, hi=1.0):
    return max(lo, min(hi, v))


def combined(f):
    hf = f.get("hf_resid")
    zf = f.get("zero_frac")
    tx = f.get("noise_tex")
    parts = []
    if hf is not None:
        parts.append((0.45, clamp((0.90 - hf) / 0.20)))
    if zf is not None:
        parts.append((0.30, clamp((zf - 0.15) / 0.25)))
    if tx:
        parts.append((0.25, clamp((24.0 - tx) / 10.0)))
    total_w = sum(w for w, _ in parts)
    if total_w == 0:
        return 0.5
    return sum(w * v for w, v in parts) / total_w


def main():
    groups = {"real": sorted(glob.glob("/tmp/samples/coco/*.jpg")),
              "gen": sorted(glob.glob("/tmp/samples/calib/ai_*.jpg"))}
    for label, paths in groups.items():
        vals = []
        for p in paths:
            try:
                vals.append((combined(features(p)), p.split("/")[-1]))
            except Exception as exc:
                print("skip", p, exc)
        vals.sort()
        print("==", label)
        for v, n in vals:
            print("  %.3f  %s" % (v, n))
        arr = np.array([v for v, _ in vals])
        print("  median %.3f  p10 %.3f  p90 %.3f" % (np.median(arr), np.percentile(arr, 10),
                                                     np.percentile(arr, 90)))


if __name__ == "__main__":
    main()
