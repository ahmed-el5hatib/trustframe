"""Layer 4: learned detector.

Deliberately empty in v1. A detector model that cannot be bundled and used
legitimately is worse than no detector: it would put a confident number on
the screen with nothing behind it. The layer reports that plainly instead of
inventing a score.
"""
from __future__ import annotations


def analyze(im, raw, path_info):
    return {
        "id": "model",
        "name": "Learned detector",
        "status": "unavailable",
        "score": None,
        "findings": [{
            "title": "No detector model is bundled in this build",
            "detail": (
                "v1 ships the three measurable layers only. A learned detector is "
                "being evaluated separately: it needs a model that can be shipped "
                "inside the app under a licence that allows redistribution, and a "
                "measured error rate before it is allowed to print a number. "
                "Nothing here is a substitute for it, and nothing here is scored "
                "as if it were."
            ),
            "strength": "info",
            "direction": "neutral",
            "points": 0,
            "evidence": {},
        }],
        "metrics": {"bundled": False},
    }
