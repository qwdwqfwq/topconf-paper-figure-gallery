"""Locate an existing gallery JPEG on the displayed pages of its source PDF."""

import re

# Load OpenCV before PyMuPDF so they share the Python environment's C++ runtime.
import cv2
import numpy as np
import pymupdf as pdf

cv2.setNumThreads(1)

CAPTION = re.compile(r"^\s*(?:Figure|Fig\.?)\s*1\b", re.IGNORECASE | re.MULTILINE)


def _resize(image, width):
    h, w = image.shape
    return cv2.resize(image, (int(width), max(1, round(width * h / w))), interpolation=cv2.INTER_AREA)


def _search(page, target, widths, center=None):
    """Match a scale pyramid. Restrict fine searches to the predicted neighborhood."""
    ph, pw = page.shape
    best = (0, None)
    for w in widths:
        if not 10 <= w <= pw:
            continue
        template = _resize(target, w)
        h = template.shape[0]
        if h > ph or template.std() < 3:
            continue
        x = y = 0
        region = page
        if center:
            cx, cy, pad = center
            x, y = max(0, cx - w // 2 - pad), max(0, cy - h // 2 - pad)
            region = page[y : cy + (h + 1) // 2 + pad, x : cx + (w + 1) // 2 + pad]
        if region.shape[0] < h or region.shape[1] < w:
            continue
        scores = cv2.matchTemplate(region, template, cv2.TM_CCOEFF_NORMED)
        _, score, _, (dx, dy) = cv2.minMaxLoc(scores)
        if score > best[0]:
            best = score, (x + dx, y + dy, w, h)
        if score > 0.985:
            break
    return best


def _match(page, target):
    # The gallery renders at 2.5 pixels/pt (3 in early batches). Most images
    # match directly. Other versions of the same paper may rescale the figure.
    pw = page.shape[1]
    w = target.shape[1]
    direct = _search(page, target, [w, round(w * 5 / 6)])
    if direct[0] > 0.93:
        return direct
    ratio = 400 / pw
    small = _resize(page, 400)
    start = max(45, round(w * ratio * 0.53))
    stop = min(400, round(w * ratio * 1.55))
    rough, box = _search(small, target, range(start, stop + 1, 4))
    if not box or rough < 0.52:
        return direct
    x, y, width, height = box
    center = round((x + width / 2) / ratio), round((y + height / 2) / ratio), 24
    full = round(width / ratio)
    radius = round(4 / ratio)
    fine = _search(page, target, range(full - radius, full + radius + 1), center)
    return max([direct, fine], key=lambda match: match[0])


def locate(source, image):
    target = cv2.imread(str(image), cv2.IMREAD_GRAYSCALE)
    if target is None or target.std() < 3:
        return 0, 0, None
    best = (0, 0, None)
    with pdf.open(source) as doc:
        # Same page range as scripts/extract_all.py, with captions as hints only.
        pages = range(min(4, len(doc)))
        for index in sorted(pages, key=lambda i: not CAPTION.search(doc[i].get_text())):
            page = doc[index]
            if max(page.rect.width, page.rect.height) > 1152:
                continue
            pix = page.get_pixmap(matrix=pdf.Matrix(2.5, 2.5), colorspace=pdf.csGRAY, annots=False)
            rendered = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width)
            # Existing figure-only PDFs often omit the 3–4 pt white margin the
            # gallery adds. Pad for matching, then intersect with the real page.
            pad = 32 if len(doc) == 1 else 0
            if pad:
                rendered = cv2.copyMakeBorder(rendered, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=255)
            score, rect = _match(rendered, target)
            if score > best[0]:
                x, y, w, h = rect
                x, y = x - pad, y - pad
                left, top = max(0, x), max(0, y)
                right, bottom = min(pix.width, x + w), min(pix.height, y + h)
                if (right - left) * (bottom - top) >= 0.90 * w * h:
                    # A figure-only PDF can contain a complete heading even
                    # when the gallery thumbnail clipped the first line.
                    if len(doc) == 1 and (right - left) * (bottom - top) >= 0.93 * pix.width * pix.height:
                        if top and (rendered[top + pad, left + pad : right + pad] < 200).any():
                            top = 0
                        if left and (rendered[pad + top : pad + bottom, pad + left] < 200).any():
                            left = 0
                        if (
                            right < pix.width
                            and (rendered[pad + top : pad + bottom, pad + right - 1] < 200).any()
                        ):
                            right = pix.width
                        if (
                            bottom < pix.height
                            and (rendered[pad + bottom - 1, left + pad : right + pad] < 200).any()
                        ):
                            bottom = pix.height
                    best = (
                        score,
                        index + 1,
                        [left / pix.width, top / pix.height, right / pix.width, bottom / pix.height],
                    )
            if score > 0.94:
                break
    return best
