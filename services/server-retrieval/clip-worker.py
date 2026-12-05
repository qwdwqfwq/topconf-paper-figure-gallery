"""One warm, offline CPU CLIP worker. stdin/stdout carry private JSONL IPC only."""
import os
os.environ.update(OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1", MKL_NUM_THREADS="1", TOKENIZERS_PARALLELISM="false")
import json
import pathlib
import sys
import time
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer


def main():
    root = pathlib.Path(sys.argv[1])
    rows = int(sys.argv[2])
    model = root / "models/clip-vit-base-patch32"
    tokenizer = Tokenizer.from_file(str(model / "tokenizer.json"))
    tokenizer.enable_truncation(77)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    session = ort.InferenceSession(str(model / "onnx/text_model_quantized.onnx"), options, providers=["CPUExecutionProvider"])
    images = np.fromfile(root / "data/image_emb.bin", dtype=np.float32).reshape(rows, 512)
    texts = np.fromfile(root / "data/text_emb.bin", dtype=np.float32).reshape(rows, 512)
    if not np.isfinite(images).all() or not np.isfinite(texts).all():
        raise ValueError("Nonfinite embedding assets")
    print(json.dumps({"ready": True, "rows": rows}), flush=True)
    for line in sys.stdin:
        # The parent validates public input; the worker never accepts paths or URLs.
        request = json.loads(line)
        started = time.perf_counter()
        if request["action"] == "query":
            encoded = tokenizer.encode(request["text"])
            vector = session.run(["text_embeds"], {"input_ids": np.array([encoded.ids], dtype=np.int64)})[0].reshape(-1)
            norm = np.linalg.norm(vector)
            if vector.size != 512 or not np.isfinite(norm) or norm == 0:
                raise ValueError("Invalid query embedding")
            vector /= norm
            result = {"images": (images @ vector).tolist(), "texts": (texts @ vector).tolist()}
        elif request["action"] == "similar":
            row = request["row"]
            if not isinstance(row, int) or not 0 <= row < rows:
                raise ValueError("Invalid similarity row")
            result = {"images": (images @ images[row]).tolist()}
        else:
            raise ValueError("Unknown worker action")
        print(json.dumps({"id": request["id"], "result": result, "inferenceMs": round((time.perf_counter() - started) * 1000, 3)}, allow_nan=False), flush=True)


if __name__ == "__main__":
    main()
