"""Local gallery server with private PDF selection and one-click PPTX export."""

import argparse
import json
import logging
import re
import secrets
import shutil
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from http.client import HTTPException
from pathlib import Path
from threading import BoundedSemaphore, Event, RLock, Thread
from urllib.parse import urlsplit

from locate import locate  # isort: skip  # Load OpenCV before MuPDF.

import export
import pymupdf as pdf
from export import PDF_LOCK
from flask import (
    Flask,
    abort,
    jsonify,
    render_template,
    request,
    send_file,
    send_from_directory,
    session,
)
from sources import PDF_LIMIT, download, preprint

ROOT = Path(__file__).resolve().parents[2]
PREFIX = "/pdf-region"
LOG = logging.getLogger(__name__)
MIN_SCORE = 0.85
IDLE_SECONDS = 3600


def catalog():
    refs = {}
    for item in json.loads((ROOT / "data/figures.json").read_text(encoding="utf-8")):
        key = item["id"]
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", key):
            continue
        link = item.get("pdf_source") or item.get("paper") or ""
        refs[key] = dict(item, link=link if urlsplit(link).scheme == "https" else "")
    return refs


def example(path):
    """A small original vector diagram for offline testing."""
    with pdf.open() as doc:
        page = doc.new_page(width=600, height=440)
        page.insert_text((45, 64), "A three-step workflow", fontsize=22)
        for i, label in enumerate(("Input", "Encoder", "Output")):
            left = 54 + i * 180
            page.draw_rect((left, 163, left + 132, 232), color=(0.22, 0.23, 0.64), fill=(0.9, 0.93, 1))
            page.insert_textbox((left, 187, left + 132, 226), label, fontsize=16, align=1)
            if i < 2:
                page.draw_line((left + 132, 198), (left + 180, 198), width=1.5)
        doc.new_page(width=600, height=440).insert_text((45, 58), "A second page", fontsize=20)
        doc.save(path)
    return [0.07, 0.32, 0.93, 0.58]


@dataclass
class Task:
    folder: Path
    owner: str
    name: str
    card: str = ""
    pages: int = 0
    page: int = 0
    job: str = ""
    state: str = "ready"
    error: str = ""
    result: str = ""
    preview: bool = False
    touched: float = field(default_factory=time.time)

    @property
    def busy(self):
        return self.state not in ("ready", "done", "error")

    @property
    def source(self):
        return self.folder / "source.pdf"


def find_region(task, ref, library):
    """Use local candidates first, then the publisher and an exact-title preprint."""
    candidates = []
    if library:
        candidates.append(library / (task.card + ".pdf"))
        candidates.extend(sorted((library / task.card).glob("*.pdf"))[:5])
    candidates.append("publisher")
    if urlsplit(ref.get("pdf_source") or "").hostname != "arxiv.org":
        candidates.append("preprint")
    inspected = False
    for candidate in candidates:
        task.state = "fetching"
        try:
            if isinstance(candidate, Path):
                if not candidate.is_file() or candidate.stat().st_size > PDF_LIMIT:
                    continue
                shutil.copyfile(candidate, task.source)
            else:
                url = ref.get("pdf_source") if candidate == "publisher" else preprint(ref["title"])
                if not url:
                    continue
                download(url, task.source)
            task.state = "locating"
            with PDF_LOCK:
                with export.document(task.source):
                    inspected = True
                score, page, rect = locate(task.source, ROOT / ref["image"])
            if score >= MIN_SCORE:
                task.page = page
                return rect
        except (OSError, HTTPException, RuntimeError, ValueError, KeyError, TypeError) as exc:
            LOG.info("Unavailable paper %s (%s)", task.card, type(exc).__name__)
    raise export.Invalid("no_match" if inspected else "no_pdf")


