"""Rebuild and validate the bundled museum index: python -m server.index_art."""

import hashlib
import json

from PIL import Image

from .brushwork import measure
from .catalog import ART, INDEX, NOTES, artworks
from .matching import visual
from .semantic import encode


def build(*, embeddings=False):
    index = {}
    seen = set()
    for work in artworks():
        number = work["id"]
        path = ART / f"{number}.jpg"
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if number in seen or digest in index:
            raise ValueError(f"Duplicate ID or file for {number}")
        if work.get("sha256", digest) != digest or work["license"] != "CC0":
            raise ValueError(f"Check the source, checksum and license of {number}")
        seen.add(number)
        index[digest] = visual(path)
        with Image.open(path) as im:
            index[digest]["marks"] = measure(im)
            if embeddings:
                code = encode(im)
                if not code:
                    raise RuntimeError(
                        f"Cannot encode {number}. The existing index is unchanged."
                    )
                index[digest]["siglip2"] = code
    if seen != NOTES.keys():
        raise ValueError("Missing or unreferenced catalogue notes")
    return index


if __name__ == "__main__":
    entries = build(embeddings=True)
    INDEX.write_text(
        "{\n"
        + ",\n".join(json.dumps(k) + ": " + json.dumps(v) for k, v in entries.items())
        + "\n}\n",
        encoding="utf8",
        newline="\n",
    )
    print("Indexed", len(entries), "museum images")
