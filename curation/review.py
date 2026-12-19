"""Index PDF candidates for review and apply reviewed choices to a gallery export."""
import argparse
import concurrent.futures
import hashlib
import json
import re
from pathlib import Path

import pymupdf as fitz

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CAPTION = re.compile(
    r"^[ \t]*(?:Figure|Fig\.?)\s*(\d{1,2})(?:\s*[.:\u2013|-]\s*|[ \t]+(?=(?-i:[A-Z])))",
    re.M | re.I,
)
HINT = re.compile(
    r"\b(overviews?|frameworks?|architectures?|pipelines?|workflow|schematic|"
    r"illustrat\w+|diagram|proposed|method|system|design|approach|structure|"
    r"conceptual|components)\b", re.I,
)
CHART = re.compile(
    r"\b(ablations?|accuracy|curves?|performance|loss|runtime|impact|influence|"
    r"results?|convergence|sensitivity|correlation|histograms?|distribution|"
    r"t-SNE|comparison)\b", re.I,
)
REFERENCES = re.compile(r"^\s*(?:\d+\.?\s*)?(?:r\s*eferences|bibliography)\s*$", re.M | re.I)


def source_id(row):
    return row.get("source_id", row["id"])


def find_pdf(key, folders):
    if not re.fullmatch(r"[\w.-]+", key):
        raise ValueError(key)
    for folder in folders:
        path = folder / (key + ".pdf")
        if path.is_file():
            return path
    raise FileNotFoundError(key)


def index_pdf(path):
    pages, candidates = [], []
    with fitz.open(path) as doc:
        for i in range(min(18, len(doc))):
            blocks = doc[i].get_text("blocks", flags=fitz.TEXTFLAGS_BLOCKS & ~fitz.TEXT_PRESERVE_IMAGES)
            text = "\n".join(row[4] for row in blocks)
            pages.append(re.sub(r"\s+", " ", text))
            for x, y, right, bottom, s, *_ in blocks:
                for match in CAPTION.finditer(s):
                    caption = re.sub(r"\s+", " ", s[match.end():])[:450]
                    candidates.append(dict(p=i+1, n=int(match[1]), c=caption,
                                           box=[round(v, 1) for v in (x, y, right, bottom)]))
            if i >= 4 and REFERENCES.search(text):
                break
    for f in candidates:
        ref = re.compile(rf"\b(?:Figure|Fig\.?)\s*{f['n']}(?![\d.:])", re.I)
        f["context"] = [s[max(0, m.start()-75):m.end()+105]
                        for s in pages for m in ref.finditer(s)][:4]
        # Ranking is for triage only. Neither a low score nor a missing caption excludes a paper.
        f["score"] = (3 * bool(HINT.search(f["c"][:150]))
                      + bool(HINT.search(" ".join(f["context"])))
                      - 2 * bool(CHART.search(f["c"][:100])))
    candidates.sort(key=lambda f: -f["score"])
    return dict(title=pages[0][:350], pages=len(pages), caps=candidates)


def write_json(path, data):
    path.write_bytes((json.dumps(data, ensure_ascii=False, indent=1) + "\n").encode())


def scan(task):
    key, folders, output = task
    try:
        fitz.TOOLS.mupdf_display_warnings(False)
        fitz.TOOLS.mupdf_display_errors(False)
        write_json(output / (key + ".json"), index_pdf(find_pdf(key, folders)))
    except Exception as err:
        return f"{key} {err}"


def apply_review(rows, decisions, folders, output):
    result = []
    for original in rows:
        row = original.copy()
        key = source_id(row)
        choice = decisions.get(key, {"action": "keep"})
        action = choice["action"]
        if action == "remove":
            continue
        if action not in ("replace", "keep", "relabel"):
            raise ValueError(action)
        if "pattern" in choice:
            row["pattern"] = choice["pattern"]
        if action == "replace":
            path = find_pdf(key, folders)
            if hashlib.sha256(path.read_bytes()).hexdigest() != choice["pdf_sha256"]:
                raise ValueError(f"{key} PDF version changed, recheck the page and crop")
            with fitz.open(path) as doc:
                page = doc[choice["page"] - 1]
                box = fitz.Rect(choice["box"]) & page.rect
                scale = 1500 / max(box.width, box.height)
                pix = page.get_pixmap(clip=box, matrix=fitz.Matrix(scale, scale), alpha=False)
            new_id = f"{key}-fig{choice['figure']}"
            image = f"images/{row['venue']}/final/{new_id}.jpg"
            if not re.fullmatch(r"images/[a-z]+/final/[\w.-]+\.jpg", image):
                raise ValueError(image)
            dest = output / image
            dest.parent.mkdir(exist_ok=True, parents=True)
            dest.write_bytes(pix.tobytes("jpg", jpg_quality=93))
            row.pop("score", None)
            row.update(id=new_id, image=image, pattern=choice["pattern"],
                       w=pix.width, h=pix.height, pdf_page=choice["page"],
                       figure_number=choice["figure"], source_id=key)
            if "pdf_source" in choice:
                row["pdf_source"] = choice["pdf_source"]
        result.append(row)
    for folder in ("data", "assets"):
        (output / folder).mkdir(exist_ok=True, parents=True)
    write_json(output / "data/figures.json", result)
    js = "window.FIGURES = " + json.dumps(result, ensure_ascii=False) + ";\n"
    (output / "assets/figures.js").write_bytes(js.encode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("scan", "apply"))
    parser.add_argument("--pdf", type=Path, action="append", required=True)
    parser.add_argument("--input", type=Path, default=ROOT / "data/figures.json")
    parser.add_argument("--choices", type=Path, default=HERE / "reviewed.json")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--jobs", type=int, default=4)
    args = parser.parse_args()
    rows = json.loads(args.input.read_text("utf-8"))
    args.out.mkdir(exist_ok=True, parents=True)
    if args.mode == "scan":
        tasks = [(source_id(row), args.pdf, args.out) for row in rows]
        with concurrent.futures.ProcessPoolExecutor(args.jobs) as pool:
            errors = [e for e in pool.map(scan, tasks, chunksize=4) if e]
        if errors:
            raise SystemExit("\n".join(errors))
        print(f"Indexed {len(tasks)} papers")
    else:
        if args.out.resolve() == ROOT or any(args.out.iterdir()):
            raise SystemExit("Choose an empty staging directory")
        choices = json.loads(args.choices.read_text("utf-8"))
        apply_review(rows, choices, args.pdf, args.out)


if __name__ == "__main__":
    main()
