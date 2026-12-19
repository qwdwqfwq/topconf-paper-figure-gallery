"""Read-only paper sources for gallery cards. No client-provided URLs or paths."""

import json
import re
import time
import unicodedata
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

# Only publishers used by the catalog, plus the public preprint DOI index.
PUBLISHERS = {
    "aclanthology.org",
    "arxiv.org",
    "ojs.aaai.org",
    "openaccess.thecvf.com",
    "openreview.net",
    "proceedings.mlr.press",
    "proceedings.neurips.cc",
    "raw.githubusercontent.com",
}
PDF_LIMIT = 50 * 1024 * 1024


def allowed(url):
    parts = urlsplit(url)
    return (
        parts.scheme == "https"
        and parts.netloc in PUBLISHERS | {"api.datacite.org"}
        and not parts.fragment
        and "\\" not in url
    )


class PublisherRedirect(HTTPRedirectHandler):
    max_redirections = 3

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not allowed(newurl):
            raise ValueError("Unexpected redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _read(url, limit, seconds, pdf=False):
    if not allowed(url):
        raise ValueError("Unknown publisher")
    request = Request(
        url,
        headers={
            "User-Agent": "TopConfFigureGallery/1.0",
            "Accept": "application/pdf" if pdf else "application/json",
        },
    )
    deadline = time.monotonic() + seconds
    data = bytearray()
    with build_opener(PublisherRedirect()).open(request, timeout=12) as response:
        if response.status != 200 or int(response.headers.get("content-length", 0)) > limit:
            raise ValueError("Unexpected response")
        while True:
            block = response.read1(128 * 1024)
            if not block:
                break
            if len(data) + len(block) > limit or time.monotonic() > deadline:
                raise ValueError("Download limit exceeded")
            data.extend(block)
            if pdf and len(data) >= 5 and not data.startswith(b"%PDF-"):
                raise ValueError("Publisher did not return a PDF")
    if pdf and not data.startswith(b"%PDF-"):
        raise ValueError("PDF missing")
    return data


def _normalize(title):
    return "".join(c for c in unicodedata.normalize("NFKC", title).casefold() if c.isalnum())


def preprint(title):
    """Resolve only an exact title match with a single arXiv DOI."""
    query = quote('titles.title:"' + title.replace('"', " ") + '"', safe="")
    url = "https://api.datacite.org/dois?query=" + query + "&page%5Bsize%5D=5"
    records = json.loads(_read(url, 1024 * 1024, 15))["data"]
    matches = set()
    for record in records:
        match = re.fullmatch(r"10\.48550/arxiv\.(\d{4}\.\d{4,5})", record["id"], re.IGNORECASE)
        if match and any(
            _normalize(row["title"]) == _normalize(title) for row in record["attributes"]["titles"]
        ):
            matches.add(match[1])
    if len(matches) == 1:
        return "https://arxiv.org/pdf/" + matches.pop()


def download(url, path):
    if urlsplit(url).netloc not in PUBLISHERS:
        raise ValueError("Not a PDF source")
    path.write_bytes(_read(url, PDF_LIMIT, 50, pdf=True))
