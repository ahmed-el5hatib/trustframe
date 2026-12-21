"""Runs the four layers over one file and assembles the report."""
from __future__ import annotations

import datetime
import os

import numpy as np
from PIL import Image

from . import ENGINE_VERSION
from . import compression, decay, forensics, model_layer, provenance, signals, verdict
from .common import open_image, r3, sha256_file

MIME = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp",
        "GIF": "image/gif", "BMP": "image/bmp", "TIFF": "image/tiff",
        "MPO": "image/jpeg", "AVIF": "image/avif", "HEIF": "image/heic"}

STATIC_LIMITATIONS = [
    "No layer can prove an image is authentic. A clean report means no evidence "
    "was found, not that none exists.",
    "Metadata can be edited or stripped by anyone, and a C2PA manifest can be "
    "removed by re-saving the file.",
    "Social platforms recompress and resize uploads, which destroys most "
    "pixel-level evidence. The confidence line says when that applies.",
    "Thresholds in the signal layer were set on a small measured sample of real "
    "and generated images, documented in docs/calibration.md. They are "
    "indicators, not probabilities.",
    "No detector model is bundled in this build, so nothing here is a learned "
    "classifier's opinion.",
]


def _file_info(im, path):
    info = {
        "path": os.path.abspath(path),
        "name": os.path.basename(path),
        "bytes": os.path.getsize(path),
        "sha256": sha256_file(path),
        "format": (im.format or "").upper(),
        "mime": MIME.get((im.format or "").upper(), "application/octet-stream"),
        "width": im.size[0],
        "height": im.size[1],
        "mode": im.mode,
        "has_alpha": im.mode in ("RGBA", "LA", "PA") or "transparency" in (im.info or {}),
        "frames": getattr(im, "n_frames", 1),
        "icc_profile": bool((im.info or {}).get("icc_profile")),
    }
    dpi = (im.info or {}).get("dpi")
    if isinstance(dpi, tuple) and len(dpi) == 2:
        info["dpi"] = [int(round(dpi[0])), int(round(dpi[1]))]
    return info


def _layer_status(layer):
    if layer.get("score") is None:
        return layer.get("status") or "inconclusive"
    if layer["score"] >= 65:
        return "generated"
    if layer["score"] <= 35:
        return "authentic"
    return "inconclusive"


def _layer_summary(layer):
    scored = [f for f in layer.get("findings", []) if f["points"]]
    if not scored:
        if layer["id"] == "model":
            return "Not available in this build."
        if layer["id"] == "provenance":
            return "Nothing readable about where the file came from."
        return "No indicators either way."
    top = max(scored, key=lambda f: abs(f["points"]))
    return top["title"] + "."


STEP_LABELS = ["provenance", "compression", "signals", "cfa", "jpeg_ghost",
               "spectrum", "ela_map", "prnu", "conformal", "model"]

STEP_TITLES = ["Provenance and metadata", "Compression and file forensics",
               "Signal inspection", "CFA and demosaicing", "JPEG ghost (double compression)",
               "Frequency spectrum (FFT)", "ELA and noise inconsistency",
               "PRNU (sensor fingerprint)", "Conformal verdict", "Learned detector"]


def analyze_file(path, artifact_dir=None, want_artifacts=True, progress=None):
    """Analyse one file.

    `progress(i, total, label)` is called before each layer runs. The desktop app
    leaves it out; the browser edition uses it to show which layer is running.
    """
    im = open_image(path)
    with open(path, "rb") as fh:
        raw = fh.read()

    stem = os.path.splitext(os.path.basename(path))[0][:60] or "image"
    if artifact_dir:
        os.makedirs(artifact_dir, exist_ok=True)
    path_info = {
        "artifact_dir": artifact_dir or os.path.dirname(os.path.abspath(path)),
        "stem": stem,
        "want_artifacts": want_artifacts,
    }

    runners = [
        lambda: provenance.analyze(im, raw, path_info),
        lambda: compression.analyze(im, raw, path_info),
        lambda: signals.analyze(im, raw, path_info),
    ]
    runners += [(lambda fn=fn: fn(im, raw, path_info)) for fn in forensics.LAYERS]
    runners.append(lambda: model_layer.analyze(im, raw, path_info))

    layers = []
    for i, run in enumerate(runners):
        label = STEP_LABELS[i] if i < len(STEP_LABELS) else "layer"
        if progress:
            progress(i, len(runners), label)
        try:
            layers.append(run())
        except Exception as exc:
            # One layer that cannot read this file must not take the report down with it.
            # The layer says what happened and is left unscored.
            title = STEP_TITLES[i] if i < len(STEP_TITLES) else label
            layers.append({
                "id": label,
                "name": title,
                "score": None,
                "status": "failed",
                "summary": "This layer could not run on this file: %s" % (str(exc)[:220],),
                "findings": [{
                    "title": "Layer failed",
                    "detail": "The measurement raised %s. The rest of the report is unaffected; "
                              "this layer is left unscored rather than guessed."
                              % type(exc).__name__,
                    "strength": "info", "direction": "neutral", "points": 0,
                    "evidence": {"error": "%s: %s" % (type(exc).__name__, str(exc)[:300])},
                }],
                "metrics": {"error": "%s: %s" % (type(exc).__name__, str(exc)[:300])},
            })

    for layer in layers:
        layer["status"] = _layer_status(layer)
        if not layer.get("summary"):
            layer["summary"] = _layer_summary(layer)
        layer["score_kind"] = "indicator strength, not a probability"

    platform = ((layers[1].get("metrics") or {}).get("platform_recompression") or {})
    platform_flag = bool(platform.get("likely"))

    head = verdict.headline(layers, platform_flag)
    final = verdict.verdict(layers, head, platform_flag)

    limitations = list(STATIC_LIMITATIONS)
    if platform_flag:
        limitations.insert(0, (
            "This file looks recompressed and resized by a platform (long edge %d px, "
            "JPEG quality near %s). Provenance data is usually stripped in that step."
            % (platform.get("long_edge"), platform.get("quality_estimate"))))
    if (im.format or "").upper() not in ("JPEG", "MPO"):
        limitations.insert(0, "The file is not JPEG, so the quantisation and "
                              "recompression measurements do not apply.")

    report = {
        "schema": "trustframe.report/1",
        "engine_version": ENGINE_VERSION,
        "generated_at": datetime.datetime.now(datetime.timezone.utc)
                                .replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "file": _file_info(im, path),
        "headline": head,
        "verdict": final,
        "layers": layers,
        "context": {"platform_recompression": platform},
        "limitations": limitations,
    }

    report["decay"] = decay.assess(report)

    artifacts = []
    for layer in layers:
        m = layer.get("metrics") or {}
        ela_metric = m.get("ela") or {}
        if ela_metric.get("artifact"):
            artifacts.append({"id": "ela", "label": "Error level analysis",
                              "path": ela_metric["artifact"]})
    report["artifacts"] = artifacts
    return report


def analyze_paths(paths, artifact_dir=None, progress=None):
    out = []
    total = len(paths)
    for i, p in enumerate(paths):
        if progress:
            progress(i, total, p)
        try:
            out.append(analyze_file(p, artifact_dir=artifact_dir))
        except Exception as exc:  # keep the batch alive
            out.append({
                "schema": "trustframe.report/1",
                "engine_version": ENGINE_VERSION,
                "file": {"path": os.path.abspath(p), "name": os.path.basename(p)},
                "error": "%s: %s" % (type(exc).__name__, exc),
            })
    return out
