"""Feature experiment: which pixel measurements actually separate the classes?

Runs candidate metrics over a labelled sample and prints the per-class spread so
thresholds can be set from measurement. Not part of the app.
"""
import glob
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, "/workspace/trustframe/engine")
from tfcore.common import luma  # noqa: E402
from tfcore.signals import _box_blur, _corr  # noqa: E402


def features(path):
    im = Image.open(path).convert("RGB")
    if max(im.size) > 1600:
        im = im.resize((int(im.size[0] * 1600 / max(im.size)), int(im.size[1] * 1600 / max(im.size))))
    a = np.asarray(im, dtype=np.float32)
    res = np.stack([c - _box_blur(c) for c in np.moveaxis(a, 2, 0)], axis=2)
    lum = luma(a)
    gy, gx = np.gradient(lum)
    grad = np.sqrt(gx ** 2 + gy ** 2)
    flat = grad < np.percentile(grad, 30)
    tex = grad > np.percentile(grad, 85)
    out = {}
    out["corr_all"] = float(np.mean([
        _corr(res[:, :, 0], res[:, :, 1]), _corr(res[:, :, 1], res[:, :, 2]),
        _corr(res[:, :, 0], res[:, :, 2])]))
    rf = res[flat]
    out["corr_flat"] = float(np.mean([
        _corr(res[:, :, 0][flat], res[:, :, 1][flat]),
        _corr(res[:, :, 1][flat], res[:, :, 2][flat]),
        _corr(res[:, :, 0][flat], res[:, :, 2][flat])]))
    out["noise_flat"] = float(rf.std())
    out["noise_tex"] = float(res[tex].std()) if tex.sum() > 100 else 0.0
    out["noise_ratio"] = out["noise_flat"] / (out["noise_tex"] + 1e-6)
    ch_std = [float(res[:, :, i][flat].std()) for i in range(3)]
    out["ch_ratio"] = float(max(ch_std) / (min(ch_std) + 1e-6))
    # residual spectrum high-frequency fraction
    crop = lum[: min(768, lum.shape[0]), : min(768, lum.shape[1])]
    r = crop - _box_blur(crop)
    spec = np.abs(np.fft.fftshift(np.fft.fft2(r * np.outer(np.hanning(r.shape[0]), np.hanning(r.shape[1]))))) ** 2
    h, w = spec.shape
    yy, xx = np.mgrid[0:h, 0:w]
    rad = np.sqrt((yy - h / 2) ** 2 + (xx - w / 2) ** 2) / (min(h, w) / 2)
    tot = spec.sum()
    out["hf_resid"] = float(spec[rad > 0.5].sum() / tot) if tot > 0 else 0.0
    out["zero_frac"] = float((np.abs(res) < 0.5).mean())
    out["clip"] = float(((a <= 0.5) | (a >= 254.5)).mean())
    uniq = len(np.unique((a[:, :, 0].astype(np.int64) * 65536 + a[:, :, 1].astype(np.int64) * 256 + a[:, :, 2].astype(np.int64))))
    out["colors_per_px"] = uniq / float(a.shape[0] * a.shape[1])
    return out


def main():
    groups = {"real": sorted(glob.glob("/tmp/samples/coco/*.jpg")),
              "gen": sorted(glob.glob("/tmp/samples/calib/ai_*.jpg"))}
    table = {}
    for label, paths in groups.items():
        for p in paths:
            try:
                f = features(p)
            except Exception as exc:
                print("skip", p, exc, file=sys.stderr)
                continue
            table.setdefault(label, []).append(f)
    keys = sorted(table["real"][0].keys())
    print("metric,real_p25,real_med,real_p75,gen_p25,gen_med,gen_p75")
    for k in keys:
        rv = np.array([t[k] for t in table["real"]])
        gv = np.array([t[k] for t in table["gen"]])
        print("%s,%.4f,%.4f,%.4f,%.4f,%.4f,%.4f" % (
            k, np.percentile(rv, 25), np.median(rv), np.percentile(rv, 75),
            np.percentile(gv, 25), np.median(gv), np.percentile(gv, 75)))


if __name__ == "__main__":
    main()
