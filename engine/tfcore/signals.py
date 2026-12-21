"""Layer 3: signal inspection.

Reports four pixel-level measurements that are usually described as the tells of
synthesis: the noise floor, how much the noise correlates across colour
channels, the shape of the frequency spectrum, and periodic peaks left by
upsampling.

They are reported, and in this build they are **not scored**. The reason is
measured, not cautious: on a 40-image sample (20 camera photographs, 20
generated images) these numbers separated the two classes only while the files
were first-generation, and once a photograph was recompressed the way a
messaging app recompresses it, the photographs scored higher than the generated
images. The measurements follow smoothness and compression, not synthesis.
Turning them into a generation score would put a confident number on the screen
with nothing behind it. docs/calibration.md has the numbers.
"""
from __future__ import annotations

import numpy as np

from .common import luma, r3

CROP = 1024

# Median and interquartile range measured on 20 unmodified camera photographs
# (COCO val2017). Shown next to each measurement so a reader can see where the
# file sits. Not a decision boundary.
REFERENCE = {
    "noise_std": {"median": 2.6, "p25": 1.7, "p75": 5.3, "unit": "grey levels"},
    "channel_correlation": {"median": 0.86, "p25": 0.71, "p75": 0.91, "unit": ""},
    "spectrum_slope": {"median": -2.4, "p25": -3.5, "p75": -2.1, "unit": ""},
    "high_frequency_ratio": {"median": 0.91, "p25": 0.83, "p75": 0.93, "unit": ""},
    "block_cv": {"median": 0.85, "p25": 0.6, "p75": 1.1, "unit": ""},
}


def _finding(title, detail, strength="info", direction="neutral", points=0, evidence=None):
    return {"title": title, "detail": detail, "strength": strength,
            "direction": direction, "points": points, "evidence": evidence or {}}


def _box_blur(a, r=1):
    k = 2 * r + 1
    pad = np.pad(a, r, mode="reflect")
    c = pad.cumsum(0).cumsum(1)
    c = np.pad(c, ((1, 0), (1, 0)))
    h, w = a.shape
    s = c[k:k + h, k:k + w] - c[0:h, k:k + w] - c[k:k + h, 0:w] + c[0:h, 0:w]
    return s / float(k * k)


def _center(a, size=CROP):
    h, w = a.shape[:2]
    ch, cw = min(size, h), min(size, w)
    y0, x0 = (h - ch) // 2, (w - cw) // 2
    return a[y0:y0 + ch, x0:x0 + cw]


def _corr(a, b):
    a = a.ravel() - a.mean()
    b = b.ravel() - b.mean()
    da = float(np.sqrt((a * a).sum()))
    db = float(np.sqrt((b * b).sum()))
    if da < 1e-6 or db < 1e-6:
        return 0.0
    return float((a * b).sum() / (da * db))


def _radial_spectrum(lum):
    crop = _center(lum, CROP)
    h, w = crop.shape
    win = np.outer(np.hanning(h), np.hanning(w))
    spec = np.abs(np.fft.fftshift(np.fft.fft2(crop * win))) ** 2
    fy = np.fft.fftshift(np.fft.fftfreq(h))[:, None]
    fx = np.fft.fftshift(np.fft.fftfreq(w))[None, :]
    radius = np.sqrt(fx ** 2 + fy ** 2)
    bins = np.linspace(0.0, 0.5, 26)
    idx = np.digitize(radius.ravel(), bins) - 1
    power = spec.ravel()
    out = []
    for i in range(len(bins) - 1):
        mask = idx == i
        if mask.sum() > 8:
            out.append((float(bins[i] + bins[i + 1]) / 2.0, float(power[mask].mean())))
    return out


