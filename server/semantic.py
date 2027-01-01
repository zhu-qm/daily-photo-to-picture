"""Local SigLIP 2 image comparison. Never persist uploads or download at runtime."""

import base64
import hashlib
import json
import logging
from functools import lru_cache
from pathlib import Path
from threading import Lock

from PIL import Image

MODEL = Path(__file__).parent / "models/siglip2-int8.onnx"
DIGEST = "0dd31785a2713f1113ef2272472165c69d580473dae38d7b47568ac587795e70"
log = logging.getLogger(__name__)
_gate = Lock()


@lru_cache(maxsize=1)
def _engine():
    try:
        import numpy as np
        import onnxruntime as ort

        with MODEL.open("rb") as handle:
            if hashlib.file_digest(handle, "sha256").hexdigest() != DIGEST:
                raise ValueError("Unexpected SigLIP 2 weights")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 3
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        session = ort.InferenceSession(
            str(MODEL), options, providers=["CPUExecutionProvider"]
        )
        return np, session
    except Exception as error:  # noqa: BLE001 - native ONNX errors depend on platform
        log.warning("Local SigLIP 2 unavailable (%s)", type(error).__name__)
        return None


def encode(image):
    # Keep this personal studio's peak memory bounded, including the cold start.
    with _gate:
        engine = _engine()
        if engine is None:
            return None
        np, session = engine
        try:
            frame = image.convert("RGB").resize((224, 224), Image.Resampling.BILINEAR)
            pixels = np.asarray(frame, dtype=np.float32) / 127.5 - 1
            inputs = {"pixel_values": pixels.transpose(2, 0, 1)[None, ...]}
            vec = session.run(["pooler_output"], inputs)[0].reshape(768)
            peak = float(np.abs(vec).max())
            if not peak or not np.isfinite(peak):
                return None
            # Per-image scale cancels when taking cosine similarity.
            packed = np.rint(vec * (127 / peak)).astype(np.int8)
            return base64.b64encode(packed.tobytes()).decode("ascii")
        except Exception as error:  # noqa: BLE001 - keep the rules available if an operator fails
            log.warning("Local SigLIP 2 inference failed (%s)", type(error).__name__)
            return None


def normalized(code):
    if not code or len(code) != 1024:
        return None
    try:
        import numpy as np

        raw = base64.b64decode(code, validate=True)
        if len(raw) != 768:
            return None
        vec = np.frombuffer(raw, dtype=np.int8).astype(np.float32)
        length = np.linalg.norm(vec)
        return vec / length if length else None
    except (ValueError, ImportError, OSError):
        return None


@lru_cache(maxsize=2)
def _gallery(entries):
    # This cache only contains public artwork. Centering reduces the common
    # component shared by nearly all outputs of the quantized encoder.
    if not entries:
        return None
    columns = [(key, normalized(code)) for key, code in entries]
    valid = [(key, v) for key, v in columns if v is not None]
    if len(valid) < 2:
        return None
    import numpy as np

    keys, vectors = zip(*valid)
    matrix = np.stack(vectors)
    center = matrix.mean(axis=0)
    matrix -= center
    matrix /= np.maximum(np.linalg.norm(matrix, axis=1, keepdims=True), 1e-8)
    return keys, center, matrix


def similarities(records, features):
    query = normalized(features.get("siglip2"))
    if query is None:
        return {}
    entry = _gallery(tuple(sorted((w["id"], ref.get("siglip2")) for w, ref in records)))
    if entry is None:
        return {}
    import numpy as np

    keys, center, matrix = entry
    query -= center
    scores = matrix @ (query / max(float(np.linalg.norm(query)), 1e-8))
    return dict(zip(keys, scores.tolist()))


CENTERS = Path(__file__).with_name("scene-centers.json")


@lru_cache(maxsize=1)
def _prototypes():
    import numpy as np

    try:
        data = json.loads(CENTERS.read_text("utf8"))
        names = list(data["classes"])
        matrix = np.asarray(list(data["classes"].values()), dtype=np.float32)
        mean = np.asarray(data["mean"], dtype=np.float32)
        if (
            data["model"] == DIGEST
            and matrix.shape == (len(names), 768)
            and mean.shape == (768,)
            and len(names) >= 2
        ):
            return names, mean, matrix
    except (ValueError, OSError, TypeError, KeyError):
        log.warning("SigLIP 2 scene prototypes unavailable")
    return None


def refine(scene, features):
    """Keep the initial subject when the visual evidence is ambiguous."""
    v = normalized(features.get("siglip2"))
    if v is None:
        return scene
    prototypes = _prototypes()
    if prototypes is None:
        return scene
    import numpy as np

    labels, center, matrix = prototypes
    delta = v - center
    scores = matrix @ (delta / max(float(np.linalg.norm(delta)), 1e-8))
    i, j = scores.argsort()[-2:][::-1]
    best = labels[i]
    if (best, scene) in (("自然风光", "湖光山色"), ("城市街景", "城市天际线")):
        return scene
    if best == "夜景" and sum(features["values"]) / 16 > 110:
        return scene
    if scores[i] >= 0.30 and scores[i] - scores[j] >= 0.08:
        return best
    return scene
