"""One-click gallery exports share FigureSlide's bounded queue and private documents."""

import logging
from pathlib import Path
import secrets
import shutil
import subprocess
import time
from xml.etree import ElementTree
from zipfile import ZipFile

from flask import abort, jsonify, request, session

from locate import locate
from heatmaps import MIN_CELLS, compact_crop
from sources import PDF_LIMIT, download, preprint

LOG = logging.getLogger(__name__)
MIN_SCORE = .85


class Unavailable(Exception):
    """No source could be verified against this card."""


def _pictures_only(path):
    with ZipFile(path) as slides:
        root = ElementTree.fromstring(slides.read("ppt/slides/slide1.xml"))
    return root.find(".//{*}pic") is not None and not any(
        root.find(".//{*}" + tag) is not None for tag in ("sp", "cxnSp", "graphicFrame")
    )


def _compact_if_dense(doc, bounds):
    """Keep the paper unchanged. Only replace the job's disposable input."""
    import pymupdf as pdf
    from web_app.pdf import crop, PDF_LOCK

    source = doc.path / "input.pdf"
    region = doc.path / "region.pdf"
    reduced = doc.path / "reduced.pdf"
    with PDF_LOCK:
        with pdf.open(source) as paper:
            if len(paper[doc.page - 1].get_bboxlog()) < MIN_CELLS:
                return False
        doc.state = "cropping"
        crop(source, region, doc.page - 1, bounds)
        if not compact_crop(region, reduced):
            return False
    reduced.replace(source)
    return True


def install_cards(app, gallery, catalog, library=None):
    from web_app import jobs as runner
    from web_app.pdf import inspect_pdf, PDF_LOCK

    jobs = app.extensions["jobs"]

    class Card(runner.Document):
        pictures_only = False
        compacted = False

        @property
        def busy(self):
            return self.state in {"fetching", "locating"} or super().busy

    def prepare(doc, ref):
        """Prefer an operator's local paper, then its publisher, then an exact-title preprint."""
        source = doc.path / "input.pdf"
        image = gallery / ref["image"]
        found = False
        if library:
            folder = library / ref["id"]
            paths = [library / (ref["id"] + ".pdf")]
            if folder.is_dir():
                paths.extend(sorted(folder.glob("*.pdf"))[:5])
        else:
            paths = []
        for candidate in [*paths, "publisher", "preprint"]:
            try:
                doc.state = "fetching"
                if isinstance(candidate, Path):
                    if not candidate.is_file() or candidate.stat().st_size > PDF_LIMIT:
                        continue
                    shutil.copyfile(candidate, source)
                else:
                    if candidate == "preprint" and ref["pdf"].startswith("https://arxiv.org/"):
                        continue
                    url = ref["pdf"] if candidate == "publisher" else preprint(ref["title"])
                    if not url:
                        continue
                    download(url, source)
                doc.state = "locating"
                inspect_pdf(source)
                found = True
                with PDF_LOCK:
                    score, page, bbox = locate(source, image)
                if score >= MIN_SCORE:
                    doc.page = page
                    return bbox
            except (OSError, ValueError, RuntimeError, KeyError, TypeError) as exc:
                LOG.info("Paper source unavailable for %s (%s)", ref["id"], type(exc).__name__)
        raise Unavailable("no_match" if found else "no_pdf")

    def export(doc, ref):
        error = ""
        try:
            bounds = prepare(doc, ref)
            doc.compacted = _compact_if_dense(doc, bounds)
            if doc.compacted:
                runner.convert(doc, 0, [0, 0, 1, 1])
            else:
                runner.convert(doc, doc.page - 1, bounds)
            doc.pictures_only = _pictures_only(doc.path / doc.job / "final.pptx")
        except Unavailable as exc:
            error = str(exc)
        except subprocess.TimeoutExpired:
            error = "timeout"
        except Exception:
            LOG.exception("Gallery conversion failed for %s", ref["id"])
            error = "conversion"
        finally:
            # A card export keeps only its result. The full paper is not shared.
            try:
                for filename in ("input.pdf", "region.pdf", "reduced.pdf"):
                    (doc.path / filename).unlink(missing_ok=True)
            except OSError:
                LOG.warning("Paper queued for expiry instead of immediate cleanup")
            with doc.lock:
                doc.error, doc.seen = error, time.time()
                doc.pages = 0
                doc.state = "error" if error else "done"
            jobs.slots.release()

    @app.after_request
    def card_info(response):
        if request.endpoint == "status" and response.status_code == 200:
            with jobs.lock:
                doc = jobs.documents.get(request.view_args["key"])
                if isinstance(doc, Card) and doc.state == "done":
                    if doc.pictures_only:
                        response.headers["X-Card-Result"] = "pictures"
                    elif doc.compacted:
                        response.headers["X-Card-Result"] = "heatmap"
        return response

    @app.post("/api/cards/<figure>")
    def start_export(figure):
        ref = catalog.get(figure)
        if not ref:
            abort(404)
        owner = session.setdefault("owner", secrets.token_hex(24))
        with jobs.lock:
            for key, doc in jobs.documents.items():
                if (isinstance(doc, Card) and doc.owner == owner and doc.name == figure + ".pdf"
                        and (doc.busy or doc.state == "done")):
                    doc.seen = time.time()
                    return jsonify(id=key, job=doc.job), 202
            if not jobs.slots.acquire(blocking=False):
                abort(409)
            key = secrets.token_hex(20)
            folder = jobs.root / ("doc_" + key)
            try:
                folder.mkdir(mode=0o700)
                (folder / ".figureslide").touch()
                doc = Card(folder, owner, 0, figure + ".pdf", state="queued", job=secrets.token_hex(12))
                jobs.documents[key] = doc
                jobs.pool.submit(export, doc, ref)
            except Exception:
                jobs.slots.release()
                jobs.documents.pop(key, None)
                shutil.rmtree(folder, ignore_errors=True)
                raise
        return jsonify(id=key, job=doc.job), 202
