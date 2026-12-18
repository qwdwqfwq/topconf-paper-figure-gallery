"""Translate a displayed PDF selection into one slide using public Python APIs."""

import re
import subprocess
from collections import defaultdict, deque
from io import BytesIO
from itertools import groupby, pairwise
from math import atan2, ceil, degrees, dist, floor, isfinite
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import RLock

import numpy as np
import pymupdf as pdf
from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.dml import MSO_LINE_DASH_STYLE, MSO_PATTERN_TYPE
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.util import Pt
from pymupdf import mupdf
from shapely import get_parts, make_valid
from shapely.geometry import LineString, Polygon, box

PDF_LOCK = RLock()  # Serialize MuPDF access by previews and the conversion worker.


class Invalid(ValueError):
    """Short public error codes for the editor."""


def document(path):
    try:
        doc = pdf.open(path, filetype="pdf")
    except (RuntimeError, ValueError) as exc:
        raise Invalid("invalid_pdf") from exc
    if doc.needs_pass or doc.is_encrypted or doc.metadata.get("encryption"):
        doc.close()
        raise Invalid("encrypted")
    if not 1 <= len(doc) <= 500:
        doc.close()
        raise Invalid("page_count")
    return doc


def check_bounds(bounds):
    if (
        not isinstance(bounds, list)
        or len(bounds) != 4
        or any(type(v) not in (float, int) or not 0 <= v <= 1 for v in bounds)
        or bounds[0] >= bounds[2]
        or bounds[1] >= bounds[3]
    ):
        raise Invalid("bounds")


def page_image(page, thumbnail=False):
    size = max(page.rect.width, page.rect.height)
    if min(page.rect.width, page.rect.height) < 1 or size > 50000:
        raise Invalid("page_size")
    return page.get_pixmap(
        dpi=None,
        matrix=pdf.Matrix((220 if thumbnail else 2400) / size, (220 if thumbnail else 2400) / size),
        annots=False,
    ).tobytes("png")


def _rgb(value, opacity=1.0):
    # Flatten translucency against white for the standard paper background.
    if len(value) == 1:
        value = value * 3
    if len(value) == 4:
        value = [1 - min(1, v + value[3]) for v in value[:3]]
    return RGBColor(*(max(0, min(255, round(255 * (1 - opacity + opacity * v)))) for v in value))


def _dash_style(spec, width):
    """Match PDF on/off lengths in units of stroke width to editable PPT presets."""
    match = re.search(r"\[([^]]+)\]", spec or "")
    if not match:
        return None
    try:
        runs = [float(s) for s in match[1].split()]
    except ValueError:
        return None
    if not runs or not any(runs) or any(n < 0 or not isfinite(n) for n in runs):
        return None
    if len(runs) % 2:
        runs *= 2
    on = max(runs[::2]) / (width or 0.25)
    off = min(runs[1::2]) / (width or 0.25)
    style = MSO_LINE_DASH_STYLE
    if on <= 1.5:
        return style.ROUND_DOT
    if len(runs) >= 4 and min(runs[::2]) < max(runs[::2]) * 0.6:
        if len(runs) >= 6:
            return style.DASH_DOT_DOT
        return style.LONG_DASH_DOT if on >= 6 else style.DASH_DOT
    if on >= 6:
        return style.LONG_DASH
    # In python-pptx SQUARE_DOT maps to the dense 3:1 sysDash preset.
    return style.SQUARE_DOT if off < 2 else style.DASH


def _contours(items):
    """Sample cubic segments to sub-point precision and preserve disconnected paths."""
    points = []
    for op, *args in items:
        if op in ("re", "qu"):
            if points:
                yield points
                points = []
            if op == "re":
                x, y, r, b = args[0]
                corners = [(x, y), (r, y), (r, b), (x, b), (x, y)]
                # PDF rectangle orientation is reported in y-up coordinates.
                yield corners[::-1] if len(args) > 1 and args[1] == 1 else corners
            else:
                a, b, c, d = args[0]
                yield [a, b, d, c, a]
            continue
        if points and dist(points[-1], args[0]) > 0.001:
            yield points
            points = []
        if not points:
            points.append(args[0])
        if op == "l":
            points.append(args[1])
        elif op == "c":
            n = max(4, min(48, ceil(sum(dist(a, b) for a, b in pairwise(args)) ** 0.5 * 2)))
            for i in range(1, n + 1):
                t = i / n
                s = 1 - t
                points.append(
                    tuple(
                        s**3 * a + 3 * s * s * t * b + 3 * s * t * t * c + t**3 * d
                        for a, b, c, d in zip(*args)
                    )
                )
    if points:
        yield points


