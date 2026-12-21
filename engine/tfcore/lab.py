"""Detector Lab: apply a transform to an image and measure what it did to the
evidence, before and after.

This is a measurement tool. It reports the change in the scored evidence, and it
says plainly when there was nothing measurable to change. It never searches for
the transform that best evades detection, and the report never claims that a
lower score means the image is original.
"""
from __future__ import annotations

import os

import numpy as np

from PIL import Image, ImageEnhance, ImageFilter

from .analyze import analyze_file
from .common import luma, open_image, psnr, r3, ssim


def _out(out_dir, stem, suffix, ext):
    os.makedirs(out_dir, exist_ok=True)
    return os.path.join(out_dir, "%s-%s.%s" % (stem, suffix, ext))


def _jpeg(quality):
    def run(im, out_dir, stem):
        path = _out(out_dir, stem, "jpeg-q%d" % quality, "jpg")
        im.convert("RGB").save(path, "JPEG", quality=quality, subsampling=2)
        return path
    return run


def _resize(im, out_dir, stem):
    path = _out(out_dir, stem, "resize-50", "png")
    w, h = im.size
    im.convert("RGB").resize((max(8, w // 2), max(8, h // 2)), Image.LANCZOS).save(path, "PNG")
    return path


def _blur(im, out_dir, stem):
    path = _out(out_dir, stem, "blur", "png")
    im.convert("RGB").filter(ImageFilter.GaussianBlur(radius=1.0)).save(path, "PNG")
    return path


def _crop(im, out_dir, stem):
    path = _out(out_dir, stem, "crop-90", "png")
    w, h = im.size
    dx, dy = int(w * 0.05), int(h * 0.05)
    im.convert("RGB").crop((dx, dy, w - dx, h - dy)).save(path, "PNG")
    return path


def _tone(im, out_dir, stem):
    path = _out(out_dir, stem, "tone", "png")
    work = ImageEnhance.Brightness(im.convert("RGB")).enhance(1.08)
    work = ImageEnhance.Color(work).enhance(1.2)
    work.save(path, "PNG")
    return path


def _roundtrip_resize(im, out_dir, stem):
    """Downscale to 50% and back up with Lanczos.

    The high-frequency detail the fingerprint lives in is lost on the way down;
    the way back restores the appearance, not the data.
    """
    path = _out(out_dir, stem, "roundtrip-resize", "png")
    work = im.convert("RGB")
    w, h = work.size
    small = work.resize((max(8, w // 2), max(8, h // 2)), Image.LANCZOS)
    back = small.resize((w, h), Image.LANCZOS)
    back.save(path, "PNG")
    return path


def _roundtrip_jpeg(im, out_dir, stem):
    """Encode to JPEG at quality 75 and decode straight back."""
    path = _out(out_dir, stem, "roundtrip-jpeg", "png")
    import io
    buf = io.BytesIO()
    im.convert("RGB").save(buf, "JPEG", quality=75, subsampling=2)
    buf.seek(0)
    Image.open(buf).convert("RGB").save(path, "PNG")
    return path


def _png_reencode(im, out_dir, stem):
    path = _out(out_dir, stem, "reencode", "png")
    im.convert("RGB").save(path, "PNG")
    return path


TRANSFORMS = [
    {"id": "roundtrip_resize", "label": "Round trip: downscale to 50% and back",
     "detail": "Lanczos down, Lanczos up. The image keeps its size and look; the fine detail does not survive.",
     "run": _roundtrip_resize},
    {"id": "roundtrip_jpeg", "label": "Round trip: JPEG encode and decode",
     "detail": "One JPEG generation at quality 75, decoded back to an image.",
     "run": _roundtrip_jpeg},
    {"id": "jpeg_q90", "label": "JPEG re-encode, quality 90",
     "detail": "The save a chat app or a screenshot tool makes at high quality.",
     "run": _jpeg(90)},
    {"id": "jpeg_q75", "label": "JPEG re-encode, quality 75",
     "detail": "Roughly what WhatsApp does to a photo before it sends it.",
     "run": _jpeg(75)},
    {"id": "jpeg_q50", "label": "JPEG re-encode, quality 50",
     "detail": "Heavy compression; visible artefacts.",
     "run": _jpeg(50)},
    {"id": "resize_50", "label": "Resize to 50%",
     "detail": "Halves both dimensions with Lanczos resampling.",
     "run": _resize},
    {"id": "blur", "label": "Light blur",
     "detail": "Gaussian blur, radius 1.0: removes fine grain.",
     "run": _blur},
    {"id": "crop_90", "label": "Centre crop to 90%",
     "detail": "Drops the outer 5% on each side.",
     "run": _crop},
    {"id": "tone", "label": "Brightness and saturation shift",
     "detail": "Brightness +8%, saturation +20%.",
     "run": _tone},
    {"id": "reencode", "label": "Full re-encode to PNG",
     "detail": "Decode and re-encode losslessly: metadata does not survive.",
     "run": _png_reencode},
]


def _summary(report):
    head = report.get("headline") or {}
    return {
        "generated_pct": head.get("generated_pct", 50),
        "basis_layers": head.get("basis_layers", 0),
        "verdict": (report.get("verdict") or {}).get("label"),
        "verdict_code": (report.get("verdict") or {}).get("code"),
    }


def _visual_cost(source_im, out_path):
    """SSIM and PSNR of the output against the source, at the output's size."""
    out = open_image(out_path).convert("RGB")
    ref = source_im.convert("RGB")
    compared = "same size"
    if out.size != ref.size:
        return {"ssim": None, "psnr": None,
                "compared": "the output is a different size (%dx%d vs %dx%d), so a "
                            "direct comparison would measure the resize, not the transform"
                            % (out.size[0], out.size[1], ref.size[0], ref.size[1]),
                "width": out.size[0], "height": out.size[1]}
    a = luma(np.asarray(ref, dtype=np.float32))
    b = luma(np.asarray(out, dtype=np.float32))
    return {"ssim": r3(ssim(a, b)), "psnr": r3(psnr(a, b)), "compared": compared,
            "width": out.size[0], "height": out.size[1]}


def _lost_findings(before, after):
    after_titles = {f["title"] for layer in after.get("layers", []) for f in layer.get("findings", [])}
    lost = []
    for layer in before.get("layers", []):
        for finding in layer.get("findings", []):
            if finding.get("points") and finding["title"] not in after_titles:
                lost.append({"layer": layer["name"], "title": finding["title"],
                             "points": finding["points"]})
    return lost


def _note(before, after, lost):
    b, a = _summary(before), _summary(after)
    if b["basis_layers"] == 0 and a["basis_layers"] == 0:
        return ("Nothing measurable before or after. This file carried no scored "
                "evidence, so there was no score to move.")
    if a["generated_pct"] == b["generated_pct"] and not lost:
        return "No measurable change: the scored evidence survived the transform."
    parts = []
    if a["generated_pct"] != b["generated_pct"]:
        direction = "fell" if a["generated_pct"] < b["generated_pct"] else "rose"
        parts.append("The score %s from %d%% to %d%%." % (direction, b["generated_pct"],
                                                          a["generated_pct"]))
    if lost:
        parts.append("Evidence removed: %s." % "; ".join(
            "%s (%s)" % (item["title"], item["layer"]) for item in lost))
    parts.append("A lower score here means the evidence was destroyed, not that the "
                 "image is original.")
    return " ".join(parts)


def run_lab(path, out_dir, progress=None):
    stem = os.path.splitext(os.path.basename(path))[0][:50] or "image"
    base = analyze_file(path, artifact_dir=out_dir)
    results = []
    total = len(TRANSFORMS)
    for index, transform in enumerate(TRANSFORMS):
        if progress:
            progress(index, total, transform["label"])
        entry = {"id": transform["id"], "label": transform["label"],
                 "detail": transform["detail"]}
        try:
            source_im = open_image(path)
            out_path = transform["run"](source_im, out_dir, stem)
            report = analyze_file(out_path, artifact_dir=out_dir)
            lost = _lost_findings(base, report)
            entry.update({
                "output": {"path": out_path,
                           "bytes": os.path.getsize(out_path),
                           "width": report["file"]["width"],
                           "height": report["file"]["height"]},
                "before": _summary(base),
                "after": _summary(report),
                "lost_findings": lost,
                "visual": _visual_cost(source_im, out_path),
                "note": _note(base, report, lost),
                "report": report,
            })
        except Exception as exc:
            entry["error"] = "%s: %s" % (type(exc).__name__, exc)
        results.append(entry)
    return {
        "schema": "trustframe.lab/1",
        "source": {"path": os.path.abspath(path), "name": os.path.basename(path),
                   "report": base, "summary": _summary(base)},
        "transforms": results,
    }


def sanitize(path, out_dir):
    """Strip metadata and re-encode. Records what was removed."""
    stem = os.path.splitext(os.path.basename(path))[0][:50] or "image"
    im = open_image(path)
    before = analyze_file(path, artifact_dir=out_dir)

    removed = []
    prov = next((l for l in before["layers"] if l["id"] == "provenance"), {})
    metrics = prov.get("metrics") or {}
    if (metrics.get("c2pa") or {}).get("manifest_present"):
        removed.append("C2PA / Content Credentials manifest")
    if metrics.get("exif_present"):
        removed.append("EXIF (including camera and GPS fields)")
    for field in metrics.get("metadata_fields", []):
        name = field.get("field", "")
        if name.startswith("XMP") and "XMP" not in " ".join(removed):
            removed.append("XMP packet")
        elif name in ("parameters", "workflow", "prompt", "Comment", "Software") and \
                "text chunks" not in " ".join(removed):
            removed.append("PNG text chunks")
    if not removed:
        removed.append("No metadata was present to remove; the file was re-encoded only.")

    out_path = _out(out_dir, stem, "sanitized", "png")
    im.convert("RGB").save(out_path, "PNG")
    after = analyze_file(out_path, artifact_dir=out_dir)

    report = dict(after)
    report["sanitize"] = {
        "applied": True,
        "source": os.path.abspath(path),
        "output": out_path,
        "removed": removed,
        "before": _summary(before),
        "after": _summary(after),
        "note": ("Metadata was removed and the image was re-encoded. This changes what "
                 "the file declares about itself; it does not make the image original, "
                 "and it does not remove a watermark embedded in the pixels."),
    }
    return {"schema": "trustframe.sanitize/1", "removed": removed,
            "output": out_path, "before": _summary(before), "after": _summary(after),
            "note": report["sanitize"]["note"], "report": report}
