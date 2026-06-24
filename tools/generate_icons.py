#!/usr/bin/env python3
"""Erzeugt die PNG-Icons für Rezept Pur (orangefarbene Karte mit Listenzeilen).

Reine Standardbibliothek – kein Pillow nötig. Pro Pixel wird über Signed-
Distance-Funktionen mit weichen Kanten (Anti-Aliasing) gerendert.
"""
import os
import struct
import zlib

ORANGE = (0xEE, 0x6C, 0x4D)
CARD = (0xFB, 0xF7, 0xF0)


def sdf_roundrect(x, y, cx, cy, hw, hh, r):
    dx = abs(x - cx) - (hw - r)
    dy = abs(y - cy) - (hh - r)
    ox, oy = max(dx, 0.0), max(dy, 0.0)
    outside = (ox * ox + oy * oy) ** 0.5
    inside = min(max(dx, dy), 0.0)
    return outside + inside - r


def coverage(sdf):
    return min(max(0.5 - sdf, 0.0), 1.0)


def over(dst, src, a):
    da = dst[3]
    oa = a + da * (1 - a)
    if oa <= 0:
        return (0.0, 0.0, 0.0, 0.0)
    r = (src[0] * a + dst[0] * da * (1 - a)) / oa
    g = (src[1] * a + dst[1] * da * (1 - a)) / oa
    b = (src[2] * a + dst[2] * da * (1 - a)) / oa
    return (r, g, b, oa)


def render(s):
    cx = cy = s / 2.0
    bg_r = s * 0.22
    card_hw, card_hh, card_r = s * 0.30, s * 0.345, s * 0.075
    bars = [(-0.13, 0.12), (0.0, 0.20), (0.13, 0.20)]  # (y-Offset, Halbbreite) je als Anteil von s
    bar_hh = s * 0.024
    raw = bytearray()
    for py in range(s):
        raw.append(0)  # PNG-Filter "none" pro Zeile
        for px in range(s):
            x, y = px + 0.5, py + 0.5
            col = (0.0, 0.0, 0.0, 0.0)
            a = coverage(sdf_roundrect(x, y, cx, cy, s / 2.0, s / 2.0, bg_r))
            if a > 0:
                col = over(col, ORANGE, a)
            a = coverage(sdf_roundrect(x, y, cx, cy, card_hw, card_hh, card_r))
            if a > 0:
                col = over(col, CARD, a)
            for yo, hwf in bars:
                a = coverage(sdf_roundrect(x, y, cx, cy + yo * s, hwf * s, bar_hh, bar_hh))
                if a > 0:
                    col = over(col, ORANGE, a)
            raw += bytes((
                max(0, min(255, int(round(col[0])))),
                max(0, min(255, int(round(col[1])))),
                max(0, min(255, int(round(col[2])))),
                max(0, min(255, int(round(col[3] * 255)))),
            ))
    return bytes(raw)


def write_png(size, path):
    data = render(size)

    def chunk(typ, payload):
        return (struct.pack(">I", len(payload)) + typ + payload
                + struct.pack(">I", zlib.crc32(typ + payload) & 0xFFFFFFFF))

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(data, 9)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b""))


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    out = os.path.join(here, "..", "extension", "icons")
    os.makedirs(out, exist_ok=True)
    for sz in (16, 32, 48, 64, 96, 128, 256, 512):
        write_png(sz, os.path.join(out, "icon-%d.png" % sz))
        print("icon-%d.png" % sz)


if __name__ == "__main__":
    main()
