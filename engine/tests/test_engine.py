"""Engine smoke tests. Run: python3 -m tests.test_engine  (no pytest needed)."""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from PIL import Image, PngImagePlugin  # noqa: E402

from tfcore.analyze import analyze_file  # noqa: E402
from tfcore.provenance import _c2pa_scan  # noqa: E402

TMP = "/tmp/trustframe-tests"
os.makedirs(TMP, exist_ok=True)


def _png_with_parameters():
    path = os.path.join(TMP, "pipeline.png")
    im = Image.new("RGB", (512, 512), (120, 130, 140))
    info = PngImagePlugin.PngInfo()
    info.add_text("parameters",
                  "a photo of a cat\nNegative prompt: blur\nSteps: 25, Sampler: Euler a, "
                  "CFG scale: 7, Seed: 999, Size: 512x512")
    im.save(path, pnginfo=info)
    return path


def _plain_jpeg():
    path = os.path.join(TMP, "plain.jpg")
    Image.new("RGB", (640, 480), (200, 180, 160)).save(path, quality=90)
    return path


def test_c2pa_strings():
    raw = (b"....jumf c2pa claim_generator Adobe Firefly "
           b"digitalSourceType trainedAlgorithmicMedia ....")
    out = _c2pa_scan(raw)
    assert out["manifest_present"], out
    labels = [s["label"] for s in out["source_types"]]
    assert any("trained algorithmic" in l for l in labels), labels
    assert out["claim_generator"], out


def test_pipeline_metadata_is_strong():
    report = analyze_file(_png_with_parameters(), artifact_dir=TMP)
    prov = [l for l in report["layers"] if l["id"] == "provenance"][0]
    assert prov["score"] is not None and prov["score"] >= 90, prov["score"]
    assert report["verdict"]["code"] == "strong_generation_evidence", report["verdict"]
    assert report["headline"]["generated_pct"] >= 70, report["headline"]


def test_clean_file_is_not_a_verdict():
    report = analyze_file(_plain_jpeg(), artifact_dir=TMP)
    assert report["verdict"]["code"] != "strong_generation_evidence", report["verdict"]
    assert report["verdict"]["label"] != "Authentic"
    assert report["headline"]["generated_pct"] + report["headline"]["authentic_pct"] == 100


def test_cli_json():
    out = subprocess.run([sys.executable, os.path.join(ROOT, "tf_core.py"),
                          "--analyze", _plain_jpeg(), "--out-dir", TMP],
                         capture_output=True, text=True, check=True)
    data = json.loads(out.stdout)
    assert data["count"] == 1 and data["reports"][0]["schema"] == "trustframe.report/1"


def test_new_forensic_layers_present():
    report = analyze_file(_plain_jpeg(), artifact_dir=TMP)
    ids = [l["id"] for l in report["layers"]]
    for layer_id in ("cfa", "jpeg_ghost", "spectrum", "ela_map", "prnu", "conformal"):
        assert layer_id in ids, ids
    by_id = {l["id"]: l for l in report["layers"]}
    assert by_id["prnu"]["status"] == "needs_reference"
    assert by_id["conformal"]["status"] == "needs_reference"
    assert by_id["cfa"]["score"] is None
    assert len(report["layers"]) == 10



def _jpeg_with_xmp(xmp, software=None):
    path = os.path.join(TMP, "xmp-%d.jpg" % (len(xmp) + (len(software or ""))))
    im = Image.new("RGB", (320, 240), (110, 120, 130))
    exif = Image.Exif()
    if software:
        exif[0x0131] = software
    im.save(path, quality=90, xmp=xmp, exif=exif)
    return path


def _provenance(report):
    return next(l for l in report["layers"] if l["id"] == "provenance")


def test_generator_names_need_context():
    # Adobe's XMP aux:ImageNumber contains the letters "imagen". It is not a generator,
    # and calling a photograph generated on that match is the worst error this tool can
    # make. Same for "Gemini", which is also the name of a NASA programme.
    xmp = (b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF '
           b'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
           b'<rdf:Description xmlns:aux="http://ns.adobe.com/exif/1.0/aux/">'
           b'<aux:ImageNumber>4734</aux:ImageNumber>'
           b'<aux:Lens>14.0-24.0 mm f/2.8</aux:Lens>'
           b'</rdf:Description></rdf:RDF></x:xmpmeta>')
    report = analyze_file(_jpeg_with_xmp(xmp, software="GIMP 2.6.11"))
    assert not _provenance(report)["metrics"].get("generator_hits"), \
        _provenance(report)["metrics"].get("generator_hits")


def test_generator_signature_still_fires():
    report = analyze_file(_jpeg_with_xmp(b"", software="Midjourney v6"))
    hits = _provenance(report)["metrics"].get("generator_hits") or []
    assert "Midjourney" in hits, hits
    report = analyze_file(_jpeg_with_xmp(
        b'<x:xmpmeta><rdf:Description><photoshop:CreatorTool>Adobe Firefly</photoshop:CreatorTool>'
        b'</rdf:Description></x:xmpmeta>'))
    hits = _provenance(report)["metrics"].get("generator_hits") or []
    assert "Adobe Firefly" in hits, hits


def test_one_bad_layer_does_not_kill_the_report():
    """A layer that raises on an unusual file must not take the whole report down."""
    import tfcore.analyze as az
    from tfcore import forensics

    original = forensics.LAYERS

    def boom(im, raw, path_info):
        raise RuntimeError("synthetic failure")

    forensics.LAYERS = (boom,) + tuple(original[1:])
    try:
        report = az.analyze_file(_plain_jpeg())
    finally:
        forensics.LAYERS = original

    assert report["schema"] == "trustframe.report/1"
    assert len(report["layers"]) == 10, len(report["layers"])
    failed = [l for l in report["layers"] if l["status"] == "failed"]
    assert failed, [l["status"] for l in report["layers"]]
    assert "synthetic failure" in failed[0]["summary"]
    assert failed[0]["score"] is None
    assert report["verdict"]["code"] in (
        "no_evidence_found", "conflicting_evidence", "strong_generation_evidence")

def test_signals_never_scored():
    report = analyze_file(_plain_jpeg(), artifact_dir=TMP)
    sig = [l for l in report["layers"] if l["id"] == "signals"][0]
    assert sig["score"] is None and sig["status"] == "informational"


if __name__ == "__main__":
    failures = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print("ok   %s" % name)
            except AssertionError as exc:
                failures += 1
                print("FAIL %s: %s" % (name, exc))
    sys.exit(1 if failures else 0)