class Queue:
    """One conversion worker per local server. Completed files belong to one browser."""

    def __init__(self, root, library, soffice):
        self.root, self.library, self.soffice = root, library, soffice
        self.tasks = {}
        self.lock = RLock()
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.capacity = BoundedSemaphore(7)
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)

    def new(self, name, card=""):
        key = secrets.token_hex(20)
        folder = self.root / ("gallery-" + key)
        folder.mkdir(mode=0o700)
        task = Task(folder, session.setdefault("owner", secrets.token_hex(24)), name, card)
        self.tasks[key] = task
        return key, task

    def owned(self, key):
        task = self.tasks.get(key)
        if not task or task.owner != session.get("owner"):
            abort(404)
        task.touched = time.time()
        return task

    def drop(self, key):
        task = self.tasks.pop(key)
        shutil.rmtree(task.folder, ignore_errors=True)

    def sweep(self):
        cutoff = time.time() - IDLE_SECONDS
        with self.lock:
            for key, task in list(self.tasks.items()):
                if not task.busy and task.touched < cutoff:
                    self.drop(key)
            # An interrupted server may have left orphaned temporary directories.
            for path in self.root.glob("gallery-*"):
                key = path.name[8:]
                if (
                    re.fullmatch("[a-f0-9]{40}", key)
                    and key not in self.tasks
                    and not path.is_symlink()
                    and path.stat().st_mtime < cutoff
                ):
                    shutil.rmtree(path, ignore_errors=True)

    def submit(self, task, bounds=None, ref=None, page=0):
        if task.busy or not self.capacity.acquire(blocking=False):
            return False
        task.page = page
        task.job = secrets.token_hex(12)
        task.state, task.error, task.result, task.preview = "queued", "", "", False
        self.pool.submit(self.convert, task, bounds, ref)
        return True

    def convert(self, task, bounds, ref):
        error = ""
        try:
            if ref:
                bounds = find_region(task, ref, self.library)
            task.state = "extracting"
            output = task.folder / "final.pptx"
            with PDF_LOCK, export.document(task.source) as paper:
                task.result = export.build(paper[task.page - 1], bounds, output)
            if not ref and self.soffice:
                task.state = "reconstructing"
                try:
                    (task.folder / "final.png").write_bytes(export.render(output, self.soffice))
                    task.preview = True
                except (OSError, subprocess.SubprocessError, RuntimeError, ValueError):
                    LOG.warning("Office preview unavailable, keeping the PowerPoint file")
        except export.Invalid as exc:
            error = str(exc)
        except subprocess.TimeoutExpired:
            error = "timeout"
        except Exception:
            LOG.exception("PDF export failed")
            error = "conversion"
        finally:
            if task.card:
                try:
                    task.source.unlink(missing_ok=True)
                except OSError:
                    LOG.warning("Temporary input pending expiry")
            with self.lock:
                task.error = error
                task.state = "error" if error else "done"
                task.touched = time.time()
                self.capacity.release()