def _filled_contours(op):
    """Preserve the nonzero fill across overlapping shaft and head polygons."""
    contours = list(_contours(op["items"]))
    if len(contours) == 2 and not op.get("even_odd") and all(3 <= len(c) <= 16 for c in contours):
        a, b = map(Polygon, contours)
        if a.is_valid and b.is_valid and a.exterior.is_ccw == b.exterior.is_ccw and a.overlaps(b):
            merged = a.union(b)
            if merged.geom_type == "Polygon" and not merged.interiors:
                return [list(merged.exterior.coords)]
    return contours


def _intersect(points, clip, fill):
    if len(points) < 2:
        return
    if all(clip.x0 <= x <= clip.x1 and clip.y0 <= y <= clip.y1 for x, y in points):
        yield points
        return
    shape = Polygon(points) if fill and len(points) > 2 else LineString(points)
    for fragment in get_parts(make_valid(shape).intersection(box(*clip))):
        if fragment.is_empty:
            continue
        if fragment.geom_type == "Polygon":
            yield list(fragment.exterior.coords)
        elif fragment.geom_type == "LineString":
            yield list(fragment.coords)


def _layers(drawings, selection):
    """Associate vector operations with the effective clip and group opacity."""
    parents = []
    for op in drawings:
        while parents and parents[-1][0] >= op["level"]:
            parents.pop()
        clip, opacity = parents[-1][1:] if parents else (selection, 1)
        if op["type"] == "clip":
            parents.append((op["level"], clip & pdf.Rect(op["scissor"]), opacity))
        elif op["type"] == "group":
            parents.append((op["level"], clip, opacity * op.get("opacity", 1)))
        elif op.get("items") and not clip.is_empty and opacity > 0:
            # A horizontal/vertical connector has a zero-area bounding box.
            x, y, r, b = op["rect"]
            if x <= clip.x1 and r >= clip.x0 and y <= clip.y1 and b >= clip.y0:
                yield op, clip, opacity


def _tile_key(entry):
    op, clip, opacity = entry
    if op["type"] != "f" or len(op["items"]) != 1 or op["items"][0][0] != "re":
        return None
    rect = pdf.Rect(op["rect"])
    if 0 < min(rect.width, rect.height) and max(rect.width, rect.height) <= 3:
        return tuple(clip), opacity
    return None


def _vectors(drawings, selection, patterns):
    """Batch very dense, regular color cells before allocating slide objects."""
    for key, group in groupby(_layers(drawings, selection), key=_tile_key):
        if key:
            cells = list(group)
            if len(cells) >= 1024:
                rects = np.array([op["rect"] for op, _, _ in cells])
                left, top = rects[:, :2].min(axis=0)
                right, bottom = rects[:, 2:].max(axis=0)
                steps = np.median(rects[:, 2:] - rects[:, :2], axis=0)
                cols, rows = np.rint(((right - left) / steps[0], (bottom - top) / steps[1])).astype(int)
                if min(cols, rows) >= 8 and int(cols) * int(rows) == len(cells):
                    pos = (rects[:, :2] - (left, top)) / ((right - left) / cols, (bottom - top) / rows)
                    i, j = np.rint(pos).astype(int).T
                    if (
                        np.max(np.abs(pos - np.rint(pos))) < 0.06
                        and i.min() == j.min() == 0
                        and i.max() < cols
                        and j.max() < rows
                        and np.unique(j * cols + i).size == len(cells)
                    ):
                        pixels = np.empty((rows, cols, 3), np.uint8)
                        pixels[j, i] = [
                            _rgb(op["fill"], alpha * op.get("fill_opacity", 1)) for op, _, alpha in cells
                        ]
                        bounds = pdf.Rect(left, top, right, bottom)
                        yield (
                            cells[0][0]["seqno"],
                            "grid",
                            (Image.fromarray(pixels), bounds, bounds & cells[0][1]),
                        )
                        continue
            group = cells
        for op, clip, alpha in group:
            if op["seqno"] in patterns:
                op = {**op, **patterns[op["seqno"]]}
            yield op["seqno"], "path", (op, clip, alpha)


