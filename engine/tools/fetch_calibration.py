"""Fetch a small labelled calibration set from a public dataset.

Source: Hemg/AI-Generated-vs-Real-Images-Datasets on Hugging Face, served by the
datasets-server rows API. Labels: AiArtData (generated) / RealArt (real).
"""
import json
import os
import urllib.request

OUT = "/tmp/samples/calib"
BASE = ("https://datasets-server.huggingface.co/rows?dataset=Hemg%2F"
        "AI-Generated-vs-Real-Images-Datasets&config=default&split=train")


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "trustframe-calib/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def main():
    os.makedirs(OUT, exist_ok=True)
    rows = []
    for offset in (0, 100):
        data = json.loads(get(BASE + "&offset=%d&length=100" % offset))
        rows.extend(data.get("rows", []))
    counts = {"AiArtData": 0, "RealArt": 0}
    manifest = []
    for item in rows:
        row = item["row"]
        label = "AiArtData" if row["label"] == 0 else "RealArt"
        name = label.lower()
        if counts[label] >= 12:
            continue
        idx = counts[label]
        path = os.path.join(OUT, "%s_%02d.jpg" % (name, idx))
        try:
            blob = get(row["image"]["src"])
        except Exception as exc:
            print("skip", label, exc)
            continue
        with open(path, "wb") as fh:
            fh.write(blob)
        counts[label] += 1
        manifest.append({"path": path, "label": label, "w": row["image"].get("width"),
                         "h": row["image"].get("height")})
    with open(os.path.join(OUT, "manifest.json"), "w") as fh:
        json.dump(manifest, fh, indent=2)
    print(json.dumps(counts))


if __name__ == "__main__":
    main()
