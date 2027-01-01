"""Build scene prototypes using only the development portion of the photo set."""

import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from server.semantic import CENTERS, DIGEST, normalized

NAMES = dict(
    zip(
        "mcbpkdfslno",
        [
            "自然风光",
            "城市街景",
            "建筑",
            "人物",
            "猫",
            "狗",
            "美食",
            "生活静物",
            "花卉",
            "夜景",
            "海边",
        ],
        strict=True,
    )
)


def build(rows, features):
    dev = [(label, slug) for split, _, label, slug, _ in rows if split == "dev"]
    labels = np.array([label for label, _ in dev])
    vectors = np.stack(
        [normalized(features[slug]["features"]["siglip2"]) for _, slug in dev]
    )
    mean = vectors.mean(axis=0)
    directions = vectors - mean
    directions /= np.linalg.norm(directions, axis=1, keepdims=True)
    classes = {}
    for label, name in NAMES.items():
        group = directions[labels == label]
        if len(group) < 2:
            raise ValueError(f"Missing samples for {label}")
        center = group.mean(axis=0)
        classes[name] = (
            (center / np.linalg.norm(center)).astype(float).round(7).tolist()
        )
    return {
        "model": DIGEST,
        "mean": mean.astype(float).round(7).tolist(),
        "classes": classes,
    }


if __name__ == "__main__":
    data = build(
        json.loads((HERE / "scenes.json").read_text("utf8")),
        json.loads((HERE / "scene-features.json").read_text("utf8")),
    )
    CENTERS.write_text(
        json.dumps(data, ensure_ascii=False, allow_nan=False) + "\n",
        encoding="utf8",
        newline="\n",
    )
    print("Built", len(data["classes"]), "scene centers from dev samples")
