#!/usr/bin/env python3
"""Генерирует PNG-иконки приложения: скруглённый зелёный квадрат с белой галочкой."""
import math
import os
import struct
import zlib

TOP = (0x33, 0xa8, 0x4a)     # светлая часть градиента
BOTTOM = (0x21, 0x7d, 0x36)   # тёмная часть градиента
WHITE = (255, 255, 255)


def write_png(path, size, pixels):
    raw = b''.join(b'\x00' + bytes(pixels[y * size * 4:(y + 1) * size * 4]) for y in range(size))

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)

    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def sdf_rounded_rect(x, y, w, h, r):
    qx = abs(x - w / 2) - (w / 2 - r)
    qy = abs(y - h / 2) - (h / 2 - r)
    ax, ay = max(qx, 0), max(qy, 0)
    return math.hypot(ax, ay) + min(max(qx, qy), 0) - r


def seg_dist(x, y, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    L2 = dx * dx + dy * dy
    if L2 == 0:
        return math.hypot(x - x1, y - y1)
    t = max(0, min(1, ((x - x1) * dx + (y - y1) * dy) / L2))
    return math.hypot(x - (x1 + t * dx), y - (y1 + t * dy))


def render(size, rounded=True, ss=3):
    px = bytearray(size * size * 4)
    radius = size * 0.185 if rounded else 0.0
    stroke = size * 0.085
    a = (0.305 * size, 0.545 * size)
    b = (0.46 * size, 0.675 * size)
    c = (0.71 * size, 0.33 * size)
    total = ss * ss
    for py in range(size):
        for pxx in range(size):
            rect_cov = 0
            check_cov = 0
            for sy in range(ss):
                for sx in range(ss):
                    x = pxx + (sx + 0.5) / ss
                    y = py + (sy + 0.5) / ss
                    if sdf_rounded_rect(x, y, size, size, radius) <= 0:
                        rect_cov += 1
                        if (seg_dist(x, y, *a, *b) <= stroke / 2 or
                                seg_dist(x, y, *b, *c) <= stroke / 2):
                            check_cov += 1
            i = (py * size + pxx) * 4
            if not rect_cov:
                continue
            fy = py / size
            bg = tuple(round(TOP[k] + (BOTTOM[k] - TOP[k]) * fy) for k in range(3))
            color = bg
            if check_cov:
                cov = check_cov / total
                color = tuple(round(WHITE[k] * cov + bg[k] * (1 - cov)) for k in range(3))
            alpha = round(255 * rect_cov / total)
            px[i:i + 4] = bytes(color) + bytes([alpha])
    return px


def main():
    icons = os.path.join(os.path.dirname(__file__), '..', 'icons')
    os.makedirs(icons, exist_ok=True)
    for name, size, rounded in [
        ('icon-64.png', 64, True),
        ('icon-192.png', 192, True),
        ('icon-512.png', 512, True),
        ('apple-touch-icon.png', 180, False),
        ('maskable-512.png', 512, False),
    ]:
        path = os.path.join(icons, name)
        write_png(path, size, render(size, rounded))
        print('OK', path, size)


if __name__ == '__main__':
    main()