def analyze(im, raw, path_info):
    arr = np.asarray(im.convert("RGB"), dtype=np.float32)
    findings = []
    metrics = {"scored": False}

    residual = np.stack([c - _box_blur(c) for c in np.moveaxis(arr, 2, 0)], axis=2)
    noise_std = float(residual.std())
    metrics["noise_std"] = r3(noise_std)

    rg = _corr(residual[:, :, 0], residual[:, :, 1])
    gb = _corr(residual[:, :, 1], residual[:, :, 2])
    rb = _corr(residual[:, :, 0], residual[:, :, 2])
    chan = float(np.mean([rg, gb, rb]))
    metrics["channel_noise_correlation"] = {"rg": r3(rg), "gb": r3(gb), "rb": r3(rb),
                                            "mean": r3(chan)}

    lum = luma(arr)
    block = 64
    h, w = lum.shape
    if h >= block and w >= block:
        res_l = lum - _box_blur(lum)
        stds = []
        for y in range(0, h - block + 1, block):
            for x in range(0, w - block + 1, block):
                stds.append(float(res_l[y:y + block, x:x + block].std()))
        stds = np.asarray(stds)
        mean_std = float(stds.mean())
        cv = float(stds.std() / mean_std) if mean_std > 1e-6 else 0.0
        metrics["noise_uniformity"] = {"block_cv": r3(cv),
                                       "mean_block_std": r3(mean_std),
                                       "blocks": int(stds.size)}

    spectrum = _radial_spectrum(lum)
    metrics["radial_spectrum"] = [{"freq": r3(f), "power": r3(p)} for f, p in spectrum]
    if len(spectrum) >= 8:
        freqs = np.array([f for f, _ in spectrum])
        powers = np.array([p for _, p in spectrum])
        total = float(powers.sum())
        if total > 0:
            metrics["high_frequency_ratio"] = r3(float(powers[freqs >= 0.25].sum() / total))
        good = (freqs >= 0.02) & (powers > 0)
        if good.sum() >= 6:
            metrics["spectrum_slope"] = r3(
                float(np.polyfit(np.log(freqs[good]), np.log(powers[good]), 1)[0]))

    crop = _center(lum, 512)
    if crop.shape[0] >= 128 and crop.shape[1] >= 128:
        res = crop - _box_blur(crop)
        spec = np.abs(np.fft.fftshift(np.fft.fft2(res)))
        h2, w2 = spec.shape
        yy, xx = np.mgrid[0:h2, 0:w2]
        radius = np.sqrt((yy - h2 // 2) ** 2 + (xx - w2 // 2) ** 2)
        inner = spec[radius < min(h2, w2) * 0.12]
        outer = spec[radius > min(h2, w2) * 0.30]
        if inner.size > 16 and outer.size > 16:
            base = float(np.median(outer)) + 1e-9
            metrics["upsampling_peak_prominence"] = r3(float(outer.max() / base))

    metrics["clipped_fraction"] = r3(float(((arr <= 0.5) | (arr >= 254.5)).mean()))
    metrics["reference"] = REFERENCE

    metrics["outside_reference"] = []
    for key, ref in REFERENCE.items():
        value = metrics.get(key)
        if key == "channel_correlation":
            value = chan
        elif key == "block_cv":
            value = (metrics.get("noise_uniformity") or {}).get("block_cv")
        if value is None:
            continue
        if value < ref["p25"] or value > ref["p75"]:
            metrics["outside_reference"].append({
                "metric": key, "value": r3(value),
                "reference_median": ref["median"],
                "reference_range": [ref["p25"], ref["p75"]],
            })

    findings.append(_finding(
        "Measurements reported, not scored",
        "The noise floor, channel noise correlation, spectral slope and upsampling "
        "peaks are shown with the range measured on unmodified photographs. This "
        "build does not turn them into a generation score: on a 40-image sample they "
        "separated generated images from photographs only before recompression, and "
        "recompressed photographs scored higher than generated images. Read them as "
        "descriptions of the file, not as a verdict.",
        "info", "neutral", 0,
        {"outside_reference": metrics["outside_reference"]},
    ))
    if metrics["outside_reference"]:
        findings.append(_finding(
            "%d measurement(s) outside the photographic reference range"
            % len(metrics["outside_reference"]),
            "Values outside the interquartile range of the reference sample: %s. "
            "Ordinary editing, recompression and content all move these numbers, so "
            "this is not evidence of generation on its own."
            % ", ".join(o["metric"] for o in metrics["outside_reference"]),
            "info", "neutral", 0,
            {"metrics": metrics["outside_reference"]},
        ))

    return {
        "id": "signals",
        "name": "Signal inspection",
        "status": "informational",
        "score": None,
        "summary": "Measurements reported with a photographic reference range; not scored in this build.",
        "findings": findings,
        "metrics": metrics,
    }
