"""Rebuild: strip metadata, run one round-trip transform, re-encode.

Every step is recorded with its parameters and a UTC timestamp so the chain can
be read, audited and repeated. The inverse of a transform restores the
appearance, not the data: the detail the fingerprint lives in is gone and does
not come back.
"""
from __future__ import annotations

import datetime
import os

from PIL import Image

from . import ENGINE_VERSION
from .analyze import analyze_file
from .common import luma, open_image, psnr, r3, ssim

TRANSFORMS = {
    "roundtrip_resize": {
        "label": "Downscale to 50% and back (Lanczos)",
        "params": {"scale": 0.5, "down_filter": "LANCZOS", "up_filter": "LANCZOS"},
    },
    "roundtrip_jpeg": {
        "label": "JPEG encode and decode",
        "params": {"quality": 75, "subsampling": "4:2:0"},
    },
}


def _now():
    return datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0) \
        .isoformat().replace("+00:00", "Z")


def _summary(report):
    head = report.get("headline") or {}
    return {"generated_pct": head.get("generated_pct", 50),
            "basis_layers": head.get("basis_layers", 0),
            "verdict": (report.get("verdict") or {}).get("label")}


def _removed_metadata(report):
    prov = next((l for l in report["layers"] if l["id"] == "provenance"), {})
    metrics = prov.get("metrics") or {}
    removed = []
    if (metrics.get("c2pa") or {}).get("manifest_present"):
        removed.append("C2PA / Content Credentials manifest")
    if metrics.get("exif_present"):
        removed.append("EXIF (camera and GPS fields)")
    names = {f.get("field", "") for f in metrics.get("metadata_fields", [])}
    if any(n.startswith("XMP") for n in names):
        removed.append("XMP packet")
    if names & {"parameters", "workflow", "prompt", "Comment", "Software"}:
        removed.append("PNG text chunks")
    return removed


def rebuild(path, out_dir, transform="roundtrip_resize"):
    if transform not in TRANSFORMS:
        raise ValueError("unknown transform: %s" % transform)
    spec = TRANSFORMS[transform]
    stem = os.path.splitext(os.path.basename(path))[0][:50] or "image"
    os.makedirs(out_dir, exist_ok=True)

    source = open_image(path)
    before_report = analyze_file(path, artifact_dir=out_dir)
    removed = _removed_metadata(before_report)

    chain = []

    def step(action, params, detail):
        chain.append({"index": len(chain) + 1, "action": action, "params": params,
                      "detail": detail, "at": _now(), "engine": ENGINE_VERSION})

    # 1. strip metadata
    stripped = source.convert("RGB")
    step("strip_metadata", {"fields_removed": removed},
         "Decoded the pixels and dropped every metadata field.")

    # 2. round trip
    work = stripped
    if transform == "roundtrip_resize":
        w, h = work.size
        small = work.resize((max(8, int(round(w * 0.5))), max(8, int(round(h * 0.5)))),
                            Image.LANCZOS)
        work = small.resize((w, h), Image.LANCZOS)
        step("downscale", {"factor": 0.5, "filter": "LANCZOS",
                           "to": [small.size[0], small.size[1]]},
             "Halved both dimensions; the fine detail is lost here.")
        step("upscale", {"to": [w, h], "filter": "LANCZOS"},
             "Scaled back to the original size. This restores the appearance, not the data.")
    else:
        import io
        buf = io.BytesIO()
        work.save(buf, "JPEG", quality=75, subsampling=2)
        buf.seek(0)
        work = Image.open(buf).convert("RGB")
        step("jpeg_encode", {"quality": 75, "subsampling": "4:2:0"},
             "One JPEG generation; the quantiser discards the high-frequency detail.")
        step("jpeg_decode", {}, "Decoded the JPEG back to pixels.")

    # 3. re-encode
    out_path = os.path.join(out_dir, "%s-rebuilt.png" % stem)
    work.save(out_path, "PNG")
    step("re_encode", {"format": "PNG", "lossless": True},
         "Wrote the result losslessly so the final save adds nothing.")

    after_report = analyze_file(out_path, artifact_dir=out_dir)

    ref = luma(__import__("numpy").asarray(source.convert("RGB"), dtype="float32"))
    got = luma(__import__("numpy").asarray(work, dtype="float32"))
    visual = {"ssim": r3(ssim(ref, got)), "psnr": r3(psnr(ref, got)),
              "width": work.size[0], "height": work.size[1]}

    note = ("The chain removed the metadata and destroyed the high-frequency detail "
            "the fingerprint lives in. The inverse restores the appearance, not the "
            "data: the original fingerprint does not come back, and this is not a "
            "claim that the image is undetectable.")
    if visual["ssim"] is not None and visual["ssim"] < 0.95:
        note += (" The visual cost is real: SSIM %s against the original, so the "
                 "softening is visible at full size." % visual["ssim"])

    report = dict(after_report)
    report["rebuild"] = {
        "applied": True,
        "source": os.path.abspath(path),
        "output": out_path,
        "transform": transform,
        "transform_label": spec["label"],
        "chain": chain,
        "before": _summary(before_report),
        "after": _summary(after_report),
        "visual": visual,
        "removed_metadata": removed,
        "note": note,
        "reproduce": ("tf-core --rebuild <source> --rebuild-transform %s" % transform),
    }
    return {"schema": "trustframe.rebuild/1", "transform": transform,
            "transform_label": spec["label"], "chain": chain, "output": out_path,
            "before": _summary(before_report), "after": _summary(after_report),
            "visual": visual, "removed_metadata": removed, "note": note,
            "report": report}