def create_app(jobs_root, *, library=None, proxy_host=None, soffice=None):
    refs = catalog()
    for directory in (library, jobs_root):
        if directory and directory.resolve().is_relative_to(ROOT):
            raise ValueError("Use a private directory outside the checkout")
    queue = Queue(
        jobs_root.resolve(), library, soffice or shutil.which("soffice") or shutil.which("libreoffice")
    )
    app = Flask(
        __name__, static_folder="ui/static", static_url_path=PREFIX + "/static", template_folder="ui"
    )
    app.config.update(
        SECRET_KEY=secrets.token_bytes(32),
        SESSION_COOKIE_NAME="gallery_export",
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Strict",
        MAX_CONTENT_LENGTH=PDF_LIMIT + 1024 * 1024,
        TRUSTED_HOSTS=["localhost", "127.0.0.1"] + ([proxy_host] if proxy_host else []),
    )
    app.extensions["queue"] = queue

    @app.before_request
    def require_header():
        if request.method in ("POST", "DELETE") and request.headers.get("X-Gallery-Export") != "1":
            abort(403)

    @app.after_request
    def protect(response):
        if request.path.startswith(PREFIX):
            response.headers["Cache-Control"] = "private, no-store"
            response.headers["X-Content-Type-Options"] = "nosniff"
            response.headers["Content-Security-Policy"] = (
                "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
                "object-src 'none'; base-uri 'none'; frame-ancestors 'self'"
            )
        return response

    @app.errorhandler(export.Invalid)
    def invalid(exc):
        return jsonify(error=str(exc)), 400

    @app.get(PREFIX + "/")
    def editor():
        session.setdefault("owner", secrets.token_hex(24))
        return render_template("editor.html", ref=refs.get(request.args.get("figure")))

    @app.get(PREFIX + "/health")
    def health():
        session.setdefault("owner", secrets.token_hex(24))
        return "", 204, {"X-PDF-Region": "1", "X-Card-Export": "1"}

    @app.post(PREFIX + "/api/cards/<figure>")
    def card(figure):
        if figure not in refs:
            abort(404)
        with queue.lock:
            for key, task in queue.tasks.items():
                if task.owner == session.get("owner") and task.card == figure and task.state != "error":
                    task.touched = time.time()
                    return jsonify(id=key, job=task.job), 202
            key, task = queue.new(figure + ".pdf", figure)
            if not queue.submit(task, ref=refs[figure]):
                queue.drop(key)
                return jsonify(error="busy"), 409
            return jsonify(id=key, job=task.job), 202

    @app.post(PREFIX + "/api/docs")
    def upload():
        demo = request.args.get("demo") == "1"
        file = request.files.get("file")
        if not demo and not file:
            abort(400)
        name = "example.pdf" if demo else file.filename.replace("\\", "/").split("/")[-1][:160]
        with queue.lock:
            key, task = queue.new(name)
            try:
                if not demo:
                    file.save(task.source)
                    if task.source.stat().st_size > PDF_LIMIT:
                        abort(413)
                with PDF_LOCK:
                    bounds = example(task.source) if demo else None
                    with export.document(task.source) as doc:
                        task.pages = len(doc)
            except Exception:
                queue.drop(key)
                raise
            return jsonify(id=key, pages=task.pages, name=name, bbox=bounds), 201

    @app.route(PREFIX + "/api/docs/<key>", methods=["GET", "DELETE"])
    def status(key):
        with queue.lock:
            task = queue.owned(key)
            if request.method == "DELETE":
                if task.busy:
                    abort(409)
                queue.drop(key)
                return "", 204
            return jsonify(
                state=task.state,
                job=task.job,
                page=task.page,
                error=task.error,
                preview=task.preview,
                result=task.result,
            )

    @app.get(PREFIX + "/api/docs/<key>/pages/<int:page>")
    def preview(key, page):
        with queue.lock:
            task = queue.owned(key)
            if not 1 <= page <= task.pages:
                abort(400)
            with PDF_LOCK, export.document(task.source) as doc:
                image = export.page_image(doc[page - 1], thumbnail=request.args.get("thumb") == "1")
            return app.response_class(image, mimetype="image/png")

    @app.post(PREFIX + "/api/docs/<key>/jobs")
    def start(key):
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            abort(400)
        page, bounds = body.get("page"), body.get("bbox")
        export.check_bounds(bounds)
        with queue.lock:
            task = queue.owned(key)
            if type(page) is not int or not 1 <= page <= task.pages:
                abort(400)
            if not queue.submit(task, bounds=bounds, page=page):
                return jsonify(error="busy"), 409
            return jsonify(job=task.job), 202

    @app.get(PREFIX + "/api/docs/<key>/jobs/<job>/<asset>")
    def download_result(key, job, asset):
        with queue.lock:
            task = queue.owned(key)
            if (
                task.job != job
                or task.state != "done"
                or asset not in ("final.png", "final.pptx")
                or (asset == "final.png" and not task.preview)
                or not (task.folder / asset).is_file()
            ):
                abort(404)
            ppt = asset.endswith(".pptx")
            stem = "".join(c for c in Path(task.name).stem if c.isprintable())[:72]
            name = f"{stem or 'figure'}-p{task.page}.pptx" if ppt else "preview.png"
            return send_file(task.folder / asset, as_attachment=ppt, download_name=name)

    @app.get("/")
    @app.get("/index.html")
    @app.get("/support.html")
    @app.get("/forge/")
    @app.get("/<any(assets,images,forge):folder>/<path:name>")
    def public_files(folder=None, name=None):
        # Local preview only. Do not expose arbitrary repository files or uploads.
        if not folder:
            path = request.path.lstrip("/")
            if not path or path.endswith("/"):
                path += "index.html"
            return send_from_directory(ROOT, path)
        if Path(name).suffix.lower() not in {
            ".jpg",
            ".jpeg",
            ".png",
            ".webp",
            ".gif",
            ".svg",
            ".css",
            ".js",
            ".mjs",
            ".woff2",
            ".html",
            ".json",
            ".bin",
            ".wasm",
            ".onnx",
        }:
            abort(404)
        return send_from_directory(ROOT / folder, name)

    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--pdf-library", type=Path)
    parser.add_argument("--proxy-host", help="Optional trusted host for an authenticated reverse proxy")
    parser.add_argument("--soffice", help="Path to LibreOffice for a rendered manual-export preview")
    parser.add_argument("--jobs-root", type=Path, default=Path.home() / ".cache/figgal/pdf-region")
    args = parser.parse_args()
    app = create_app(
        args.jobs_root, library=args.pdf_library, proxy_host=args.proxy_host, soffice=args.soffice
    )
    queue = app.extensions["queue"]
    stop = Event()

    def expire():
        while not stop.is_set():
            queue.sweep()
            stop.wait(600)

    Thread(target=expire, daemon=True).start()
    try:
        app.run(host="127.0.0.1", port=args.port, threaded=True, debug=False, use_reloader=False)
    finally:
        stop.set()
        queue.pool.shutdown()


if __name__ == "__main__":
    main()
