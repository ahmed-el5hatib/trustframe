"""Layer 2: compression and file forensics.

Everything here is measured from the bytes and the decoded pixels: quantisation
tables, block grid strength, recompression error, error level analysis and
resampling periodicity. It describes how the file was saved, and how many
times, not who made it.
"""
from __future__ import annotations

import os

import numpy as np
from PIL import Image

from .common import clamp, jpeg_quality_from_tables, luma, r3, table_distance

# Native output sizes of common diffusion models. A match is a hint, never a
# finding on its own: cameras produce round sizes too.
DIFFUSION_SIZES = {
    (512, 512), (768, 768), (1024, 1024), (1024, 1536), (1536, 1024),
    (1024, 1792), (1792, 1024), (832, 1216), (1216, 832), (896, 1152),
    (1152, 896), (1344, 768), (768, 1344), (640, 640), (2048, 2048),
    (1328, 1328), (1440, 1440), (1024, 768), (768, 1024), (960, 1280),
    (1280, 960), (1088, 1920), (1920, 1088), (1248, 832), (832, 1248),
}

PLATFORM_LONG_EDGE = (1080, 1280, 1600, 2048, 2048)


def _finding(title, detail, strength, direction, points, evidence=None):
    return {"title": title, "detail": detail, "strength": strength,
            "direction": direction, "points": points, "evidence": evidence or {}}


def parse_jpeg_header(raw):
    """SOF marker scan: chroma subsampling and progressive flag."""
    out = {"progressive": False, "subsampling": None, "sof_marker": None}
    i = 2
    n = len(raw)
    while i < n - 9:
        if raw[i] != 0xFF:
            i += 1
            continue
        marker = raw[i + 1]
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7 or marker == 0x01:
            i += 2
            continue
        if marker == 0xFF:
            i += 1
            continue
        length = int.from_bytes(raw[i + 2:i + 4], "big")
        if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7,
                      0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            out["sof_marker"] = "SOF%d" % (marker - 0xC0)
            out["progressive"] = marker in (0xC2, 0xC6, 0xCA, 0xCE)
            comps = raw[i + 9]
            if comps >= 3 and length >= 8 + 3 * comps:
                h1 = raw[i + 11] >> 4
                v1 = raw[i + 11] & 0x0F
                h2 = raw[i + 14] >> 4
                v2 = raw[i + 14] & 0x0F
                chroma = "4:4:4" if (h2, v2) == (h1, v1) else (
                    "4:2:2" if v2 == v1 else "4:2:0")
                out["subsampling"] = chroma
            return out
        if length < 2:
            return out
        i += 2 + length
    return out


def blockiness(lum):
    """Energy on the 8-pixel JPEG grid versus off it."""
    if lum.shape[1] < 32 or lum.shape[0] < 32:
        return None
    dx = np.abs(np.diff(lum, axis=1))
    dy = np.abs(np.diff(lum, axis=0))
    on_x = dx[:, 7::8].mean()
    off_x = np.delete(dx, np.s_[7::8], axis=1).mean()
    on_y = dy[7::8, :].mean()
    off_y = np.delete(dy, np.s_[7::8], axis=0).mean()
    on = float((on_x + on_y) / 2.0)
    off = float((off_x + off_y) / 2.0)
    if off <= 1e-6:
        return None
    return {"on_grid": r3(on), "off_grid": r3(off), "ratio": r3(on / off)}


def recompression_curve(im, qualities=range(50, 96, 5)):
    """Mean absolute error when the file is re-encoded at each quality.

    A second JPEG generation leaves a dip at the quality the file was saved
    with. A single generation gives a smooth curve with no dip.
    """
    work = im.convert("RGB")
    w, h = work.size
    if max(w, h) > 1024:
        scale = 1024.0 / max(w, h)
        work = work.resize((max(8, int(w * scale)), max(8, int(h * scale))), Image.LANCZOS)
    arr = np.asarray(work, dtype=np.float32)
    curve = {}
    for q in qualities:
        import io
        buf = io.BytesIO()
        work.save(buf, format="JPEG", quality=int(q), subsampling=2)
        buf.seek(0)
        rec = np.asarray(Image.open(buf).convert("RGB"), dtype=np.float32)
        curve[int(q)] = float(np.abs(arr - rec).mean())
    qs = sorted(curve)
    dips = []
    for idx in range(1, len(qs) - 1):
        prev_e, cur_e, next_e = curve[qs[idx - 1]], curve[qs[idx]], curve[qs[idx + 1]]
        if cur_e < prev_e and cur_e < next_e:
            span = max(1e-6, (prev_e + next_e) / 2.0)
            dips.append({"quality": qs[idx], "dip": float((span - cur_e) / span)})
    best = max(dips, key=lambda d: d["dip"]) if dips else None
    return {"curve": {str(k): r3(v) for k, v in curve.items()}, "best_dip": best}


def ela(im, path, quality=90, amplify=18):
    """Error level analysis map, saved as a PNG next to the report."""
    work = im.convert("RGB")
    import io
    buf = io.BytesIO()
    work.save(buf, format="JPEG", quality=quality)
    buf.seek(0)
    rec = Image.open(buf).convert("RGB")
    a = np.asarray(work, dtype=np.float32)
    b = np.asarray(rec, dtype=np.float32)
    diff = np.abs(a - b).max(axis=2)
    stats = {"mean": r3(diff.mean()), "p99": r3(np.percentile(diff, 99)),
             "max": r3(diff.max())}
    vis = np.clip(diff * amplify, 0, 255).astype(np.uint8)
    try:
        Image.fromarray(vis, "L").save(path)
        stats["artifact"] = path
    except Exception:
        stats["artifact"] = None
    return stats


