"""Shared helpers for the TrustFrame engine."""
from __future__ import annotations

import hashlib

import numpy as np
from PIL import Image

MAX_SIGNAL_EDGE = 1400


def sha256_file(path, chunk=1 << 20):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(chunk), b""):
            h.update(block)
    return h.hexdigest()


def open_image(path):
    im = Image.open(path)
    im.load()
    return im


def rgb_array(im, max_edge=MAX_SIGNAL_EDGE):
    """Float32 HxWx3 array in 0..255, downscaled (area) if larger than max_edge."""
    im = im.convert("RGB")
    w, h = im.size
    scale = 1.0
    if max(w, h) > max_edge:
        scale = max_edge / float(max(w, h))
        im = im.resize((max(8, int(round(w * scale))), max(8, int(round(h * scale)))), Image.LANCZOS)
    return np.asarray(im, dtype=np.float32), scale


def luma(arr):
    return 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]


def jpeg_quality_from_tables(qtables):
    """Estimate the IJG quality of a luminance quantisation table (1..100)."""
    if not qtables:
        return None
    table = qtables[0]
    if len(table) < 64:
        return None
    std = _IJG_LUMA
    total = 0.0
    for i in range(64):
        if std[i] == 0:
            continue
        total += float(table[i]) / float(std[i])
    ratio = total / 64.0
    if ratio <= 1.0:
        q = 100.0 - (ratio * 50.0)
        return int(round(max(1.0, min(100.0, q))))
    q = 50.0 / ratio
    return int(round(max(1.0, min(100.0, q))))


_IJG_LUMA = [
    16, 11, 10, 16, 24, 40, 51, 61,
    12, 12, 14, 19, 26, 58, 60, 55,
    14, 13, 16, 24, 40, 57, 69, 56,
    14, 17, 22, 29, 51, 87, 80, 62,
    18, 22, 37, 56, 68, 109, 103, 77,
    24, 35, 55, 64, 81, 104, 113, 92,
    49, 64, 78, 87, 103, 121, 120, 101,
    72, 92, 95, 98, 112, 100, 103, 99,
]


def table_distance(qtables):
    """Mean relative distance of the luma table from the IJG table at its implied quality."""
    q = jpeg_quality_from_tables(qtables)
    if q is None:
        return None, None
    std = _IJG_LUMA
    table = qtables[0]
    scale = 5000.0 / q if q < 50 else 200.0 - 2.0 * q
    diffs = []
    for i in range(64):
        expect = max(1, min(255, int((std[i] * scale + 50) / 100)))
        diffs.append(abs(table[i] - expect) / float(expect))
    return q, float(np.mean(diffs))


def dct8(block):
    """Orthonormal 8x8 DCT-II of the last two axes."""
    n = 8
    k = np.arange(n)
    m = np.cos(np.pi * (2 * k[:, None] + 1) * k[None, :] / (2.0 * n))
    m[0, :] *= 1.0 / np.sqrt(2.0)
    m *= np.sqrt(2.0 / n)
    return m @ block @ m.T


def entropy(values):
    vals = np.asarray(values, dtype=np.float64).ravel()
    if vals.size == 0:
        return 0.0
    counts = np.bincount(vals.astype(np.int64) - vals.min().astype(np.int64))
    p = counts[counts > 0] / float(vals.size)
    return float(-(p * np.log2(p)).sum())


def clamp(v, lo=0.0, hi=1.0):
    return float(max(lo, min(hi, v)))


def r3(v):
    return None if v is None else round(float(v), 3)
