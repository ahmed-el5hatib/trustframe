"""Export the engine's rules as JSON for the browser's light path.

The light path must not drift from the engine, so it does not keep its own copy of
any threshold, weight or pattern: this script reads them out of tfcore and the Pages
build writes the result next to the site.
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "engine"))

from tfcore import ENGINE_VERSION                      # noqa: E402
from tfcore import compression, decay, provenance, verdict  # noqa: E402

rules = {
    "engine_version": ENGINE_VERSION,
    "generator_signatures": provenance.GENERATOR_SIGNATURES,
    "parameter_keys": provenance.PARAMETER_KEYS,
    "c2pa_markers": [m.decode() for m in provenance.C2PA_MARKERS],
    "c2pa_source_types": [[m.decode(), label, points]
                          for m, label, points in provenance.C2PA_SOURCE_TYPES],
    "text_tags": provenance.TEXT_TAGS,
    "diffusion_sizes": sorted([list(s) for s in compression.DIFFUSION_SIZES]),
    "layer_weights": verdict.LAYER_WEIGHTS,
    "strength_confidence": verdict.STRENGTH_CONFIDENCE,
    "verdict_labels": verdict.VERDICT_LABELS,
    "decay_weights": decay.WEIGHTS,
}

out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "web", "light-rules.json")
with open(out, "w", encoding="utf-8") as fh:
    json.dump(rules, fh, indent=1, sort_keys=True)
print("wrote", out, os.path.getsize(out), "bytes, engine", ENGINE_VERSION)
