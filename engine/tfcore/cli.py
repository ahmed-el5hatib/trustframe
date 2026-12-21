"""Command line entry point for the TrustFrame engine.

The desktop app calls this binary; it is also usable on its own:

    tf-core --analyze photo.jpg
    tf-core --analyze ./folder --out-dir ./reports
"""
from __future__ import annotations

import argparse
import json
import os
import sys

from . import ENGINE_VERSION
from .analyze import analyze_paths
from .lab import run_lab, sanitize
from .rebuild import rebuild, TRANSFORMS as REBUILD_TRANSFORMS

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff",
             ".avif", ".heic", ".heif", ".mpo"}


def collect(paths):
    files = []
    for p in paths:
        if os.path.isdir(p):
            for root, _dirs, names in os.walk(p):
                for n in sorted(names):
                    if os.path.splitext(n)[1].lower() in IMAGE_EXT:
                        files.append(os.path.join(root, n))
        elif os.path.isfile(p):
            files.append(p)
    return files


def main(argv=None):
    parser = argparse.ArgumentParser(prog="tf-core", description="TrustFrame analysis engine")
    parser.add_argument("--analyze", nargs="+", help="image file or folder to analyse")
    parser.add_argument("--out-dir", help="where to write artifact images (default: temp)")
    parser.add_argument("--lab", help="run the transform set against one image")
    parser.add_argument("--sanitize", help="strip metadata and re-encode one image")
    parser.add_argument("--rebuild", help="strip metadata, run a round trip, re-encode")
    parser.add_argument("--rebuild-transform", default="roundtrip_resize",
                        choices=sorted(REBUILD_TRANSFORMS.keys()))
    parser.add_argument("--version", action="store_true")
    parser.add_argument("--json", action="store_true", help="JSON output (default)")
    parser.add_argument("--progress", action="store_true",
                        help="emit one progress line per file on stderr")
    args = parser.parse_args(argv)

    if args.version:
        print(json.dumps({"engine_version": ENGINE_VERSION,
                          "python": sys.version.split()[0]}))
        return 0

    out_dir = args.out_dir or os.path.join(
        os.path.expanduser("~"), ".trustframe", "artifacts")

    if args.lab:
        def lab_progress(i, total, label):
            if args.progress:
                sys.stderr.write("PROGRESS %d %d %s\n" % (i + 1, total, label))
                sys.stderr.flush()
        print(json.dumps(run_lab(args.lab, out_dir, progress=lab_progress)))
        return 0

    if args.rebuild:
        print(json.dumps(rebuild(args.rebuild, out_dir, transform=args.rebuild_transform)))
        return 0

    if args.sanitize:
        print(json.dumps(sanitize(args.sanitize, out_dir)))
        return 0

    if not args.analyze:
        parser.print_help()
        return 2

    files = collect(args.analyze)
    if not files:
        print(json.dumps({"error": "no image files found", "reports": []}))
        return 1

    def progress(i, total, path):
        if args.progress:
            sys.stderr.write("PROGRESS %d %d %s\n" % (i + 1, total, path))
            sys.stderr.flush()

    reports = analyze_paths(files, artifact_dir=out_dir, progress=progress)
    print(json.dumps({"engine_version": ENGINE_VERSION, "count": len(reports),
                      "reports": reports}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
