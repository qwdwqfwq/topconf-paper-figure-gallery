"""Optional, local PDF selection tool for the gallery. Uses FigureSlide's job API."""

import argparse
import json
from pathlib import Path
import re
import secrets
import sys
from threading import Event, Thread
from urllib.parse import urlparse

from cards import install_cards
from flask import Flask, abort, render_template, request, send_from_directory, session
from werkzeug.middleware.dispatcher import DispatcherMiddleware

ROOT = Path(__file__).resolve().parents[2]
UI = Path(__file__).resolve().parent / "ui"


def references():
    """Only link to catalog entries. Never fetch a URL supplied by the browser."""
    result = {}
    for item in json.loads((ROOT / "data/figures.json").read_text(encoding="utf-8")):
        if not re.fullmatch(r"[A-Za-z0-9._-]+", item["id"]):
            continue
        link = item.get("pdf_source") or item.get("paper") or ""
        result[item["id"]] = {
            "id": item["id"],
            "pdf": item.get("pdf_source") or "",
            "title": item["title"],
            "image": item["image"],
            "link": link if urlparse(link).scheme == "https" else "",
        }
    return result


def create_app(figureslide, jobs_root, proxy_host=None, library=None):
    figureslide = figureslide.resolve()
    if not (figureslide / "web_app/app.py").is_file():
        raise ValueError("Point --figureslide at the pdf2ppt directory of Pixel2Primitives-Release")
    if jobs_root.resolve().is_relative_to(ROOT):
        raise ValueError("Keep the private jobs directory outside the gallery")
    if str(figureslide) not in sys.path:
        sys.path.insert(0, str(figureslide))
    from web_app.app import create_app as create_converter, libreoffice_executable

    if not libreoffice_executable():
        raise RuntimeError("Install LibreOffice Impress or set PDF2PPTX_LIBREOFFICE")

    catalog = references()
    converter = create_converter(root=jobs_root, workers=1, ttl_hours=1)
    converter.config.update(SESSION_COOKIE_NAME="gallery_pdf_region")
    # Retain FigureSlide's request validation, session checks, CSP and download routes.
    converter.template_folder = str(UI)
    converter.static_folder = str(UI / "static")

    def editor():
        session.setdefault("owner", secrets.token_hex(24))
        return render_template("editor.html", ref=catalog.get(request.args.get("figure")))

    converter.view_functions["index"] = editor
    install_cards(converter, ROOT, catalog, library)

    @converter.get("/health")
    def health():
        return "", 204, {"X-PDF-Region": "1", "X-Card-Export": "1"}

    gallery = Flask(__name__, static_folder=None)
    hosts = ["localhost", "127.0.0.1"]
    if proxy_host:
        hosts.append(proxy_host)
    gallery.config["TRUSTED_HOSTS"] = converter.config["TRUSTED_HOSTS"] = hosts
    gallery.extensions["jobs"] = converter.extensions["jobs"]

    @gallery.get("/")
    @gallery.get("/index.html")
    @gallery.get("/support.html")
    @gallery.get("/forge/")
    @gallery.get("/<any(assets,images,forge):folder>/<path:name>")
    def public_files(folder=None, name=None):
        # Local preview only. Do not expose arbitrary repository files or uploads.
        if not folder:
            path = request.path.lstrip("/")
            if not path or path.endswith("/"):
                path += "index.html"
            return send_from_directory(ROOT, path)
        if Path(name).suffix.lower() not in {
            ".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg", ".css", ".js",
            ".mjs", ".woff2", ".html", ".json", ".bin", ".wasm", ".onnx",
        }:
            abort(404)
        return send_from_directory(ROOT / folder, name)

    gallery.wsgi_app = DispatcherMiddleware(gallery.wsgi_app, {"/pdf-region": converter})
    return gallery


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--figureslide", type=Path, required=True)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--pdf-library", type=Path, help="Optional private directory of source PDFs by gallery ID")
    parser.add_argument("--proxy-host", help="Trusted Host header of an authenticated reverse proxy")
    parser.add_argument("--jobs-root", type=Path, default=Path.home() / ".cache/figgal/pdf-region")
    args = parser.parse_args()
    app = create_app(args.figureslide, args.jobs_root, args.proxy_host, args.pdf_library)
    jobs = app.extensions["jobs"]
    jobs.sweep()
    stop = Event()

    def expire():
        while not stop.wait(600):
            jobs.sweep()

    Thread(target=expire, daemon=True).start()
    try:
        app.run(host="127.0.0.1", port=args.port, threaded=True, debug=False, use_reloader=False)
    finally:
        stop.set()
        jobs.pool.shutdown()


if __name__ == "__main__":
    main()
