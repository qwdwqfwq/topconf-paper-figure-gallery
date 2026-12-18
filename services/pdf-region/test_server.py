"""Offline regression tests. All PDF inputs are generated in temporary storage."""

import json
import unittest
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from locate import locate  # isort: skip  # Load OpenCV before MuPDF.

import export
import pymupdf as pdf
from PIL import Image
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from server import create_app, example
from sources import allowed, preprint

API = "/pdf-region/api"
HEADER = {"X-Gallery-Export": "1"}


class TestEditor(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.library = self.root / "library"
        self.library.mkdir()
        self.app = create_app(self.root / "jobs", library=self.library)
        self.app.testing = True
        self.client = self.app.test_client()
        self.queue = self.app.extensions["queue"]
        self.queue.soffice = None
        self.addCleanup(self.queue.pool.shutdown)

    def post(self, url, **kwargs):
        return self.client.post(url, headers=HEADER, **kwargs)

    def wait(self, key):
        self.queue.pool.submit(lambda: None).result(timeout=20)
        return self.client.get(f"{API}/docs/{key}").json

    def test_demo_exports_editable_selection_and_protects_download(self):
        demo = self.post(API + "/docs?demo=1").json
        url = API + "/docs/" + demo["id"]
        self.assertEqual(demo["pages"], 2)
        self.assertEqual(self.client.get(url + "/pages/2?thumb=1").mimetype, "image/png")
        start = self.post(url + "/jobs", json={"page": 1, "bbox": demo["bbox"]})
        self.assertEqual(start.status_code, 202)
        status = self.wait(demo["id"])
        self.assertEqual(status["state"], "done")
        self.assertFalse(status["preview"])
        asset = url + "/jobs/" + start.json["job"] + "/final.pptx"
        with self.client.get(asset) as response:
            slide = Presentation(BytesIO(response.data)).slides[0]
        labels = [s.text for s in slide.shapes if s.has_text_frame and s.text]
        self.assertEqual(labels, ["Input", "Encoder", "Output"])
        self.assertEqual(sum(s.shape_type == MSO_SHAPE_TYPE.LINE for s in slide.shapes), 2)
        other = self.app.test_client()
        for path in (url, url + "/pages/1", asset):
            self.assertEqual(other.get(path).status_code, 404)
        self.assertEqual(other.delete(url, headers=HEADER).status_code, 404)
        self.assertEqual(self.client.delete(url, headers=HEADER).status_code, 204)
        self.assertEqual(self.client.get(asset).status_code, 404)
        self.assertFalse(list(self.queue.root.iterdir()))

    def test_rejects_invalid_input_and_cleans_failed_upload(self):
        self.assertEqual(self.client.post(API + "/docs?demo=1").status_code, 403)
        self.assertEqual(self.post(API + "/cards/unknown").status_code, 404)
        broken = self.post(API + "/docs", data={"file": (BytesIO(b"bad"), "x.pdf")})
        self.assertEqual(broken.status_code, 400)
        with pdf.open() as doc:
            doc.new_page()
            locked = doc.tobytes(encryption=pdf.PDF_ENCRYPT_AES_128, user_pw="test", owner_pw="admin")
        response = self.post(API + "/docs", data={"file": (BytesIO(locked), "x.pdf")})
        self.assertEqual(response.json["error"], "encrypted")
        self.assertFalse(list(self.queue.root.iterdir()))

    def test_invalid_bounds_and_expiry(self):
        key = self.post(API + "/docs?demo=1").json["id"]
        url = API + "/docs/" + key
        for page, box in [(0, [0, 0, 1, 1]), (1, [0, 0, 2, 1]), (2, [0, 1, 1, 0]), (1, [0] * 3)]:
            self.assertEqual(self.post(url + "/jobs", json={"page": page, "bbox": box}).status_code, 400)
        self.queue.tasks[key].touched = 0
        self.queue.sweep()
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertFalse(list(self.queue.root.iterdir()))

    def test_uploaded_page_selection_survives_unavailable_preview(self):
        source = self.root / "input.pdf"
        example(source)
        response = self.post(API + "/docs", data={"file": (BytesIO(source.read_bytes()), "input.pdf")})
        url = API + "/docs/" + response.json["id"]
        self.queue.soffice = "absent"
        with patch("export.render", side_effect=OSError):
            job = self.post(url + "/jobs", json={"page": 2, "bbox": [0, 0, 1, 1]}).json["job"]
            status = self.wait(response.json["id"])
        self.assertEqual(status["state"], "done")
        self.assertFalse(status["preview"])
        with self.client.get(url + "/jobs/" + job + "/final.pptx") as result:
            slide = Presentation(BytesIO(result.data)).slides[0]
        self.assertEqual(slide.shapes[0].text, "A second page")

    def test_card_prefers_local_copy_and_reuses_completed_job(self):
        url = API + "/cards/iclr2023-0009"
        bounds = example(self.library / "iclr2023-0009.pdf")
        with patch("server.locate", return_value=(0.98, 1, bounds)), patch("server.download") as fetch:
            job = self.post(url).json
            status = self.wait(job["id"])
            self.assertEqual(status["state"], "done")
            self.assertEqual(self.post(url).json, job)
            fetch.assert_not_called()
        self.assertFalse(self.queue.tasks[job["id"]].source.exists())

    def test_bad_match_does_not_export_an_unrelated_region(self):
        bounds = example(self.library / "iclr2023-0009.pdf")
        with (
            patch("server.locate", return_value=(0.35, 1, bounds)),
            patch("server.download", side_effect=OSError),
            patch("server.preprint", return_value=None),
        ):
            key = self.post(API + "/cards/iclr2023-0009").json["id"]
            self.assertEqual(self.wait(key)["error"], "no_match")
        self.assertFalse((self.queue.tasks[key].folder / "final.pptx").exists())

    def test_locator_recovers_display_coordinates(self):
        source = self.root / "input.pdf"
        image = self.root / "reference.jpg"
        example(source)
        with pdf.open(source) as doc:
            doc[0].get_pixmap(matrix=pdf.Matrix(2.5, 2.5), clip=pdf.Rect(42, 140, 558, 256)).save(image)
        score, page, box = locate(source, image)
        self.assertGreater(score, 0.95)
        self.assertEqual(page, 1)
        for observed, expected in zip(box, [0.07, 140 / 440, 0.93, 256 / 440]):
            self.assertAlmostEqual(observed, expected, places=3)

    def test_rotated_page_excludes_outside_text(self):
        target = self.root / "crop.pptx"
        with pdf.open() as doc:
            page = doc.new_page(width=400, height=300)
            page.insert_text((40, 60), "Keep")
            page.insert_text((40, 220), "Outside")
            page.set_rotation(90)
            export.build(page, [0.5, 0, 1, 1], target)
        shapes = Presentation(target).slides[0].shapes
        self.assertEqual([s.text for s in shapes], ["Keep"])
        self.assertAlmostEqual(shapes[0].rotation, 90)

    def test_bitmap_selection_crops_the_embedded_picture(self):
        target = self.root / "crop.pptx"
        buffer = BytesIO()
        image = Image.new("RGB", (200, 100), "blue")
        image.paste("red", (100, 0, 200, 100))
        image.save(buffer, format="PNG")
        with pdf.open() as doc:
            page = doc.new_page(width=200, height=100)
            page.insert_image(page.rect, stream=buffer.getvalue())
            self.assertEqual(export.build(page, [0, 0, 0.5, 1], target), "pictures")
        picture = Presentation(target).slides[0].shapes[0]
        with Image.open(BytesIO(picture.image.blob)) as crop:
            self.assertEqual(crop.size, (100, 100))
            self.assertEqual(crop.getextrema()[0], (0, 0))

    def test_publisher_allowlist_and_unambiguous_title(self):
        self.assertTrue(allowed("https://arxiv.org/pdf/1234.56789"))
        for url in ["http://arxiv.org/", "https://arxiv.org.example.com/", "file:///test.pdf"]:
            self.assertFalse(allowed(url))
        match = {"id": "10.48550/arxiv.1234.56789", "attributes": {"titles": [{"title": "Paper title"}]}}
        with patch("sources._read", return_value=json.dumps({"data": [match]})):
            self.assertEqual(preprint("Paper Title"), "https://arxiv.org/pdf/1234.56789")
            self.assertIsNone(preprint("Another title"))


if __name__ == "__main__":
    unittest.main()
