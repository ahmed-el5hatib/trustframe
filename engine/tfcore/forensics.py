"""Forensic layers added in 1.3.

Each one measures a single property of the pixels and reports it with its own
limits. None of them is allowed to declare an image generated on its own: they
are descriptive layers, and the two that need a reference set say so instead of
producing a number they cannot back.
"""
from __future__ import annotations

import os

import numpy as np
from PIL import Image, ImageDraw

from .common import luma, r3
from .signals import _box_blur, _center


def _finding(title, detail, strength="info", direction="neutral", points=0, evidence=None):
    return {"title": title, "detail": detail, "strength": strength,
            "direction": direction, "points": points, "evidence": evidence or {}}


def _layer(layer_id, name, status, summary, findings, metrics, score=None):
    return {"id": layer_id, "name": name, "status": status, "score": score,
            "summary": summary, "findings": findings, "metrics": metrics}


def _checkerboard_peak(lum):
    """Energy at the 2x2 checkerboard frequency, relative to its neighbourhood."""
    crop = _center(lum, 512)
    if crop.shape[0] < 64 or crop.shape[1] < 64:
        return None
    res = crop - _box_blur(crop)
    spec = np.abs(np.fft.fftshift(np.fft.fft2(res)))
    h, w = spec.shape
    cy, cx = h // 2, w // 2
    yy, xx = np.mgrid[0:h, 0:w]
    dist = np.sqrt((yy - cy) ** 2 + (xx - cx) ** 2)
    ring = (dist > min(h, w) * 0.35) & (dist < min(h, w) * 0.48)
    base = float(np.median(spec[ring])) + 1e-9
    peak = float(spec[ring].max())
    return {"peak_over_median": r3(peak / base)}


def cfa(im, raw, path_info):
    """Colour-filter-array periodicity: a demosaicing trace cameras leave."""
    arr = np.asarray(im.convert("RGB"), dtype=np.float32)
    lum = luma(arr)
    metrics = {}
    result = _checkerboard_peak(lum)
    metrics["checkerboard"] = result

    # Channel-difference residual: cameras show structure here, synthesis does not.
    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
    d1 = g - (r + b) / 2.0
    crop = _center(d1, 512)
    if crop.shape[0] >= 64:
        spec = np.abs(np.fft.fftshift(np.fft.fft2(crop - crop.mean())))
        h, w = spec.shape
        cy, cx = h // 2, w // 2
        yy, xx = np.mgrid[0:h, 0:w]
        dist = np.sqrt((yy - cy) ** 2 + (xx - cx) ** 2)
        inner = dist < min(h, w) * 0.05
        outer = (dist > min(h, w) * 0.2) & (dist < min(h, w) * 0.45)
        metrics["channel_spectrum"] = {
            "low_energy": r3(float(spec[inner].mean()) if inner.any() else 0.0),
            "high_median": r3(float(np.median(spec[outer])) if outer.any() else 0.0),
        }

    findings = [_finding(
        "Demosaicing periodicity measured, not scored",
        "A camera sensor samples one colour per pixel and interpolates the rest, "
        "which leaves a periodic 2x2 trace. This build measures that trace "
        "(peak-to-median energy at the checkerboard frequency) but does not score "
        "it: on recompressed files the trace is destroyed, and a high value is not "
        "evidence of generation on its own.",
        "info", "neutral", 0,
        {"checkerboard": result},
    )]
    if result and result["peak_over_median"] and result["peak_over_median"] > 12:
        findings.append(_finding(
            "Strong periodic trace at the checkerboard frequency",
            "Peak energy is %.1fx the local median, the shape a Bayer demosaicing "
            "leaves behind." % result["peak_over_median"],
            "info", "authentic", 0,
            {"peak_over_median": result["peak_over_median"]},
        ))
    return _layer("cfa", "CFA and demosaicing", "informational",
                  "Periodicity measured; not scored in this build.", findings, metrics)


def jpeg_ghost(im, raw, path_info):
    """Second block grid: was the file saved more than once?"""
    from .compression import recompression_curve
    rc = recompression_curve(im)
    dip = rc.get("best_dip")
    metrics = {"recompression": rc}
    findings = []
    if dip and dip["dip"] > 0.03:
        findings.append(_finding(
            "Second JPEG generation detected",
            "Re-encoding error dips %.1f%% at quality %d, which is what an earlier "
            "save at that quality leaves behind. The file was saved at least twice."
            % (dip["dip"] * 100, dip["quality"]),
            "moderate", "neutral", 0,
            {"dip": dip["dip"], "quality": dip["quality"]},
        ))
    else:
        findings.append(_finding(
            "No second generation detected",
            "The recompression curve has no dip, so this file looks like a single "
            "save. That does not mean it was not edited before it was saved.",
            "info", "neutral", 0,
        ))
    return _layer("jpeg_ghost", "JPEG ghost (double compression)", "informational",
                  "Reports whether a second block grid is present.",
                  findings, metrics)


