"""Coarse local cues for matching. No identity recognition or network calls."""

import logging
from functools import lru_cache
from pathlib import Path

from PIL import ImageOps

# ImageNet-1k indices in the ONNX Model Zoo's synset order. Similar categories
# vote together. Only keep a subject when the evidence clears a minimum.
GROUPS = {
    "猫": range(281, 286),
    "狗": range(151, 269),
    "美食": (*range(923, 958), *range(959, 966), 415, 469, 509, 544, 567, 766, 909),
    "人物": (
        400,
        451,
        452,
        457,
        465,
        474,
        501,
        515,
        552,
        568,
        578,
        584,
        601,
        608,
        610,
        617,
        638,
        639,
        652,
        655,
        689,
        806,
        808,
        824,
        834,
        836,
        837,
        841,
        869,
        903,
        906,
        982,
    ),
    "花卉": (309, 310, 723, 883, 984, 985, 986, 989),
    "湖光山色": (449, 525, 975),
    "自然风光": (672, 970, 972, 974, 979, 980),
    "海边": (2, 34, 150, 460, 484, 554, 625, 628, 780, 814, 914, 976, 977, 978),
    "城市街景": (
        468,
        510,
        536,
        562,
        576,
        704,
        718,
        779,
        821,
        829,
        839,
        874,
        888,
        919,
        920,
    ),
    "建筑": (
        406,
        421,
        425,
        483,
        497,
        498,
        500,
        538,
        580,
        660,
        663,
        668,
        682,
        698,
        727,
        743,
        807,
        832,
        853,
        858,
        873,
        884,
        900,
    ),
    "生活静物": (
        409,
        418,
        440,
        453,
        454,
        477,
        495,
        504,
        508,
        526,
        527,
        532,
        553,
        559,
        563,
        572,
        604,
        620,
        624,
        647,
        681,
        696,
        709,
        710,
        725,
        732,
        738,
        749,
        846,
        878,
        899,
        901,
        907,
        917,
        918,
        921,
        966,
        967,
        968,
    ),
}
MODEL = Path(__file__).parent / "models/mobilenetv2-12-int8.onnx"
log = logging.getLogger(__name__)


@lru_cache(maxsize=1)
def _model():
    try:
        import numpy as np
        import onnxruntime as ort

        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        return np, ort.InferenceSession(
            str(MODEL), options, providers=["CPUExecutionProvider"]
        )
    except (ImportError, OSError, RuntimeError, ValueError) as error:
        log.warning("Local scene model unavailable (%s)", type(error).__name__)
        return None


def identify(photo, features):
    # Keep the original frame as well as a centre crop. This is only a
    # classification input and never changes the picture used for painting.
    try:
        engine = _model()
        if engine is None:
            return None
        np, session = engine
        size = (224, 224)
        frames = (photo.resize(size), ImageOps.fit(photo, size))
        batch = (
            np.stack([np.asarray(frame, dtype=np.float32) for frame in frames]) / 255
        )
        batch -= [0.485, 0.456, 0.406]
        batch /= [0.229, 0.224, 0.225]
        inputs = {session.get_inputs()[0].name: batch.transpose(0, 3, 1, 2)}
        logits = session.run(None, inputs)[0].mean(axis=0)
        probs = np.exp(logits - logits.max())
        probs /= probs.sum()
        return classify(probs, features)
    except Exception as error:  # noqa: BLE001 - native ORT exceptions vary by build
        # A native runtime or optional CPU operator may be unavailable.
        # Keep the local colour matcher. Never route the image to a cloud.
        log.warning("Local scene inference unavailable (%s)", type(error).__name__)
        return None


def classify(probs, features):
    votes = {scene: sum(float(probs[i]) for i in ids) for scene, ids in GROUPS.items()}
    scene, other = sorted(votes, key=votes.get, reverse=True)[:2]
    strength = votes[scene]
    values = features["values"]
    sky = sum(values[:4]) / 4
    if max(values) - min(values) < 8 and features["texture"] < 6:
        return None
    if scene in ("猫", "狗", "人物", "美食", "生活静物") and strength >= 0.25:
        return scene
    if sky < 55 and sum(values) / len(values) < 86 and max(values) - min(values) > 24:
        return "夜景"
    # A close-up with clustered petals can look like a coral reef.
    # Require a separate flower signal to use this ambiguous class.
    if probs[973] > 0.2 and votes["花卉"] > 0.04:
        return "花卉"
    if strength < 0.14 or strength < 1.12 * votes[other]:
        return None
    if scene == "城市街景" and sky > 115 and probs[510] + probs[536] > 0.12:
        return "城市天际线"
    return scene
