"""Local integration checks using only synthetic PDFs from FigureSlide."""

from io import BytesIO
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from server import create_app
from locate import locate
from sources import allowed, preprint
from heatmaps import _image

ROOT = "/pdf-region/"
HEADERS = {"X-FigureSlide": "1"}
CARD = ROOT + "api/cards/iclr2023-0009"


class RegionTests(unittest.TestCase):
    def setUp(self):
        if "FIGURESLIDE_ROOT" not in os.environ:
            self.skipTest("Set FIGURESLIDE_ROOT to the pdf2ppt checkout with LibreOffice installed")
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app = create_app(Path(os.environ["FIGURESLIDE_ROOT"]), Path(tmp.name))
        self.jobs = self.app.extensions["jobs"]
        self.addCleanup(self.jobs.pool.shutdown)
        self.client = self.app.test_client()

    def demo(self):
        response = self.client.post(ROOT + "api/docs?demo=1", headers=HEADERS)
        self.assertEqual(201, response.status_code)
        return ROOT + "api/docs/" + response.json["id"]

    def test_gallery_reference_and_assets(self):
        self.assertEqual("1", self.client.get(ROOT + "health").headers["X-PDF-Region"])
        self.assertEqual("1", self.client.get(ROOT + "health").headers["X-Card-Export"])
        response = self.client.get(ROOT + "?figure=acl2023-2023.findings-acl.180")
        self.assertIn(b"https://aclanthology.org/2023.findings-acl.180.pdf", response.data)
        self.assertIn(b'../#f=acl2023-2023.findings-acl.180', response.data)
        self.assertNotIn(b'evil.example', self.client.get(ROOT + "?figure=https://evil.example").data)
        for url in ["/", "/assets/i18n.js", ROOT + "static/editor.js", ROOT + "static/editor.css"]:
            with self.client.get(url) as result:
                self.assertEqual(result.status_code, 200)
        for url in ["/.git/config", "/services/pdf-region/server.py", ROOT + "static/../server.py"]:
            self.assertEqual(404, self.client.get(url).status_code)
        self.assertEqual(400, self.client.get(ROOT, headers={"Host": "evil.example"}).status_code)

    def test_card_is_private_and_reuses_result(self):
        from web_app.demo import make_example

        self.assertEqual(403, self.client.post(CARD).status_code)
        self.assertEqual(404, self.client.post(CARD + "-unknown", headers=HEADERS).status_code)
        bounds = [.1, .2, .8, .7]
        with (patch("cards.download", side_effect=lambda url, file: make_example(file)) as get,
              patch("cards.locate", return_value=(.99, 2, bounds)),
              patch("web_app.jobs.convert") as convert,
              patch("cards._pictures_only", return_value=True)):
            started = self.client.post(CARD, headers=HEADERS, json={"url": "http://localhost"})
            self.assertEqual(202, started.status_code)
            key = started.json["id"]
            self.jobs.pool.submit(lambda: None).result(timeout=30)
            self.assertTrue(get.call_args.args[0].startswith("https://openreview.net/"))
            doc = self.jobs.documents[key]
            convert.assert_called_once_with(doc, 1, bounds)
            path = ROOT + "api/docs/" + key
            self.assertFalse((doc.path / "input.pdf").exists())
            self.assertEqual(404, self.app.test_client().get(path).status_code)
            self.assertEqual(400, self.client.get(path + "/pages/1").status_code)
            status = self.client.get(path)
            self.assertEqual("done", status.json["state"])
            self.assertEqual("pictures", status.headers["X-Card-Result"])
            self.assertEqual(started.json, self.client.post(CARD, headers=HEADERS).json)
            get.assert_called_once()

    def test_reject_mismatched_preprint(self):
        from web_app.demo import make_example

        with (patch("cards.download", side_effect=lambda url, file: make_example(file)),
              patch("cards.preprint", return_value=None),
              patch("cards.locate", return_value=(.5, 1, [0, 0, 1, 1])),
              patch("web_app.jobs.convert") as convert):
            key = self.client.post(CARD, headers=HEADERS).json["id"]
            self.jobs.pool.submit(lambda: None).result(timeout=30)
            self.assertEqual("no_match", self.client.get(ROOT + "api/docs/" + key).json["error"])
            convert.assert_not_called()

    def test_matching_uses_the_original_page_coordinates(self):
        import pymupdf
        from web_app.demo import make_example, EXAMPLE_BOX, SIZE

        source, image = self.jobs.root / "example.pdf", self.jobs.root / "reference.jpg"
        make_example(source)
        rect = pymupdf.Rect(*(v * size for v, size in zip(EXAMPLE_BOX, SIZE * 2)))
        with pymupdf.open(source) as pdf:
            pdf[0].get_pixmap(clip=rect, matrix=pymupdf.Matrix(2.5, 2.5)).save(image)
        score, page, bounds = locate(source, image)
        self.assertGreater(score, .95)
        self.assertEqual(1, page)
        for expected, actual in zip(EXAMPLE_BOX, bounds):
            self.assertAlmostEqual(expected, actual, delta=.002)

    def test_reject_invalid_uploads_and_missing_header(self):
        self.assertEqual(403, self.client.post(ROOT + "api/docs?demo=1").status_code)
        response = self.client.post(ROOT + "api/docs", headers=HEADERS,
                                    data={"file": (BytesIO(b"not a PDF"), "bad.pdf")})
        self.assertEqual(400, response.status_code)
        self.assertEqual([], list(self.jobs.root.iterdir()))

    def test_owner_removal_and_page_coordinates(self):
        path = self.demo()
        stranger = self.app.test_client()
        self.assertEqual(404, stranger.get(path + "/pages/1").status_code)
        self.assertEqual(404, stranger.delete(path, headers=HEADERS).status_code)
        self.assertEqual(200, self.client.get(path + "/pages/2").status_code)
        self.assertEqual(400, self.client.get(path + "/pages/0").status_code)
        bbox = [.1, .15, .4, .5]
        with patch.object(self.jobs, "submit", return_value=True) as submit:
            for page, box in [(1, [-.1, 0, .3, .6]), (0, bbox), (2, [.8, .2, .1, .7])]:
                response = self.client.post(path + "/jobs", headers=HEADERS, json={"page": page, "bbox": box})
                self.assertEqual(400, response.status_code)
            submit.assert_not_called()
            response = self.client.post(path + "/jobs", headers=HEADERS, json={"page": 2, "bbox": bbox})
            self.assertEqual(202, response.status_code)
            self.assertEqual((1, bbox), submit.call_args.args[1:])
        self.assertEqual(204, self.client.delete(path, headers=HEADERS).status_code)
        self.assertEqual(404, self.client.get(path).status_code)
        self.assertEqual([], list(self.jobs.root.iterdir()))


class SourceTests(unittest.TestCase):
    def test_only_trusted_sources_and_unambiguous_titles(self):
        self.assertFalse(allowed("http://arxiv.org/pdf/2201.12345"))
        self.assertFalse(allowed("https://arxiv.org@localhost/"))
        self.assertFalse(allowed("https://arxiv.org.invalid/"))
        with patch("sources._read", return_value=(
            b'{"data":[{"id":"10.48550/arXiv.2201.12345","attributes":{"titles":[{"title":"Sample title"}]}}]}'
        )):
            self.assertEqual("https://arxiv.org/pdf/2201.12345", preprint("Sample Title"))
            self.assertIsNone(preprint("Similar title"))

    def test_only_complete_grids_are_compacted(self):
        cells = [(x, y, 1, 1, [x, y, 18]) for x in range(50) for y in range(50)]
        self.assertIsNotNone(_image(cells))
        self.assertIsNone(_image(cells[:-1]))
        self.assertIsNone(_image(cells[:100]))


if __name__ == "__main__":
    unittest.main()
