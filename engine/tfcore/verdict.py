"""Headline number, three-state verdict, and the sentence that explains both."""
from __future__ import annotations

LAYER_WEIGHTS = {
    "provenance": 1.0,
    "signals": 0.0,
    "compression": 0.55,
    "model": 1.0,
}

STRENGTH_CONFIDENCE = {"strong": 1.0, "moderate": 0.7, "weak": 0.45, "info": 0.2}

VERDICT_LABELS = {
    "strong_generation_evidence": "Strong evidence of generation",
    "no_evidence_found": "No evidence of generation found",
    "conflicting_evidence": "Conflicting evidence",
}


def _layer_confidence(layer):
    strengths = [f["strength"] for f in layer.get("findings", []) if f["points"]]
    if not strengths:
        return 0.0
    return max(STRENGTH_CONFIDENCE.get(s, 0.3) for s in strengths)


def _scored(layers):
    out = []
    for layer in layers:
        if layer.get("score") is None:
            continue
        conf = _layer_confidence(layer)
        if conf <= 0:
            continue
        weight = LAYER_WEIGHTS.get(layer["id"], 0.5) * conf
        out.append((layer, layer["score"], weight))
    return out


def headline(layers, platform_recompressed):
    scored = _scored(layers)
    total_weight = sum(w for _, _, w in scored)
    if total_weight <= 0:
        generated = 50
        basis = 0
    else:
        generated = sum(s * w for _, s, w in scored) / total_weight
        basis = len(scored)
    generated = int(round(max(0.0, min(100.0, generated))))
    authentic = 100 - generated

    scoreable = [l for l in layers
                  if l.get("status") not in ("informational", "needs_reference", "unavailable", "failed")
                  and l.get("id") != "model"]
    total_layers = max(1, len(scoreable))
    if basis >= total_layers and total_layers >= 3:
        strength_word = "High confidence"
    elif basis >= 2:
        strength_word = "Moderate confidence"
    elif basis == 1:
        strength_word = "Low confidence"
    else:
        strength_word = "No confidence"

    if basis == 0:
        sentence = ("No strong evidence in either direction: none of the layers could "
                    "read anything decisive from this file. The 50/50 split is the "
                    "absence of a finding, not a result.")
    else:
        sentence = "%s, based on %d of %d layers." % (strength_word, basis, total_layers)
        if platform_recompressed:
            sentence += (" The file was recompressed and resized, most likely by a "
                         "messaging or social platform, which removes provenance data "
                         "and weakens the pixel-level layers.")
        elif basis < total_layers:
            sentence += (" The remaining layers found nothing either way.")

    return {
        "generated_pct": generated,
        "authentic_pct": authentic,
        "basis_layers": basis,
        "total_layers": total_layers,
        "sentence": sentence,
    }


def verdict(layers, head, platform_recompressed):
    scored = _scored(layers)
    scores = [s for _, s, _ in scored]
    strong_generated = any(
        f["direction"] == "generated" and f["strength"] == "strong"
        for layer in layers for f in layer.get("findings", [])
    )
    strong_authentic = any(
        f["direction"] == "authentic" and f["strength"] == "strong"
        for layer in layers for f in layer.get("findings", [])
    )
    p = head["generated_pct"]

    if head["basis_layers"] == 0:
        code = "no_evidence_found"
        summary = ("Nothing in this file could be measured, so there is no evidence of "
                   "generation. That is not a clean bill of health: it means the "
                   "question could not be answered from this file, and the 50/50 split "
                   "is the absence of a finding rather than a result.")
    elif scores and (max(scores) - min(scores)) >= 45:
        code = "conflicting_evidence"
        summary = ("The layers disagree: one reads strong generation indicators "
                   "while another reads none. That pattern usually means the file "
                   "was processed after it was made.")
    elif strong_generated and p >= 60:
        code = "strong_generation_evidence"
        summary = ("At least one layer carries strong, specific evidence that the "
                   "image was produced by a generative model.")
    elif p >= 72:
        code = "strong_generation_evidence"
        summary = ("The measurable layers agree on generation indicators, though "
                   "none of them alone is conclusive.")
    elif p <= 38 and not strong_generated:
        code = "no_evidence_found"
        summary = ("No layer found evidence of generation. This is an absence of "
                   "evidence, not proof that the image is authentic.")
    else:
        code = "conflicting_evidence"
        summary = ("The evidence is mixed: some indicators point to generation and "
                   "some do not, without enough weight either way.")

    if platform_recompressed and code == "no_evidence_found":
        summary += (" Confidence is lowered further because the file was recompressed.")

    confidence = "low"
    if head["basis_layers"] >= 2 and not platform_recompressed:
        confidence = "moderate"
    if head["basis_layers"] >= 3 and strong_generated and not platform_recompressed:
        confidence = "high"

    return {
        "code": code,
        "label": VERDICT_LABELS[code],
        "confidence": confidence,
        "summary": summary,
    }
