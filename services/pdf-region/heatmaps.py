"""Compact dense PDF heatmaps on a disposable FigureSlide crop, preserving paint order."""

import re

import numpy as np
import pymupdf as pdf

MIN_CELLS = 2048
RGB = re.compile(rb"([.0-9]+)\s+([.0-9]+)\s+([.0-9]+)\s+rg")


def _image(cells):
    """Only contiguous, uniformly spaced, complete RGB grids can become an image."""
    if len(cells) < MIN_CELLS:
        return None
    x, y, w, h = np.array([c[:4] for c in cells]).T
    left, bottom = x.min(), y.min()
    width, height = (x + w).max() - left, (y + h).max() - bottom
    cols, rows = len(np.unique(x)), len(np.unique(y))
    if cols * rows != len(cells) or min(cols, rows) < 16:
        return None
    dx, dy = width / cols, height / rows
    if min(dx, dy) <= 0:
        return None
    u, v = (x - left) / dx, (y - bottom) / dy
    i, j = u.round().astype(int), v.round().astype(int)
    if (np.max(abs(u - i)) > .03 or np.max(abs(v - j)) > .03
            or np.max(abs(w / dx - 1)) > .03 or np.max(abs(h / dy - 1)) > .03
            or set(j * cols + i) != set(range(len(cells)))):
        return None
    pixels = np.empty((rows, cols, 3), np.uint8)
    pixels[rows - 1 - j, i] = [c[4] for c in cells]
    return _inline(pixels, left, bottom, width, height)


def _inline(pixels, left, bottom, width, height):
    # Hex encoding keeps binary data unambiguous to PDF stream tokenizers.
    rows, cols = pixels.shape[:2]
    return (f"q {width:.8f} 0 0 {height:.8f} {left:.8f} {bottom:.8f} cm "
            f"BI /W {cols} /H {rows} /CS /RGB /BPC 8 /F /AHx ID\n"
            f"{pixels.tobytes().hex()}>\nEI Q ").encode("ascii")


def _compact(stream, xref):
    from pdf2pptx_harness.extraction.pdf_core import parse_stream

    edits = []
    cells = []
    previous_end = 0
    last_color = None

    def flush():
        image = _image(cells)
        if image:
            # Keep the original fill color in effect for subsequent objects.
            edits.append((start, previous_end, image + last_color))
        cells.clear()

    for path in parse_stream(stream, xref).paths:
        gap = stream[previous_end:path.start].strip()
        rgb = RGB.fullmatch(gap)
        plain = path.topology == ("re",) and path.paint == "f" and not path.clip_rule
        if not plain or (gap and not rgb):
            flush()
        if plain and (rgb or (not gap and cells)):
            if not cells:
                start = path.start
            if rgb:
                last_color = gap
                color = [round(float(n) * 255) for n in rgb.groups()]
                if min(color) < 0 or max(color) > 255:
                    raise ValueError("Invalid color in heatmap")
            (x, y), _, (x2, y2), _ = path.raw_commands[0].points
            cells.append((x, y, x2 - x, y2 - y, color))
        previous_end = path.end
    flush()
    for start, end, image in reversed(edits):
        stream = stream[:start] + image + stream[end:]
    return stream


def _clip_insets(doc, changes):
    """Keep a clipped heatmap inset from painting over the rest of the slide.

    PowerPoint cannot express a PDF clip stack. For a single-use, text-free
    inset, sample only its visible part. Leave all standalone labels editable.
    """
    from pdf2pptx_harness.extraction.pdf_core import collect_inventory, compose, form_matrix

    page = doc[0]
    inventory = collect_inventory(doc)
    for xref, name, parent, _ in page.get_xobjects():
        if xref not in changes or parent not in inventory.parses:
            continue
        child = inventory.parses[xref]
        if child.text_blocks or child.do_events:
            continue
        uses = [e for e in inventory.parses[parent].do_events if e.resource_name == name]
        if len(uses) != 1 or not uses[0].clip_path_ids:
            continue
        event = uses[0]
        clips = [inventory.records[key].instances for key in event.clip_path_ids]
        if any(len(instances) != 1 for instances in clips):
            continue
        outer = clips[0][0].matrix
        matrix = pdf.Matrix(*compose(form_matrix(doc, xref), compose(event.matrix, outer)).values())
        if matrix.b or matrix.c or matrix.a <= 0 or not matrix.d:
            continue
        visible = page.rect
        for instances in clips:
            visible &= pdf.Rect(instances[0].bbox)
        if visible.is_empty or visible.width * visible.height > .25 * page.rect.width * page.rect.height:
            continue
        zoom = min(6, 1600 / max(visible.width, visible.height))
        pix = page.get_pixmap(matrix=pdf.Matrix(zoom, zoom), clip=visible)
        pixels = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, 3)
        if matrix.d > 0:
            pixels = pixels[::-1]
        rect = pdf.Rect(pix.irect) / pdf.Matrix(zoom, zoom) / matrix
        changes[xref] = _inline(pixels, rect.x0, rect.y0, rect.width, rect.height)


def compact_crop(crop, destination):
    """Write a new single-page input only when dense tile runs pass visual checks."""
    with pdf.open(crop) as doc:
        page = doc[0]
        streams = set(page.get_contents()) | {xref for xref, *_ in page.get_xobjects()}
        changes = {}
        for xref in streams:
            stream = doc.xref_stream(xref)
            if stream and stream.count(b"re") >= MIN_CELLS:
                result = _compact(stream, xref)
                if result != stream:
                    changes[xref] = result
        if not changes:
            return False
        zoom = min(4, 2000 / max(page.rect.width, page.rect.height))
        matrix = pdf.Matrix(zoom, zoom)
        before = page.get_pixmap(matrix=matrix).samples
        text = page.get_text()
        _clip_insets(doc, changes)
        for xref, stream in changes.items():
            doc.update_stream(xref, stream)
        data = doc.tobytes(garbage=4, deflate=True)
    with pdf.open(stream=data, filetype="pdf") as checked:
        after = checked[0].get_pixmap(matrix=matrix).samples
        if len(before) != len(after) or checked[0].get_text() != text:
            return False
        diff = np.abs(np.frombuffer(before, np.uint8).astype(np.int16) - np.frombuffer(after, np.uint8))
        # Fine seams between adjoining vector tiles disappear in the bitmap.
        if diff.mean() > 3 or np.mean(diff > 80) > .002:
            return False
    destination.write_bytes(data)
    return True
