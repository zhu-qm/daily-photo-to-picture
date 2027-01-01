"""Evaluate local matching without a paid API. Run from the repository root."""

import argparse
import csv
import hashlib
import json
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server import main, matching
from server.scenes import identify
from server.semantic import encode, refine

HERE = ROOT / "tests"
CACHE = ROOT / ".cache/scene"
FIXTURES = HERE / "scene-features.json"
DATA = json.loads((HERE / "scenes.json").read_text("utf8"))
TOPICS = json.loads((HERE / "art-topics.json").read_text("utf8"))
# Freeze the actual top five of b1d9578. Catalog reordering, new features
# and rule changes must not silently alter the control group.
with (ROOT / "docs/semantic-results.csv").open(
    encoding="utf-8-sig", newline=""
) as handle:
    PREVIOUS = {
        row["图片编号"]: [int(row[f"新{i}"]) for i in range(1, 6)]
        for row in csv.DictReader(handle)
    }


def photo_url(slug):
    return "https://images.unsplash.com/photo-" + slug + "?w=512&fit=max&fm=jpg&q=80"


def check_photo(row):
    _, _, _, slug, digest = row
    path = CACHE / (slug + ".jpg")
    content = (
        path.read_bytes()
        if path.exists()
        else httpx.get(photo_url(slug), timeout=30).raise_for_status().content
    )
    if hashlib.sha256(content).hexdigest() != digest:
        raise ValueError(
            f"Source bytes changed for {slug}. Use the frozen replay for comparison."
        )
    if not path.exists():
        path.write_bytes(content)


def extract(row):
    _, _, _, slug, digest = row
    path = CACHE / (slug + ".jpg")
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(slug)
    photo = matching.sanitized(data)
    visual = matching.visual(photo)
    code = encode(photo)
    if not code:
        raise RuntimeError("Full evaluation requires the bundled SigLIP 2 model")
    visual["siglip2"] = code
    return {"scene": identify(photo, visual), "features": visual}


def grade(label, key):
    # An adjacent theme is informative but never counted as an exact hit.
    subjects = TOPICS[str(key)]
    if label in subjects:
        return "同题材"
    if any(
        label in group and set(group).intersection(subjects)
        for group in ("cb", "mo", "kd", "slf", "nc")
    ):
        return "相邻"
    return "未命中"


def score(row, fixture, previous=PREVIOUS):
    split, category, label, slug, _ = row
    v = fixture["features"]
    scene = refine(fixture["scene"], v)
    tags = set(matching.local_tags(v) + matching.SUBJECTS.get(scene, "").split())
    ranked = matching.rank(main.collection, v, tags, "auto", scene)
    after = [item["id"] for _, item in ranked[:5]]
    # Use the production endpoint as a cross-check. Do not pass the label
    # or any manual subject hints into either retrieval implementation.
    request = main.Query(features=v, tags=sorted(tags), scene=scene)
    response = main.recommend(request)
    if (
        response["match"]["id"] != after[0]
        or [r["id"] for r in response["candidates"]] != after[:3]
    ):
        raise RuntimeError(slug + " has inconsistent top-3")
    before = previous[slug]
    return [
        split,
        category,
        slug,
        scene or "仅光色",
        grade(label, before[0]),
        grade(label, after[0]),
        *before,
        *after,
    ]


def stats(rows, labels):

    def hits(offset, k):
        return sum(
            any(labels[r[2]] in TOPICS[str(key)] for key in r[offset : offset + k])
            for r in rows
        )

    return [len(rows), hits(6, 1), hits(6, 3), hits(11, 1), hits(11, 3), hits(11, 5)]


def diversity(rows, offset):
    authors = {item["id"]: item["author"] for item, _ in main.collection}
    groups = [r[offset : offset + 3] for r in rows]
    return (
        len({ids[0] for ids in groups}),
        len({i for ids in groups for i in ids}),
        sum(len({authors[k] for k in ids}) < 3 for ids in groups),
    )


def main_cli():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--photos", action="store_true", help="rerun local recognition on cached photos"
    )
    parser.add_argument(
        "--fetch",
        action="store_true",
        help="download only missing test inputs and check hashes",
    )
    parser.add_argument(
        "--freeze",
        action="store_true",
        help="write the features of a complete local run",
    )
    parser.add_argument(
        "--split", choices=["dev", "test", "all", "extra"], default="all"
    )
    opts = parser.parse_args()
    rows = [r for r in DATA if opts.split == "all" or r[0] == opts.split]
    previous = PREVIOUS
    if opts.split == "extra":
        if not opts.photos:
            parser.error("--split extra requires --photos")
        extra = json.loads((HERE / "extra-scenes.json").read_text("utf8"))
        rows = [row for row, _ in extra]
        previous = {row[3]: ids for row, ids in extra}
    if opts.fetch:
        CACHE.mkdir(parents=True, exist_ok=True)
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(check_photo, rows))
    if opts.freeze and (not opts.photos or opts.split != "all"):
        parser.error("--freeze requires --photos and the full split")
    if opts.photos:
        fixtures = {r[3]: extract(r) for r in rows}
        if opts.freeze:
            FIXTURES.write_text(
                "{\n"
                + ",\n".join(
                    json.dumps(k) + ": " + json.dumps(v, ensure_ascii=False)
                    for k, v in fixtures.items()
                )
                + "\n}\n",
                encoding="utf8",
                newline="\n",
            )
    else:
        fixtures = json.loads(FIXTURES.read_text("utf8"))
    labels = {slug: label for _, _, label, slug, _ in rows}
    results = [score(row, fixtures[row[3]], previous) for row in rows]
    groups = defaultdict(list)
    for r in results:
        groups[r[0]].append(r)
        groups[r[0] + " " + r[1]].append(r)
    print("Split / scene | N | previous @1 @3 | current @1 @3 @5")
    for key, group in groups.items():
        print(key, *stats(group, labels))
        if " " not in key:
            print(
                "  distinct @1 / distinct @3 / repeated author @3:",
                diversity(group, 6),
                "->",
                diversity(group, 11),
            )
    if not opts.photos and (opts.fetch or opts.freeze):
        print("Using frozen features. Pass --photos for end-to-end inference.")
    outfile = ROOT / (".cache/matching-" + opts.split + ".csv")
    outfile.parent.mkdir(exist_ok=True)
    with outfile.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(
            [
                "分组",
                "题材",
                "图片编号",
                "本地推断",
                "原首选",
                "新首选",
                *[f"{k}{i}" for k in ("旧", "新") for i in range(1, 6)],
            ]
        )
        writer.writerows(results)


if __name__ == "__main__":
    main_cli()