def resampling_periodicity(lum):
    """Peaks in the spectrum of the second difference: a resampling trace."""
    if lum.shape[0] < 64 or lum.shape[1] < 64:
        return None
    crop = lum[: min(512, lum.shape[0]), : min(512, lum.shape[1])]
    d2 = np.diff(crop, n=2, axis=1)
    d2 = d2 - d2.mean()
    spec = np.abs(np.fft.rfft(d2, axis=1)).mean(axis=0)
    if spec.size < 16:
        return None
    spec = spec[1:]
    med = float(np.median(spec))
    if med <= 1e-9:
        return None
    peaks = []
    for i in range(1, spec.size - 1):
        if spec[i] > spec[i - 1] and spec[i] > spec[i + 1]:
            peaks.append((float(spec[i] / med), i / float(spec.size)))
    peaks.sort(reverse=True)
    top = peaks[0] if peaks else (0.0, 0.0)
    return {"peak_prominence": r3(top[0]), "peak_frequency": r3(top[1])}


def analyze(im, raw, path_info):
    findings = []
    metrics = {}
    fmt = (im.format or "").upper()
    metrics["format"] = fmt
    metrics["size"] = [im.size[0], im.size[1]]

    is_jpeg = fmt in ("JPEG", "MPO", "JPG")
    quality = None
    table_dist = None
    if is_jpeg:
        qtables = getattr(im, "quantization", None)
        quality, table_dist = table_distance(qtables) if qtables else (None, None)
        header = parse_jpeg_header(raw)
        metrics["jpeg"] = {
            "quality_estimate": quality,
            "table_distance": r3(table_dist),
            "chroma_subsampling": header.get("subsampling"),
            "progressive": header.get("progressive"),
            "quant_tables": len(qtables or {}),
        }
        if table_dist is not None and table_dist > 0.25:
            findings.append(_finding(
                "Non-standard quantisation tables",
                "The JPEG tables differ from the IJG tables by %.0f%% at the implied "
                "quality. Camera and phone encoders use the standard tables; a custom "
                "encoder was involved." % (table_dist * 100),
                "info", "neutral", 0,
                {"table_distance": r3(table_dist)},
            ))
        if header.get("subsampling") == "4:4:4":
            findings.append(_finding(
                "Full colour resolution (4:4:4)",
                "No chroma subsampling. Phones and social platforms almost always "
                "subsample to 4:2:0, but cameras and desktop editors write 4:4:4 as well, "
                "so this is recorded and not counted as an indicator.",
                "info", "neutral", 0,
            ))

    lum = luma(np.asarray(im.convert("RGB"), dtype=np.float32))
    block = blockiness(lum)
    metrics["blockiness"] = block
    if block and is_jpeg:
        if block["ratio"] > 1.25:
            findings.append(_finding(
                "Strong 8-pixel block grid",
                "Edge energy on the JPEG grid is %.2fx the energy off it: heavy "
                "compression, likely a second save." % block["ratio"],
                "weak", "neutral", 0,
                {"ratio": block["ratio"]},
            ))

    rc = recompression_curve(im)
    metrics["recompression"] = rc
    if is_jpeg and rc["best_dip"] and rc["best_dip"]["dip"] > 0.03:
        findings.append(_finding(
            "Recompression dip at quality %d" % rc["best_dip"]["quality"],
            "Re-encoding error drops %.1f%% at quality %d, which is what an earlier "
            "JPEG save at that quality leaves behind. One save, then this one."
            % (rc["best_dip"]["dip"] * 100, rc["best_dip"]["quality"]),
            "weak", "neutral", 0,
            {"dip": r3(rc["best_dip"]["dip"]), "quality": rc["best_dip"]["quality"]},
        ))

    ela_path = os.path.join(path_info["artifact_dir"], "%s-ela.png" % path_info["stem"])
    metrics["ela"] = ela(im, ela_path)
    if metrics["ela"].get("artifact"):
        metrics["ela"]["label"] = "Error level analysis"

    period = resampling_periodicity(lum)
    metrics["resampling"] = period
    if period and period["peak_prominence"] > 3.0:
        findings.append(_finding(
            "Periodic resampling trace",
            "The second-difference spectrum peaks at %.1f x the median at "
            "normalised frequency %.2f: the image was resized with an "
            "interpolator after it was produced." % (period["peak_prominence"],
                                                     period["peak_frequency"]),
            "weak", "neutral", 0,
            {"prominence": period["peak_prominence"]},
        ))

    w, h = im.size
    if (w, h) in DIFFUSION_SIZES:
        findings.append(_finding(
            "Exact native size of a diffusion model",
            "%dx%d is a standard output size for image models. Phones and cameras "
            "produce different, less round sizes, so this is a hint, not a finding."
            % (w, h),
            "weak", "generated", 12,
            {"size": [w, h]},
        ))

    # Platform recompression: what WhatsApp and Instagram do to a file.
    long_edge = max(w, h)
    jp = metrics.get("jpeg") or {}
    platform = {
        "long_edge": long_edge,
        "quality_estimate": quality,
        "subsampling": jp.get("chroma_subsampling"),
        "likely": bool(
            is_jpeg and long_edge <= 1600 and quality is not None and 60 <= quality <= 88
            and jp.get("chroma_subsampling") in ("4:2:0", None)
        ),
    }
    metrics["platform_recompression"] = platform

    score = None
    points = sum(f["points"] for f in findings)
    if points:
        score = max(0, min(100, 50 + points))
    return {"id": "compression", "name": "Compression and file forensics",
            "score": score, "findings": findings, "metrics": metrics}