def _texts(page, selection):
    """PDF paint order spans can contain several baselines, including spaces implicit in advances."""
    for span in page.get_texttrace():
        if span["type"] not in (0, 1) or span["opacity"] <= 0 or not (pdf.Rect(span["bbox"]) & selection):
            continue
        dx, dy = span["dir"]
        size = span["size"]
        if not isfinite(size) or not 0.1 <= size <= 2000:
            continue
        space = min(0.36 * size, max(0.2 * size, span["spacewidth"]))
        text = ""
        start = end = baseline = 0
        origin = (0, 0)
        for code, _, (x, y), bbox in span["chars"]:
            rect = pdf.Rect(bbox)
            if not selection.contains(pdf.Point((rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2)):
                continue
            advance = x * dx + y * dy
            line = y * dx - x * dy
            gap = advance - end
            if text and (abs(line - baseline) > size * 0.22 or gap > space * 3 or gap < -size * 0.6):
                if text.strip():
                    yield span["seqno"], "label", (span, text.rstrip(), origin, end - start)
                text = ""
            char = chr(code) if 32 <= code <= 0x10FFFF else " "
            if not text:
                if char.isspace():
                    continue
                start, baseline, origin = advance, line, (x, y)
            elif gap > 0.55 * space and not text.endswith(" ") and not char.isspace():
                text += " "
            text += char
            end = advance + abs(dx) * rect.width + abs(dy) * rect.height
        if text.strip():
            yield span["seqno"], "label", (span, text.rstrip(), origin, end - start)


class _ImageClips(mupdf.FzDevice2):
    """Collect paint-time clips and sample gradients independently of adjacent objects."""

    def __init__(self, selection):
        super().__init__()
        self.use_virtual_fill_image()
        self.use_virtual_fill_shade()
        self.use_virtual_begin_tile()
        self.use_virtual_end_tile()
        self.selection = selection
        self.clips = []
        self.shades = []
        self.tile_depth = 0

    def begin_tile(self, ctx, *args):
        self.tile_depth += 1
        return 0

    def end_tile(self, ctx):
        self.tile_depth -= 1

    def fill_image(self, ctx, image, ctm, alpha, color_params):
        r = self.fz_device_current_scissor()
        self.clips.append((pdf.Rect(r.x0, r.y0, r.x1, r.y1), self.tile_depth > 0))

    def fill_shade(self, ctx, shade, ctm, alpha, params):
        r = self.fz_device_current_scissor()
        clip = pdf.Rect(r.x0, r.y0, r.x1, r.y1)
        visible = clip & self.selection
        self.shades.append(None)
        if visible.is_empty or self.tile_depth or alpha <= 0:
            return
        # Render only this paint into a small RGB probe. Reading the page
        # would mix in later text, outlines or inner layers of the same icon.
        pix = pdf.Pixmap(pdf.csRGB, pdf.IRect(0, 0, 32, 32), 1)
        pix.clear_with()
        matrix = visible.torect(pdf.Rect(pix.irect))
        device = mupdf.fz_new_draw_device(mupdf.FzMatrix(*matrix), pix.this)
        try:
            mupdf.ll_fz_fill_shade(device.m_internal, shade, ctm, alpha, params)
        finally:
            mupdf.fz_close_device(device)
        colors = np.frombuffer(pix.samples, np.uint8).reshape(32, 32, 4)
        self.shades[-1] = (clip, colors, shade.type)


def _rect_key(rect):
    return tuple(round(v, 2) for v in rect)


def _gradient_layers(paints, shades, drawings, selection):
    if not shades:
        return
    outlines = {}
    for op in drawings:
        if op["type"] == "clip" and op.get("items"):
            outlines[_rect_key(op["scissor"])] = op["items"]
    orders = [i for i, (kind, _) in enumerate(paints) if kind == "fill-shade"]
    for order, shade in zip(orders, shades, strict=True):
        if shade is None:
            continue
        clip, colors, kind = shade
        items = outlines.get(_rect_key(clip))
        if not items:
            continue
        rect = clip & selection
        if kind != 2 or colors[:, :, 3].min() < 254:
            continue
        rgb = colors[:, :, :3].astype(float)
        horizontal = rgb.mean(axis=0)
        vertical = rgb.mean(axis=1)
        along_x = np.ptp(horizontal, axis=0).max() >= np.ptp(vertical, axis=0).max()
        ramp = horizontal if along_x else vertical
        if np.abs(rgb - (horizontal if along_x else vertical[:, None])).max() > 5:
            continue
        start, end = (RGBColor(*np.rint(row).astype(int).tolist()) for row in (ramp[0], ramp[-1]))
        op = {
            "items": items,
            "gradient": (0 if along_x else 270, start, end),
            "rect": rect,
            "closePath": True,
        }
        yield order, "path", (op, rect, 1)


def _tile_pattern(image):
    """Distinguish checkerboards from diagonal hatches and regular dot screens."""
    if max(image.size) > 128 or min(image.size) < 3:
        return None
    palette = image.getcolors(2)
    if not palette or len(palette) != 2 or any(color[3] != 255 for _, color in palette):
        return None
    fg, bg = sorted((color[:3] for _, color in palette), key=sum)
    pixels = np.asarray(image)[:, :, :3]
    mask = np.all(pixels == fg, axis=2)
    h, w = mask.shape
    if (
        h == w
        and h % 2 == 0
        and np.array_equal(mask, mask[:1, :] ^ mask[:, :1] ^ mask[0, 0])
        and np.array_equal(mask, ~np.roll(mask, w // 2, axis=1))
        and np.array_equal(mask, ~np.roll(mask, h // 2, axis=0))
        and np.count_nonzero(mask[0] != np.roll(mask[0], 1)) == 2
        and np.count_nonzero(mask[:, 0] != np.roll(mask[:, 0], 1)) == 2
    ):
        pattern = MSO_PATTERN_TYPE.LARGE_CHECKER_BOARD
    elif np.array_equal(mask, np.roll(mask, (1, 1), axis=(0, 1))) or np.array_equal(
        mask, np.roll(mask, (2, 2), axis=(0, 1))
    ):
        pattern = MSO_PATTERN_TYPE.DOWNWARD_DIAGONAL
    elif np.array_equal(mask, np.roll(mask, (2, -2), axis=(0, 1))):
        pattern = MSO_PATTERN_TYPE.UPWARD_DIAGONAL
    else:
        levels = (5, 10, 20, 25, 30, 50, 60, 70, 75, 80, 90)
        level = min(levels, key=lambda n: abs(n - 100 * mask.mean()))
        pattern = MSO_PATTERN_TYPE[f"PERCENT_{level}"]
    return pattern, RGBColor(*fg), RGBColor(*bg)


def _texture_cells(mask, tile, area, pattern):
    """Reconstruct the tile phase and spacing in PDF coordinates."""
    w, h = tile.width, tile.height
    x, y = tile.x0, tile.y0
    left, right = (area.x0 - x) / w, (area.x1 - x) / w
    top, bottom = (area.y0 - y) / h, (area.y1 - y) / h
    starts = np.flatnonzero(mask[0] & ~np.roll(mask[0], 1))
    if len(starts) != 1:
        return
    start = int(starts[0]) / mask.shape[1]
    if pattern == MSO_PATTERN_TYPE.LARGE_CHECKER_BOARD:
        col = mask[:, starts[0]]
        offset = int(np.flatnonzero(col & ~np.roll(col, 1))[0]) / len(col)
        for j in range(floor(2 * (top - offset)), ceil(2 * (bottom - offset))):
            t = y + (offset + j / 2) * h
            phase = start + (j % 2) / 2
            for i in range(floor(left - phase), ceil(right - phase)):
                l = x + (phase + i) * w
                yield box(l, t, l + w / 2, t + h / 2)
    elif pattern in (MSO_PATTERN_TYPE.UPWARD_DIAGONAL, MSO_PATTERN_TYPE.DOWNWARD_DIAGONAL):
        sign = 1 if pattern == MSO_PATTERN_TYPE.UPWARD_DIAGONAL else -1
        change = np.flatnonzero((mask != mask[0]).any(axis=1))
        if not len(change):
            return
        start += sign * int(change[0]) / (2 * len(mask))
        width = float(mask[0].mean()) * w
        lo, hi = sorted((sign * top, sign * bottom))
        for i in range(floor(left + lo - start), ceil(right + hi - start)):
            a = x + (start + i - sign * top) * w
            b = x + (start + i - sign * bottom) * w
            yield Polygon([(a, area.y0), (a + width, area.y0), (b + width, area.y1), (b, area.y1)])


def _tile_outlines(drawings, tiled_orders):
    """A PDF can restore a parent clip between a tiled fill and its stroke."""
    clips = []
    for op in drawings:
        if op["type"] == "clip":
            clips.append(op)
            continue
        if op["type"] == "s" and op["seqno"] - 1 in tiled_orders:
            for clip in reversed(clips):
                if clip.get("items") == op["items"]:
                    yield op["seqno"] - 1, op
                    break
        clips.clear()


def _tiled_faces(drawings, tiled_orders):
    """Resolve consecutive patterned faces painted before a shared outline."""
    for i, stroke in enumerate(drawings):
        if stroke["type"] != "s":
            continue
        end = stroke["seqno"]
        start = end
        while start - 1 in tiled_orders:
            start -= 1
        count = end - start
        if count < 2 or count > i:
            continue
        faces = drawings[i - count : i]
        bounds = pdf.Rect()
        for face in faces:
            if face["type"] != "clip" or face["level"] != stroke["level"] or not face.get("items"):
                break
            bounds |= pdf.Rect(face["scissor"])
        else:
            if _rect_key(bounds) == _rect_key(stroke["rect"]):
                yield from zip(range(start, end), faces)


def _pictures(page, selection, drawings, patterns):
    # get_cdrawings() omits the image paint and clip-pop events. Replaying the
    # page through a non-rendering device keeps even consecutive tiny crops
    # distinct when a paper reuses the same image at the same coordinates.
    paints = page.get_bboxlog()
    images = [(i, rect) for i, (kind, rect) in enumerate(paints) if kind == "fill-image"]
    if not images and not any(kind == "fill-shade" for kind, _ in paints):
        return
    device = _ImageClips(selection)
    try:
        # Match get_bboxlog() and text blocks in unrotated page coordinates.
        transform = mupdf.FzMatrix(*page.derotation_matrix)
        mupdf.fz_run_page(page.this, device, transform, mupdf.FzCookie())
    finally:
        mupdf.fz_close_device(device)
    yield from _gradient_layers(paints, device.shades, drawings, selection)
    if not images:
        return
    positions = defaultdict(deque)
    tiled_orders = set()
    for (order, rect), placement in zip(images, device.clips, strict=True):
        positions[_rect_key(rect)].append((order, *placement))
        if placement[1]:
            tiled_orders.add(order)
    faces = dict(_tiled_faces(drawings, tiled_orders))
    tiles = dict(_tile_outlines(drawings, tiled_orders))
    # Include source images extending beyond the page. The intersection below
    # limits each occurrence to its PDF clip and the user's selected region.
    blocks = page.get_text("dict", flags=pdf.TEXT_PRESERVE_IMAGES, clip=pdf.INFINITE_RECT())["blocks"]
    for obj in blocks:
        if obj["type"] != 1:
            continue
        rect = pdf.Rect(obj["bbox"])
        placements = positions[_rect_key(rect)]
        if not placements:
            # MuPDF also returns low-resolution previews of gradient fills.
            continue
        order, clip, tiled = placements.popleft()
        if tiled:
            face = faces.get(order)
            outline = tiles.get(order)
            if face is None and outline is None:
                continue
            region = pdf.Rect(face["scissor"] if face else outline["rect"]) & selection
            if region.is_empty:
                continue
            with Image.open(BytesIO(obj["image"])) as tile:
                if max(tile.size) > 128:
                    continue
                rgba = tile.convert("RGBA")
                pattern = _tile_pattern(rgba)
            if pattern and face:
                op = {"items": face["items"], "rect": region, "pattern": pattern}
                yield order, "path", (op, region, 1)
            elif pattern:
                props = {"pattern": pattern}
                a, b, c, d, _, _ = obj["transform"]
                # Native pattern presets have a fixed pitch. Trace only large,
                # simple repeats and keep the work per shape bounded.
                if (
                    a > 0
                    and d > 0
                    and b == c == 0
                    and min(a, d) * 960 / max(selection.width, selection.height) >= 8
                    and (2 + region.width / a) * (2 + region.height / d) <= 512
                    and pattern[0]
                    in (
                        MSO_PATTERN_TYPE.LARGE_CHECKER_BOARD,
                        MSO_PATTERN_TYPE.UPWARD_DIAGONAL,
                        MSO_PATTERN_TYPE.DOWNWARD_DIAGONAL,
                    )
                ):
                    props["texture"] = (np.all(np.asarray(rgba)[:, :, :3] == pattern[1], axis=2), rect)
                patterns[outline["seqno"]] = props
            continue
        visible = rect & clip & selection
        if visible.is_empty:
            continue
        image = Image.open(BytesIO(obj["image"])).convert("RGBA")
        if obj.get("mask"):
            mask = Image.open(BytesIO(obj["mask"])).convert("L").resize(image.size)
            image.putalpha(mask)
        a, b, c, d, _, _ = obj["transform"]
        if abs(b) > abs(a):
            image = image.transpose(Image.Transpose.TRANSPOSE)
            a, d = c, b
        if a < 0:
            image = image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        if d < 0:
            image = image.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        yield order, "picture", (image, rect, visible)


def _is_prism_outline(layers, i):
    """Match three quadrilateral faces against all nine edges of their wireframe."""
    order, kind, data = layers[i]
    if i < 3 or kind != "path":
        return False
    outline = data[0]
    if outline.get("type") != "s" or len(outline["items"]) != 9:
        return False
    edges = [line[1:] for line in outline["items"] if line[0] == "l"]
    if len(edges) != 9:
        return False
    hits = [0] * 9
    for j in range(i - 3, i):
        seq, name, args = layers[j]
        if name != "path" or seq != order + j - i:
            return False
        face = args[0]
        if face.get("type") != "f" and "pattern" not in face:
            return False
        paths = list(_contours(face["items"]))
        if len(paths) != 1 or len(paths[0]) != 5:
            return False
        # The same edge can be traversed in either direction. Allow a
        # small rounding error between separately emitted PDF paths.
        for a, b in pairwise(paths[0]):
            for k, (u, v) in enumerate(edges):
                if (dist(a, u) < 0.02 and dist(b, v) < 0.02) or (dist(a, v) < 0.02 and dist(b, u) < 0.02):
                    hits[k] += 1
                    break
    return hits.count(1) == 6 and hits.count(2) == 3


class Slide:
    def __init__(self, page, region):
        # Impress applies shadows from the default python-pptx theme even
        # when their inheritance is explicitly disabled on every shape.
        self.deck = Presentation(Path(__file__).with_name("neutral.pptx"))
        self.slide = self.deck.slides[0]
        self.slide.shapes.turbo_add_enabled = True
        self.region = region
        self.matrix = page.rotation_matrix
        self.matrix_angle = page.rotation
        self.scale = 960 / max(region.width, region.height)
        self.deck.slide_width = self.length(region.width)
        self.deck.slide_height = self.length(region.height)

    def length(self, value):
        return Pt(value * self.scale)

    def point(self, xy):
        p = pdf.Point(xy) * self.matrix
        return self.length(p.x - self.region.x0), self.length(p.y - self.region.y0)

    def overlay(self, op, clip, color, width=0):
        """Use independent alpha layers where python-pptx has no transparency setter."""
        pad = width / 2
        rect = (pdf.Rect(op["rect"]) + (-pad, -pad, pad, pad)) & clip
        if rect.is_empty:
            return
        if not width and len(op["items"]) == 1 and op["items"][0][0] == "re":
            image = Image.new("RGBA", (2, 2), color)
        else:
            # Supersample the isolated face, never the underlying page.
            scale = min(self.scale * 8, 2048 / max(rect.width, rect.height))
            w, h = max(2, ceil(scale * rect.width)), max(2, ceil(scale * rect.height))
            image = Image.new("RGBA", (w, h))
            draw = ImageDraw.Draw(image)
            for contour in _contours(op["items"]):
                points = [
                    ((x - rect.x0) * w / rect.width, (y - rect.y0) * h / rect.height) for x, y in contour
                ]
                if width:
                    draw.line(points, fill=color, width=max(1, round(width * scale)))
                else:
                    draw.polygon(points, fill=color)
            image = image.resize((w // 2, h // 2), Image.Resampling.LANCZOS)
        return self.picture(image, rect, rect)

    def texture(self, op, clip, alpha):
        """Group the background, clipped pattern and outline independently of text."""
        paths = list(_contours(op["items"]))
        if len(paths) != 1 or not 3 <= len(paths[0]) <= 32:
            return
        boundary = Polygon(paths[0])
        if not boundary.is_valid:
            return
        kind, fg, bg = op["pattern"]
        mask, origin = op["texture"]
        area = pdf.Rect(op["rect"]) & clip
        if area.is_empty:
            return
        boundary = boundary.intersection(box(*area))
        parts = []
        for cell in _texture_cells(mask, origin, area, kind):
            for part in get_parts(cell.intersection(boundary)):
                if part.geom_type == "Polygon" and part.area > 1e-6:
                    parts.append([self.point(p) for p in part.exterior.coords])
        if not parts:
            return
        base = {k: v for k, v in op.items() if k not in ("pattern", "texture")}
        background = self.path({**base, "fill": tuple(v / 255 for v in bg), "color": None}, clip, alpha)
        foreground = self.freeform(parts, True)
        foreground.fill.solid()
        foreground.fill.fore_color.rgb = fg
        foreground.line.fill.background()
        foreground.shadow.inherit = False
        outline = self.path(base, clip, alpha)
        group = self.slide.shapes.add_group_shape(
            [s for s in (background, foreground, outline) if s is not None]
        )
        self.slide.shapes.turbo_add_enabled = False
        return group

    def freeform(self, parts, close):
        path = self.slide.shapes.build_freeform(*parts[0][0])
        for index, part in enumerate(parts):
            if index:
                path.move_to(*part[0])
            path.add_line_segments(part[1:], close=close)
        shape = path.convert_to_shape()
        # Freeforms and groups allocate their own IDs.
        self.slide.shapes.turbo_add_enabled = False
        return shape

    def path(self, op, clip, alpha, prism=False):
        if "texture" in op and not prism:
            group = self.texture(op, clip, alpha)
            if group is not None:
                return group
        fill = op.get("fill") if op.get("fill_opacity", 1) > 0 else None
        stroke = op.get("color") if op.get("stroke_opacity", 1) > 0 else None
        has_fill = fill is not None or "gradient" in op or "pattern" in op
        if not has_fill and stroke is None:
            return
        opacity = alpha * op.get("fill_opacity", 1) if fill is not None else 1
        if (
            0 < opacity < 1
            and stroke is None
            and (prism or (len(op["items"]) == 1 and op["items"][0][0] == "re"))
        ):
            return self.overlay(op, clip, (*_rgb(fill), round(255 * opacity)))
        if prism and stroke is not None and not has_fill:
            opacity = alpha * op["stroke_opacity"]
            if 0 < opacity < 1 and not _dash_style(op.get("dashes"), op.get("width")):
                return self.overlay(
                    op, clip, (*_rgb(stroke), round(255 * opacity)), op.get("width") or 0.25
                )
        parts = []
        contours = _filled_contours(op) if fill is not None and stroke is None else _contours(op["items"])
        for contour in contours:
            for part in _intersect(contour, clip, has_fill):
                parts.append([self.point(xy) for xy in part])
        if not parts:
            return
        points = parts[0]
        if len(parts) == 1 and len(points) == 2 and stroke is not None and not has_fill:
            shape = self.slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, *points[0], *points[1])
        elif len(parts) == 1 and len(op["items"]) == 1 and op["items"][0][0] == "re" and len(points) == 5:
            xx, yy = zip(*points)
            shape = self.slide.shapes.add_shape(
                MSO_SHAPE.RECTANGLE, min(xx), min(yy), max(xx) - min(xx), max(yy) - min(yy)
            )
        else:
            shape = self.freeform(parts, bool(has_fill or op.get("closePath")))
        shape.shadow.inherit = False
        if op.get("gradient"):
            angle, start, end = op["gradient"]
            shape.fill.gradient()
            shape.fill.gradient_angle = (angle - self.matrix_angle) % 360
            shape.fill.gradient_stops[0].color.rgb = start
            shape.fill.gradient_stops[-1].color.rgb = end
        elif op.get("pattern"):
            pattern, foreground, background = op["pattern"]
            shape.fill.patterned()
            shape.fill.pattern = pattern
            shape.fill.fore_color.rgb = foreground
            shape.fill.back_color.rgb = background
        elif fill is None:
            if hasattr(shape, "fill"):
                shape.fill.background()
        else:
            shape.fill.solid()
            shape.fill.fore_color.rgb = _rgb(fill, alpha * op.get("fill_opacity", 1))
        if stroke is None:
            shape.line.fill.background()
        else:
            shape.line.color.rgb = _rgb(stroke, alpha * op.get("stroke_opacity", 1))
            shape.line.width = max(Pt(0.1), self.length(op.get("width") or 0.25))
            dash = _dash_style(op.get("dashes"), op.get("width"))
            if dash is not None:
                shape.line.dash_style = dash
        return shape

    def paint(self, layers):
        """Group prism faces and nested gradient contours in paint order."""
        stack = []
        previous = None

        def finish_group():
            if len(stack) > 1:
                shapes = self.slide.shapes
                shapes.add_group_shape(stack)
                shapes.turbo_add_enabled = False
            stack.clear()

        if not isinstance(layers, list):
            layers = list(layers)
        end = -1
        for index, (order, kind, data) in enumerate(layers):
            if index > end and index + 3 < len(layers) and _is_prism_outline(layers, index + 3):
                finish_group()
                end = index + 3
            if index <= end:
                shape = self.path(*data, prism=True)
                if shape is not None:
                    stack.append(shape)
                if index == end:
                    finish_group()
                continue
            op = data[0] if kind == "path" else {}
            curved = "gradient" in op and any(part[0] == "c" for part in op["items"])
            if stack and not (
                curved
                and order == previous[0] + 1
                and previous[1].contains(op["rect"])
                and previous[1] != op["rect"]
            ):
                finish_group()
            if not self.slide.shapes.turbo_add_enabled and kind != "path":
                self.slide.shapes.turbo_add_enabled = True
            if kind == "path":
                shape = self.path(*data)
                if curved and shape is not None:
                    stack.append(shape)
                    previous = order, op["rect"]
            elif kind == "label":
                self.label(*data)
            else:
                self.picture(*data)
        finish_group()

    def label(self, span, text, origin, width):
        dx, dy = span["dir"]
        direction = atan2(dy, dx)
        angle = degrees(direction) + self.matrix_angle
        size = self.length(span["size"])
        x, y = self.point(origin)
        u, v = np.cos(np.radians(angle)), np.sin(np.radians(angle))
        width = max(size * 0.35, self.length(width))
        x += width * 0.5 * u + 0.35 * size * v
        y += width * 0.5 * v - 0.35 * size * u
        # A no-wrap frame centered on the baseline tolerates font substitution.
        w, h = int(width + size * 0.22), int(size * 1.24)
        shape = self.slide.shapes.add_textbox(int(x - w / 2), int(y - h / 2), w, h)
        shape.rotation = angle
        frame = shape.text_frame
        frame.auto_size = MSO_AUTO_SIZE.NONE
        frame.word_wrap = False
        frame.margin_left = frame.margin_top = frame.margin_bottom = frame.margin_right = 0
        frame.vertical_anchor = MSO_ANCHOR.MIDDLE
        p = frame.paragraphs[0]
        p.alignment = PP_ALIGN.CENTER
        p.space_after = p.space_before = Pt(0)
        run = p.add_run()
        run.text = text
        font = span["font"].split("+")[-1]
        family = re.sub(r"[-,].*$|MT$", "", font)
        if family.startswith(("NimbusRom", "Times", "CMR", "CMMI", "CMSY")):
            family = "Times New Roman"
        elif family.startswith(("Arial", "Helvetica", "NimbusSan", "CMSS")):
            family = "Arial"
        run.font.name = family
        run.font.size = min(Pt(4000), max(Pt(1), size))
        run.font.bold = bool(span["flags"] & 16) or "bold" in font.lower()
        run.font.italic = bool(span["flags"] & 2) or font.startswith("CMMI")
        run.font.color.rgb = _rgb(span["color"], span["opacity"])

    def picture(self, image, rect, visible):
        if visible.is_empty:
            return
        scale = pdf.Matrix(image.width / rect.width, image.height / rect.height)
        local = (visible + (-rect.x0, -rect.y0, -rect.x0, -rect.y0)) * scale
        image = image.crop(tuple(local.irect))
        if self.matrix_angle:
            image = image.rotate(-self.matrix_angle, expand=True)
        buffer = BytesIO()
        image.save(buffer, format="PNG")
        shape = visible * self.matrix
        return self.slide.shapes.add_picture(
            buffer,
            self.length(shape.x0 - self.region.x0),
            self.length(shape.y0 - self.region.y0),
            self.length(shape.width),
            self.length(shape.height),
        )


def build(page, bounds, pptx):
    check_bounds(bounds)
    region = pdf.Rect(*(n * size for n, size in zip(bounds, (page.rect.width, page.rect.height) * 2)))
    if min(region.width, region.height) < max(6, 0.075 * max(region.width, region.height)):
        raise Invalid("bounds")
    if max(region.width, region.height) > 2400 or region.width * region.height > 2000000:
        raise Invalid("too_large")
    selection = region * page.derotation_matrix
    slide = Slide(page, region)
    drawings = page.get_cdrawings(extended=True)
    patterns = {}
    layers = list(_pictures(page, selection, drawings, patterns))
    layers.extend(_vectors(drawings, selection, patterns))
    layers.extend(_texts(page, selection))
    layers.sort(key=lambda item: item[0])
    if len(layers) > 15000:
        raise Invalid("too_large")
    if not layers:
        raise Invalid("empty")
    slide.paint(layers)
    if not len(slide.slide.shapes):
        raise Invalid("empty")
    slide.deck.save(pptx)
    if all(kind == "picture" for _, kind, _ in layers):
        return "pictures"
    return "heatmap" if any(kind == "grid" for _, kind, _ in layers) else "done"


def render(pptx, soffice):
    """Render the actual PowerPoint file in a fresh, isolated office profile."""
    with TemporaryDirectory(dir=pptx.parent) as folder:
        root = Path(folder)
        subprocess.run(
            [
                soffice,
                "-env:UserInstallation=" + (root / "profile").as_uri(),
                "--headless",
                "--norestore",
                "--convert-to",
                "pdf",
                "--outdir",
                str(root),
                str(pptx),
            ],
            check=True,
            timeout=120,
            stdout=subprocess.DEVNULL,
        )
        with PDF_LOCK, pdf.open(root / (pptx.stem + ".pdf")) as doc:
            return page_image(doc[0])
