# TrustFrame

A local image evidence inspector for Windows (and Linux). Drop an image or a
folder, and TrustFrame reads what the file itself can prove about its origin:
its provenance metadata, how it was compressed, and what its pixels measure.
You get a PDF report you can hand to someone.

Everything runs on your machine. No uploads, no account, no network calls
during analysis.

![TrustFrame analysing an image](docs/screenshots/report-view.png)

## Use it in your browser

**[TrustFrame web edition](https://ahmed-el5hatib.github.io/trustframe/)** runs the same
engine in a browser tab: no install, no account, nothing uploaded. The image is read in
the tab and analysed in the tab. The page downloads the Python engine it needs (about
12 MB) once from a public CDN and caches it; that download is the engine, never your
image.

The web page gives you the report, the PDF, two sample images, and the rebuild chain with
its edit-chain card. The Detector Lab, Sanitize, folder batches and two-image comparison
stay in the desktop build, which can use a machine's CPU in a way a tab should not.


## What it reports

Each file gets one headline number, a three-state conclusion, and four layers
that say what they found and why.

**The headline** is `AI-generated 92% · authentic 8%` with one plain sentence
under it saying how much evidence that rests on and what weakened it. It is a
likelihood computed from the evidence in the file, weighted by what each layer
could actually measure. It is not a probability that the image is authentic.

**The conclusion** is always one of three:

- **Strong evidence of generation**
- **No evidence of generation found**
- **Conflicting evidence**

There is no "authentic" verdict, and no layer in this app claims to prove that
an image is real.

### Layer 1: provenance and metadata

Reads C2PA / Content Credentials, EXIF, XMP and PNG text chunks, and looks for
the generator signatures they carry: a declared `trainedAlgorithmicMedia`
source type, a claim generator, a diffusion pipeline's parameter dump
(`Steps:`, `Sampler:`, `Negative prompt`, ComfyUI graphs), or a named tool.

This is the only layer that can be conclusive, because it is the only one
reading a statement rather than an inference. It is also the layer that
disappears first: most platforms strip metadata on upload.

### Layer 2: compression and file forensics

JPEG quantisation tables and the implied quality, chroma subsampling, the
strength of the 8-pixel block grid, a recompression-error curve that looks for
the dip a second JPEG save leaves, resampling periodicity, and an error level
analysis map. It describes how the file was saved and how many times.

### Layer 3: signal inspection

Noise floor, correlation of noise across the three colour channels, how uniform
the noise is across the frame, the slope of the frequency spectrum, and periodic
peaks left by upsampling, each shown next to the range measured on unmodified
photographs.

**This layer is reported and deliberately not scored.** The reason is measured,
not cautious: on a 40-image sample these numbers separated generated images from
camera photographs only while the files were first-generation, and once a
photograph was recompressed the way a messaging app recompresses it, the
photographs scored higher than the generated images. The measurements follow
smoothness and compression, not synthesis. Turning them into a generation score
would put a confident number on the screen with nothing behind it.
[`docs/calibration.md`](docs/calibration.md) has the numbers.

### Forensic layers (v1.3)

Six more layers, each reporting its own measurement and its own limits, and none
of them allowed to declare an image generated on its own:

- **CFA and demosaicing** — energy at the 2x2 checkerboard frequency, the trace a
  camera sensor's colour filter leaves behind.
- **JPEG ghost** — whether the file carries a second block grid, and at which
  quality the earlier save was made.
- **Frequency spectrum** — the radially averaged power spectrum with its slope,
  plotted as an image in the report.
- **ELA and noise inconsistency** — error level analysis plus a per-block noise
  map, so localised edits are visible as an image.
- **PRNU** — sensor-fingerprint correlation. **Needs a reference**: it says so
  rather than inventing a number, because matching a photo to a camera needs
  that camera's own photos.
- **Conformal verdict** — calibrated coverage. **Needs a calibration set**, and
  says so instead of printing a confidence level it cannot back.

![Forensic layers](docs/screenshots/forensic-layers.png)

### Layer 4: learned detector

Not in this build. A detector will only be added when it can be shipped inside
the app under a licence that allows redistribution **and** its error rate has
been measured on images this project did not train on. Until then the layer says
so instead of inventing a score.

## Evidence decay (v1.4)

The headline percentage answers "does this look generated". Evidence decay answers
the question underneath it: **is there anything left to judge**. Every report now
says how much of the evidence the file could carry actually survived, and what
took it:

- metadata removed or never written (40 points)
- recompressed after it was made (20)
- resized after it was made (15)
- pixel structure altered (25)

A first-generation file with its metadata intact reads 75%. A file that went
through WhatsApp reads 20%, and the report says a confident verdict is not
possible from it. The weights are a stated judgement, not a measurement, and the
report says that too.

## Detector Lab (v1.1)

A second tab. It takes the image you analysed and runs it through a fixed set of
transforms — JPEG re-encode at 90, 75 and 50, resize to 50%, light blur, centre
crop, a brightness and saturation shift, and a full re-encode — and reports the
score before and after each one, with the evidence that was lost.

It is a measurement tool, not a laundering button:

- It never searches for the transform that best evades detection. There is no
  auto-mode and no preset hunting.
- Every row says what the transform did to the score **and** that a lower score
  means the evidence was destroyed, not that the image is original.
- When a file carried no scored evidence, the row says there was nothing
  measurable to change instead of showing a fabricated delta.

**Round trips** are their own rows, and they are the interesting ones: a
downscale to 50% and back with Lanczos, and a JPEG encode/decode. The detail the
fingerprint lives in is lost on the way down; the way back restores the
appearance, not the data. Every row also reports **SSIM and PSNR against the
original**, so the visual cost is a number rather than a claim.

![Round trips in the Lab](docs/screenshots/roundtrip-lab.png)

**Rebuild** runs the chain: strip metadata, one round trip, re-encode. Every step
is recorded with its parameters, a UTC timestamp and the engine version, and the
card can be exported as a PNG next to the image. The chain is repeatable:
`tf-core --rebuild <file> --rebuild-transform roundtrip_resize`.

![Rebuild edit chain](docs/screenshots/rebuild-chain.png)

The inverse restores the appearance, not the data. The original fingerprint does
not come back, and the app never claims an image is undetectable.

**Sanitize** sits next to it: one action that strips EXIF, GPS, C2PA and XMP,
re-encodes the image losslessly, and records in the report what was removed. It
changes what the file declares about itself. It does not remove a watermark
embedded in the pixels, and it does not make the image authentic.

## Recompressed images

WhatsApp, Instagram and Telegram recompress and resize every upload, which
strips provenance and flattens the pixel-level evidence. TrustFrame detects that
case (long edge, JPEG quality, subsampling, missing metadata) and says it in the
sentence under the headline, and again in the report's limitations. It does not
quietly report the same confidence it would give an untouched file.

## Install

Windows: download the latest `TrustFrame-Setup-*.exe` from
[Releases](../../releases). The build is unsigned, so Windows will warn that the
publisher is unknown when you run it. Code signing is on the release checklist;
until then, decide for yourself whether you trust the file. There is also a
portable exe that needs no installation.

Linux: `.AppImage` and `.deb` are built from the same source.

## Using it

- Drag an image or a folder onto the window, or use **Add images** / **Add folder**.
- Pick a file on the left to see its report.
- **Detector Lab** measures what a transform does to the evidence (see above).
- **Export PDF report** writes the report for that file, with the image, the
  error level analysis map, every finding and the file's SHA-256.

![Detector Lab with a real before/after pair](docs/screenshots/detector-lab.png)

![Empty state](docs/screenshots/empty-state.png)

## How it is built

- Electron + React + TypeScript for the app (the same stack as Nazzel).
- The analysis engine is Python (numpy + Pillow), packaged with PyInstaller into
  a single `tf-core` binary that ships inside the installer. Nothing else needs
  installing, and the engine can be run on its own:
  `tf-core --analyze photo.jpg`.
- The PDF is rendered from the same data by the app's own print pipeline.

```
npm install
npm run build          # renderer + electron main
npm start              # run it
python3 engine/tests/test_engine.py   # engine tests
```

Engine only:

```
pip install -r engine/requirements.txt
python3 engine/tf_core.py --analyze photo.jpg
```

Release builds run in GitHub Actions: PyInstaller builds the engine on a Windows
runner, electron-builder packages the installer, and the workflow attaches the
installer to the release. See `.github/workflows/build.yml`.

## What this tool cannot tell you

- No layer can prove an image is authentic. A clean report means no evidence was
  found, not that none exists.
- Metadata can be edited or stripped by anyone, and a C2PA manifest disappears
  when a file is re-saved.
- Social platforms destroy most pixel-level evidence before you ever see the file.
- The signal measurements are descriptive, not a classifier.
- No learned model is bundled in this build.

Those limits are printed in every report, in the app and in the PDF.

## Licence

MIT. The name, the icon and the code are the author's; the report format is
plain JSON (`schema: trustframe.report/1`) and free to reuse.
