"""Translate a displayed PDF selection into one slide using public Python APIs."""

import re
import subprocess
from collections import defaultdict, deque
from io import BytesIO
from itertools import groupby, pairwise
from math import atan2, ceil, degrees, dist, isfinite
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import RLock

import numpy as np
import pymupdf as pdf
from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.dml import MSO_LINE_DASH_STYLE
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.util import Pt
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
                yield [(x, y), (r, y), (r, b), (x, b), (x, y)]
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


def _vectors(drawings, selection):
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


def _image_windows(drawings, positions):
    """Find nested image clips between adjacent vector paint operations."""
    windows = {}
    previous = -1
    clips = []
    for op in drawings:
        if op["type"] == "clip":
            clips.append(pdf.Rect(op["scissor"]))
        if "seqno" not in op:
            continue
        if clips and op["seqno"] > previous + 1:
            for order in positions:
                if previous < order < op["seqno"]:
                    windows[order] = clips
        previous = op["seqno"] + int(op["type"] == "fs")
        clips = []
    return windows


def _pictures(page, selection, drawings):
    positions = defaultdict(deque)
    for order, (kind, bounds) in enumerate(page.get_bboxlog()):
        if kind == "fill-image":
            positions[tuple(round(v, 2) for v in bounds)].append(order)
    if not positions:
        return
    windows = _image_windows(drawings, [seq for items in positions.values() for seq in items])
    blocks = page.get_text("dict", flags=pdf.TEXT_PRESERVE_IMAGES)["blocks"]
    for obj in blocks:
        if obj["type"] != 1:
            continue
        rect = pdf.Rect(obj["bbox"])
        visible = rect & selection
        orders = positions[tuple(round(v, 2) for v in rect)]
        order = orders.popleft() if orders else -1
        # A PDF often draws the entire source photo behind a smaller frame.
        # A repeated scissor inside its extent is stronger evidence than a
        # single neighbouring clip, which could belong to the next path.
        clips = windows.get(order, [])
        for a, b in pairwise(clips):
            if (
                not a.is_empty
                and a in rect
                and max(abs(x - y) for x, y in zip(a, b)) < 0.02
                and a.width > rect.width * 0.1
                and a.height > rect.height * 0.1
            ):
                visible &= a
                break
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


class Slide:
    def __init__(self, page, region):
        self.deck = Presentation()
        self.slide = self.deck.slides.add_slide(self.deck.slide_layouts[6])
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

    def path(self, op, clip, alpha):
        fill = op.get("fill") if op.get("fill_opacity", 1) > 0 else None
        stroke = op.get("color") if op.get("stroke_opacity", 1) > 0 else None
        if fill is None and stroke is None:
            return
        parts = []
        for contour in _contours(op["items"]):
            for part in _intersect(contour, clip, fill is not None):
                parts.append([self.point(xy) for xy in part])
        if not parts:
            return
        points = parts[0]
        if len(parts) == 1 and len(points) == 2 and stroke is not None and fill is None:
            shape = self.slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, *points[0], *points[1])
        elif len(parts) == 1 and len(op["items"]) == 1 and op["items"][0][0] == "re" and len(points) == 5:
            xx, yy = zip(*points)
            shape = self.slide.shapes.add_shape(
                MSO_SHAPE.RECTANGLE, min(xx), min(yy), max(xx) - min(xx), max(yy) - min(yy)
            )
        else:
            path = self.slide.shapes.build_freeform(*points[0])
            for index, part in enumerate(parts):
                if index:
                    path.move_to(*part[0])
                path.add_line_segments(part[1:], close=bool(fill is not None or op.get("closePath")))
            shape = path.convert_to_shape()
        shape.shadow.inherit = False
        if fill is None:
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
            dash = op.get("dashes") or ""
            if re.search(r"\[\s*\d", dash):
                shape.line.dash_style = MSO_LINE_DASH_STYLE.DASH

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
        self.slide.shapes.add_picture(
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
    layers = sorted(
        [*_vectors(drawings, selection), *_pictures(page, selection, drawings), *_texts(page, selection)],
        key=lambda item: item[0],
    )
    if len(layers) > 15000:
        raise Invalid("too_large")
    if not layers:
        raise Invalid("empty")
    for _, kind, data in layers:
        if kind == "path":
            slide.path(*data)
        elif kind == "label":
            slide.label(*data)
        else:
            slide.picture(*data)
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