def spectrum(im, raw, path_info):
    """Radial power spectrum with the slope, and a plotted curve."""
    from .signals import _radial_spectrum
    lum = luma(np.asarray(im.convert("RGB"), dtype=np.float32))
    spec = _radial_spectrum(lum)
    metrics = {"spectrum": [{"freq": r3(f), "power": r3(p)} for f, p in spec]}
    slope = None
    if len(spec) >= 8:
        freqs = np.array([f for f, _ in spec])
        powers = np.array([p for _, p in spec])
        good = (freqs >= 0.02) & (powers > 0)
        if good.sum() >= 6:
            slope = float(np.polyfit(np.log(freqs[good]), np.log(powers[good]), 1)[0])
            metrics["slope"] = r3(slope)

    artifact = os.path.join(path_info["artifact_dir"], "%s-spectrum.png" % path_info["stem"])
    if spec:
        try:
            _plot(spec, artifact)
            metrics["artifact"] = artifact
        except Exception:
            metrics["artifact"] = None

    findings = [_finding(
        "Radial spectrum plotted",
        "Power falls off with frequency at a slope of %s. Cameras and generators "
        "differ here, but so do denoising, sharpening and recompression, so the "
        "curve is shown as a description of the file." % (r3(slope) if slope else "n/a"),
        "info", "neutral", 0, {"slope": r3(slope) if slope else None},
    )]
    return _layer("spectrum", "Frequency spectrum (FFT)", "informational",
                  "Radial power spectrum with its slope, plotted.", findings, metrics)


def _plot(spec, path, size=(640, 360)):
    img = Image.new("RGB", size, (255, 255, 255))
    draw = ImageDraw.Draw(img)
    pad = 34
    draw.line([(pad, size[1] - pad), (size[0] - 12, size[1] - pad)], fill=(200, 200, 206))
    draw.line([(pad, 12), (pad, size[1] - pad)], fill=(200, 200, 206))
    powers = np.array([p for _, p in spec], dtype=float)
    if powers.max() <= 0:
        img.save(path)
        return
    logs = np.log10(powers + 1e-12)
    lo, hi = logs.min(), logs.max()
    span = max(1e-9, hi - lo)
    pts = []
    for i, (freq, _p) in enumerate(spec):
        x = pad + (size[0] - pad - 12) * (freq / 0.5)
        y = size[1] - pad - (size[1] - pad - 12) * ((logs[i] - lo) / span)
        pts.append((x, y))
    draw.line(pts, fill=(31, 58, 95), width=2)
    draw.text((pad + 6, 16), "Radial power spectrum, log scale", fill=(60, 60, 66))
    draw.text((pad + 6, size[1] - pad + 8), "frequency (0 to 0.5)", fill=(120, 120, 128))
    img.save(path)


def ela_map(im, raw, path_info):
    """ELA plus a per-block noise-inconsistency map, saved as an image."""
    from .compression import ela
    ela_path = os.path.join(path_info["artifact_dir"], "%s-ela.png" % path_info["stem"])
    stats = ela(im, ela_path)
    arr = np.asarray(im.convert("RGB"), dtype=np.float32)
    lum = luma(arr)
    block = 32
    h, w = lum.shape
    rows, cols = h // block, w // block
    grid = np.zeros((max(1, rows), max(1, cols)), dtype=np.float32)
    res = lum - _box_blur(lum)
    for y in range(rows):
        for x in range(cols):
            grid[y, x] = float(res[y * block:(y + 1) * block, x * block:(x + 1) * block].std())
    mean = float(grid.mean()) or 1.0
    inconsistency = float(grid.std() / mean) if grid.size else 0.0

    heat_path = os.path.join(path_info["artifact_dir"], "%s-noise-map.png" % path_info["stem"])
    try:
        norm = np.clip(grid / (grid.max() or 1.0) * 255, 0, 255).astype(np.uint8)
        Image.fromarray(norm, "L").resize((max(64, cols * 12), max(64, rows * 12)),
                                          Image.NEAREST).save(heat_path)
        metrics_artifact = heat_path
    except Exception:
        metrics_artifact = None

    findings = [_finding(
        "Localised noise inconsistency",
        "Block-to-block noise varies with a coefficient of %.2f. Patches that were "
        "pasted, healed or generated separately usually sit outside the rest of the "
        "frame; the map next to the image shows where the noise changes."
        % inconsistency,
        "info", "neutral", 0, {"block_cv": r3(inconsistency)},
    )]
    return _layer("ela_map", "ELA and noise inconsistency", "informational",
                  "Error level analysis and a per-block noise map.",
                  findings, {"ela": stats, "block_cv": r3(inconsistency),
                             "artifact": metrics_artifact})


def prnu(im, raw, path_info):
    """Camera fingerprint correlation: needs a registered reference."""
    return _layer(
        "prnu", "PRNU (sensor fingerprint)", "needs_reference",
        "Needs a reference fingerprint from the user's own camera.",
        [_finding(
            "No reference fingerprint registered",
            "Matching a photo to a camera needs that camera's fingerprint: a set of "
            "the user's own photos from the same device. This build does not ship "
            "one and does not download one. Register a reference folder and the "
            "correlation (PCE) will be reported here; until then this layer says "
            "nothing about the image.",
            "info", "neutral", 0,
        )],
        {"reference": None, "method": "wavelet-denoised residual, PCE correlation"},
    )


def conformal(im, raw, path_info):
    """Calibrated verdicts: needs a calibration set."""
    return _layer(
        "conformal", "Conformal verdict", "needs_reference",
        "Needs a calibration set before it can state an error rate.",
        [_finding(
            "No calibration set available",
            "A conformal verdict is only honest with a calibration set of labelled "
            "images: it guarantees coverage against that set and nothing else. None "
            "is bundled and none is downloaded. Without one, this layer would be "
            "inventing a confidence level, so it reports nothing.",
            "info", "neutral", 0,
        )],
        {"calibration_set": None, "coverage": None},
    )


LAYERS = [cfa, jpeg_ghost, spectrum, ela_map, prnu, conformal]
