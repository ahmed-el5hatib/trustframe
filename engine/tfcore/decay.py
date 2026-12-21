"""Evidence decay: how much of the evidence this file could have carried is gone.

The headline percentage answers "does this look generated". This answers the
question underneath it: "is there anything left to judge". A file that went
through a messaging app has lost most of its evidence, and saying that plainly
is more useful than a confident number.

The weights are a stated judgement, not a measurement: provenance is the only
conclusive evidence, so it carries the most.
"""
from __future__ import annotations

WEIGHTS = {
    "provenance": 40,
    "first_generation": 20,
    "original_resolution": 15,
    "pixel_structure": 25,
}


def _layer(report, layer_id):
    return next((l for l in report.get("layers", []) if l["id"] == layer_id), {})


def assess(report):
    prov = _layer(report, "provenance")
    comp = _layer(report, "compression")
    ghost = _layer(report, "jpeg_ghost")
    signals = _layer(report, "signals")
    context = report.get("context", {}) or {}
    platform = context.get("platform_recompression") or {}

    present = []
    lost = []
    total = 0

    # 1. provenance
    total += WEIGHTS["provenance"]
    prov_metrics = prov.get("metrics") or {}
    prov_points = [f for f in prov.get("findings", [])
                   if f.get("points") and f.get("direction") in ("generated", "authentic")]
    has_provenance = bool(
        prov_points
        or (prov_metrics.get("c2pa") or {}).get("manifest_present")
        or prov_metrics.get("generator_hits")
        or prov_metrics.get("exif_present")
    )
    if has_provenance:
        present.append({"kind": "Provenance data", "weight": WEIGHTS["provenance"],
                        "detail": "The file still carries metadata that says something "
                                  "about where it came from."})
    else:
        lost.append({"cause": "Metadata removed or never written",
                     "weight": WEIGHTS["provenance"],
                     "detail": "EXIF, XMP and C2PA are all absent. A platform upload "
                               "strips them; so does a generator that writes none."})

    # 2. first generation
    total += WEIGHTS["first_generation"]
    dip = ((ghost.get("metrics") or {}).get("recompression") or {}).get("best_dip")
    if dip and dip.get("dip", 0) > 0.03:
        lost.append({"cause": "Recompressed after it was made",
                     "weight": WEIGHTS["first_generation"],
                     "detail": "A second JPEG generation at quality %d was detected, so "
                               "the file you have is not the file that was produced."
                               % dip.get("quality", 0)})
    else:
        present.append({"kind": "First-generation save", "weight": WEIGHTS["first_generation"],
                        "detail": "No second block grid was found."})

    # 3. original resolution
    total += WEIGHTS["original_resolution"]
    resampled = (comp.get("metrics") or {}).get("resampling") or {}
    if platform.get("likely") or (resampled.get("peak_prominence") or 0) > 3.0:
        lost.append({"cause": "Resized after it was made",
                     "weight": WEIGHTS["original_resolution"],
                     "detail": "A resampling trace or a platform-typical size and quality: "
                               "the image was scaled after it was produced."})
    else:
        present.append({"kind": "Original resolution", "weight": WEIGHTS["original_resolution"],
                        "detail": "No resampling trace detected."})

    # 4. pixel structure
    total += WEIGHTS["pixel_structure"]
    outside = (signals.get("metrics") or {}).get("outside_reference") or []
    if len(outside) >= 2:
        lost.append({"cause": "Pixel structure altered",
                     "weight": WEIGHTS["pixel_structure"],
                     "detail": "%d signal measurements sit outside the photographic "
                               "reference range; recompression and resizing both move them."
                               % len(outside)})
    else:
        present.append({"kind": "Intact pixel structure", "weight": WEIGHTS["pixel_structure"],
                        "detail": "The signal measurements sit inside the photographic range."})

    lost_weight = sum(item["weight"] for item in lost)
    remaining = max(0, total - lost_weight)
    remaining_pct = int(round(100.0 * remaining / total)) if total else 0

    if remaining_pct >= 75:
        sentence = ("Most of the evidence this file could carry is still here "
                    "(%d%%)." % remaining_pct)
    elif remaining_pct >= 40:
        sentence = ("About %d%% of the evidence is still here: %s."
                    % (remaining_pct, "; ".join(i["cause"].lower() for i in lost)))
    elif remaining_pct > 0:
        sentence = ("Only %d%% of the evidence is still here: %s. A confident verdict "
                    "is not possible from this file."
                    % (remaining_pct, "; ".join(i["cause"].lower() for i in lost)))
    else:
        sentence = ("None of the evidence this file could carry survived: %s. Any "
                    "verdict would be a guess."
                    % "; ".join(i["cause"].lower() for i in lost))

    return {
        "remaining_pct": remaining_pct,
        "lost_pct": 100 - remaining_pct,
        "sentence": sentence,
        "causes": lost,
        "present": present,
        "weights": WEIGHTS,
        "note": ("The weights are a stated judgement, not a measurement: provenance "
                 "counts most because it is the only conclusive evidence."),
    }
