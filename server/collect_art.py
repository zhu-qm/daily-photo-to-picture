"""Stage Cleveland Museum candidates for review without touching the live catalog."""

import argparse
import hashlib
import json
from io import BytesIO
from pathlib import Path

import httpx
from PIL import Image

from .catalog import ROOT

API = "https://openaccess-api.clevelandart.org/api/artworks/"
CACHE = ROOT / ".cache" / "art-candidates"


def candidate(row):
    image = ((row.get("images") or {}).get("web") or {}).get("url") or ""
    creators = row.get("creators") or []
    if (
        not isinstance(row.get("id"), int)
        or row.get("share_license_status") != "CC0"
        or row.get("type") not in ("Painting", "Drawing", "Print")
        or not all(row.get(k) for k in ("title", "creation_date", "technique"))
        or not image.startswith("https://openaccess-cdn.clevelandart.org/")
        or not (row.get("url") or "").startswith("https://clevelandart.org/art/")
        or not creators
        or any(c.get("qualifier") or not c.get("description") for c in creators)
    ):
        return None
    return {
        "id": row["id"],
        "title": row["title"],
        "date": row["creation_date"],
        # Confirm the roles of publishers, workshops and collaborators on review.
        "artist": " and ".join(c["description"] for c in creators),
        "image": image,
        "type": row["type"],
        "technique": row["technique"],
        "link": row["url"],
        "license": row["share_license_status"],
    }


def stage(client, query, limit, download=False, directory: Path = CACHE):
    known = json.loads((ROOT / "server/sources.json").read_text("utf-8-sig"))
    ids = {w["id"] for w in known}
    links = {w["link"] for w in known}
    hashes = {w.get("sha256") for w in known}
    params = {"q": query, "has_image": 1, "cc0": 1, "limit": 100}
    response = client.get(API, params=params).raise_for_status()
    count = 0
    for raw in response.json()["data"]:
        record = candidate(raw)
        if not record or record["id"] in ids or record["link"] in links:
            continue
        key = record["id"]
        if download:
            data = client.get(record["image"]).raise_for_status().content
            with Image.open(BytesIO(data)) as image:
                if image.format != "JPEG" or image.width * image.height > 48_000_000:
                    continue
                image.load()
            digest = hashlib.sha256(data).hexdigest()
            if digest in hashes:
                continue
            hashes.add(digest)
            record["sha256"] = digest
            directory.mkdir(parents=True, exist_ok=True)
            (directory / f"{key}.jpg").write_bytes(data)
            (directory / f"{key}.json").write_text(
                json.dumps(record, ensure_ascii=False, indent=2) + "\n", "utf8"
            )
        ids.add(key)
        links.add(record["link"])
        yield record
        count += 1
        if count >= limit:
            break


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("query")
    parser.add_argument("--limit", type=int, default=10)
    parser.add_argument(
        "--download", action="store_true", help="save review copies in .cache"
    )
    args = parser.parse_args()
    if not 1 <= args.limit <= 100:
        parser.error("limit must be between 1 and 100")
    with httpx.Client(timeout=30, follow_redirects=False) as http:
        for work in stage(http, args.query, args.limit, args.download):
            print(work["id"], work["title"], work["artist"], work["link"])
