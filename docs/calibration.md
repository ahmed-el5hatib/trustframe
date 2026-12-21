# Calibration notes

The point of this file is to keep TrustFrame honest: it records what was
measured, on what, and what the measurements failed to do.

## What was measured

Two samples, 20 images each, all JPEG:

- **Real photographs:** COCO val2017 originals (`images.cocodataset.org/val2017`),
  camera files, not resized by us.
- **Generated images:** `Hemg/AI-Generated-vs-Real-Images-Datasets` on Hugging
  Face, `AiArtData` class, filtered to images at least 400 px on the short edge.

Both samples were analysed at their native resolution with the metrics in
`engine/tfcore/signals.py`.

## Results on the unmodified files

Median, with the interquartile range in brackets.

| Measurement | Real photographs | Generated |
| --- | --- | --- |
| Noise floor, flat regions (grey levels) | 2.6 (1.7-5.3) | n/a (many flat regions had no residual) |
| Channel noise correlation | 0.86 (0.71-0.91) | 0.76 (0.58-0.92) |
| Noise uniformity, block CV | 0.85 (0.60-1.10) | 0.80 (0.44-0.92) |
| High-frequency residual ratio | 0.911 (0.83-0.93) | 0.759 (0.64-0.81) |
| Fraction of near-zero residuals | 0.173 (0.10-0.27) | 0.290 (0.18-0.40) |
| Texture-region noise | 21.1 (17.7-27.5) | 15.2 (11.9-21.1) |

A weighted combination of the last three looked promising: the real sample
scored a median of 0.087 and the generated sample 0.629 on a 0-1 scale, with 14
of 20 generated images above 0.45 and 14 of 20 photographs below it.

## What killed that score

The sample is not a fair test. The two sets differ in content (art vs
photographs), and the generated images had already been through a JPEG encoder
and resizing before we saw them, while the photographs were originals.

So the photographs were put through what a messaging app does to an upload:
resized to 1024 px on the long edge and saved as JPEG at quality 75, 4:2:0.
Re-measured, the **real photographs scored a median of 0.883** - higher than the
generated set at 0.629.

That is the end of it. The measurements follow smoothness and compression, not
synthesis, and once the compression history is similar the score says nothing
about origin. Any threshold tuned on the first comparison would have flagged
recompressed real photographs as generated.

## What shipped instead

The signal layer reports its measurements next to the reference ranges measured
on unmodified photographs, and does not score them. The report says this in the
layer's own text, not only in this file.

The three-state conclusion therefore rests on:

1. **Provenance**, which is a statement in the file and can be conclusive.
2. **Structural hints** in the compression layer (an exact diffusion-model
   output size), which are weak and worth 12 points at most.
3. Nothing else. When neither is present the report says there is no strong
   evidence in either direction and shows 50/50, with the sentence saying that
   the split is the absence of a finding.

## What would change this

- A detector model that can be bundled under a licence allowing redistribution,
  evaluated on a held-out set of images from generators it never trained on,
  including recompressed ones. That is layer 4, and it is a separate decision
  with its own numbers. Until it exists, no accuracy figure is claimed anywhere
  in the app, the README or the report.
- A larger, better matched calibration set (same content class, same compression
  history) would make the reference ranges in layer 3 more meaningful. The
  ranges in `signals.py` come from the 20 photographs above and say so.

## Reproducing

```
python3 engine/tools/fetch_calibration.py     # generated sample
python3 engine/tools/feature_probe.py         # per-class metric spread
python3 engine/tools/score_probe.py           # the candidate score, both classes
```
