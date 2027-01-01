"""Regression checks for local, subject-first matching. No external requests."""

import hashlib
import json
import unittest
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from PIL import Image

from server import main, matching, scenes, semantic
from server.brushwork import METHODS, SCHOOLS, profile
from server.catalog import INDEX, ROOT, compatible
from server.collect_art import API, stage
from server.index_art import build


class Matching(unittest.TestCase):
    def test_index_and_provenance(self):
        index = build()
        self.assertEqual(len(index), 200)
        stored = json.loads(INDEX.read_text("utf8"))
        self.assertEqual(index.keys(), stored.keys())
        for digest, ref in stored.items():
            self.assertIsNotNone(semantic.normalized(ref["siglip2"]))
            # JPEG decoding and palette quantization vary slightly by platform.
            for key in ("values", "colors", "lines"):
                self.assertEqual(len(ref[key]), len(index[digest][key]))
                self.assertLessEqual(
                    max(abs(a - b) for a, b in zip(ref[key], index[digest][key])), 2
                )
            self.assertTrue(1 <= len(ref["palette"]) <= 6)
            for key in ("fine", "coherence"):
                self.assertTrue(0 <= ref["marks"][key] <= 1)
                self.assertAlmostEqual(
                    ref["marks"][key], index[digest]["marks"][key], delta=0.02
                )
        self.assertEqual(set(matching.SUBJECTS), set(matching.SCENE_TERMS))
        self.assertTrue(set(scenes.GROUPS) <= set(matching.SUBJECTS))
        for work, _ in main.collection:
            if "sha256" in work:
                self.assertTrue(
                    work["image"].startswith("https://openaccess-cdn.clevelandart.org/")
                )
                self.assertTrue(
                    work["link"].startswith("https://clevelandart.org/art/")
                )
                self.assertTrue(work["technique"])
                self.assertIn(work["sha256"], index)
                if compatible("impasto", work):
                    self.assertIn("oil", work["technique"].lower())
                    self.assertEqual(work["type"], "Painting")
        self.assertEqual(
            hashlib.sha256(scenes.MODEL.read_bytes()).hexdigest(),
            "cc028fe6cae7bc11a4ff53cfc9b79c920e8be65ce33a904ec3e2a8f66d77f95f",
        )

    def test_methods_follow_artist_and_medium(self):
        works = main.catalog()["works"]
        expected = {(w["style"], w["artistId"]) for w in works}
        self.assertEqual(
            {(s, a) for s, group in SCHOOLS.items() for a in group}, expected
        )
        self.assertEqual(
            set(METHODS), {key for group in SCHOOLS.values() for key in group.values()}
        )
        by_id = {w["id"]: w for w in works}
        for w, features in main.collection:
            choice = by_id[w["id"]]
            self.assertEqual(choice["palette"], features["palette"])
            self.assertEqual(choice["impasto"], compatible("impasto", w))
            method = choice["brushwork"]
            self.assertTrue(method["label"] and method["instruction"])
            for multiplier in ("length", "width", "spacing", "load"):
                self.assertTrue(0.4 < method[multiplier] < 2)

        # Same painter across media, peers in the same movement and two
        # works by one painter must each respond to different evidence.
        def hand(number):
            return by_id[number]["brushwork"]

        self.assertNotEqual(hand(436535)["motion"], hand(336318)["motion"])
        self.assertNotEqual(hand(436535)["motion"], hand(135185)["motion"])
        self.assertNotEqual(hand(136510)["length"], hand(125234)["length"])
        self.assertIsNone(profile({"style": "retro", "artistId": "new"}, {}))
        self.assertEqual(profile(by_id[136510], {})["length"], METHODS["light"].length)

    def test_embeddings_and_top_three(self):
        photo = matching.sanitized((ROOT / "public/samples/cat.jpg").read_bytes())
        v = matching.visual(photo)
        with patch("server.semantic._engine", return_value=None):
            self.assertIsNone(semantic.encode(photo))
        self.assertIsNone(semantic.normalized("A" * 1024))
        self.assertEqual(semantic.similarities(main.collection, v), {})
        v["siglip2"] = semantic.encode(photo)
        self.assertIsNotNone(semantic.normalized(v["siglip2"]))
        scores = semantic.similarities(main.collection, v)
        self.assertEqual(len(scores), 200)
        self.assertEqual(scores, semantic.similarities(reversed(main.collection), v))
        self.assertEqual(
            semantic.similarities([(w, {}) for w, _ in main.collection], v), {}
        )
        self.assertEqual(semantic.refine("猫", v), "猫")
        for style, n in [
            ("auto", 3),
            ("ink", 3),
            ("impasto", 3),
            ("bauhaus", 2),
            ("retro", 0),
        ]:
            q = main.Query(features=v, tags=["猫"], scene="猫", style=style)
            r = main.recommend(q)
            choices = r["candidates"]
            self.assertEqual(len(choices), n)
            self.assertEqual(len({item["id"] for item in choices}), n)
            if n:
                self.assertEqual(r["match"], choices[0])
                self.assertIn(choices[0]["basis"], ("内容", "局部"))
                self.assertEqual(
                    [m["basis"] for m in choices[1:]], ["构图", "意境"][: n - 1]
                )
                self.assertIn("明暗分布", choices[1]["reason"])
                if n == 3:
                    self.assertIn("色彩冷暖", choices[2]["reason"])
                for item in choices:
                    self.assertTrue(
                        compatible(style, main.reference(item["id"], item["style"]))
                    )
            else:
                self.assertIsNone(r["match"]["id"])

    def test_shortlist_retains_content_and_diversifies_close_choices(self):
        def candidate(key, author, score, layout, mood, aligned=True):
            return matching.Candidate(
                score, {"id": key}, author, aligned, layout, mood, "题材接近"
            )

        rows = [
            candidate(1, "A", 10, 0.1, 0.1),
            candidate(2, "A", 9.9, 0.9, 0.8),
            candidate(3, "B", 9.8, 0.8, 0.1),
            candidate(4, "C", 9.7, 0.1, 0.9),
            candidate(5, "D", 9.6, 1, 1, False),
            candidate(6, "E", 8, 1, 1),
        ]
        result = matching.shortlist(list(reversed(rows)))
        self.assertEqual([m["id"] for _, m in result], [1, 3, 4, 2, 5, 6])
        # Artist diversity is a preference, never a reason to discard
        # strong candidates or promote another subject.
        small = matching.shortlist([rows[0], rows[1], rows[4], rows[5]])
        self.assertEqual([m["id"] for _, m in small[:2]], [1, 2])

    def test_layout_and_atmosphere_measure_different_properties(self):
        original = {
            "values": [110] * 16,
            "lines": [80] * 4 + [0] * 12,
            "colors": [150, 100, 75] * 9,
        }
        bottom = {**original, "lines": original["lines"][::-1]}
        cool = {**original, "colors": [75, 100, 150] * 9}
        self.assertNotEqual(
            matching.composition(original), matching.composition(bottom)
        )
        self.assertEqual(matching.atmosphere(original), matching.atmosphere(bottom))
        self.assertEqual(matching.composition(original), matching.composition(cool))
        self.assertNotEqual(matching.atmosphere(original), matching.atmosphere(cool))

    def test_prototypes_exclude_evaluation_rows(self):
        from tests.build_scene_centers import build as prototypes

        rows = json.loads((ROOT / "tests/scenes.json").read_text("utf8"))
        features = json.loads((ROOT / "tests/scene-features.json").read_text("utf8"))
        dev = {slug: features[slug] for part, _, _, slug, _ in rows if part == "dev"}
        built = prototypes(rows, dev)
        stored = json.loads(semantic.CENTERS.read_text("utf8"))
        self.assertEqual(stored["model"], semantic.DIGEST)
        self.assertEqual(stored["classes"].keys(), built["classes"].keys())
        for k, vec in built["classes"].items():
            self.assertLess(
                max(abs(a - b) for a, b in zip(vec, stored["classes"][k], strict=True)),
                0.00001,
            )

    def test_review_queue_uses_only_eligible_museum_images(self):
        old = json.loads((ROOT / "server/sources.json").read_text("utf8"))[-1]
        row = {
            "id": 9999999,
            "share_license_status": "CC0",
            "images": {"web": {"url": old["image"]}},
            "creators": [{"description": "A"}, {"description": "Studio"}],
            "url": "https://clevelandart.org/art/1234.56",
            "creation_date": "1890",
            "technique": "Ink",
            "title": "Test",
            "type": "Drawing",
        }
        rows = [
            row | changes
            for changes in (
                {"share_license_status": "Copyrighted"},
                {"id": old["id"]},
                {"url": old["link"]},
                {"images": None},
                {"images": {"web": {"url": "https://example.org/a.jpg"}}},
                {"creators": []},
                {},
                {},
            )
        ]

        def serve(request):
            if str(request.url).startswith(API):
                return httpx.Response(200, json={"data": rows})
            self.assertEqual(str(request.url), old["image"])
            return httpx.Response(
                200, content=(ROOT / "public/samples/cat.jpg").read_bytes()
            )

        with (
            TemporaryDirectory() as tmp,
            httpx.Client(transport=httpx.MockTransport(serve)) as client,
        ):
            directory = Path(tmp)
            listed = list(stage(client, "cat", 2, False, directory))
            self.assertEqual(len(listed), 1)
            self.assertEqual(list(directory.iterdir()), [])
            records = list(stage(client, "cat", 2, True, directory))
            self.assertEqual(len(records), 1)
            self.assertEqual(records[0]["artist"], "A and Studio")
            self.assertEqual(
                json.loads((directory / "9999999.json").read_text("utf8")), records[0]
            )
            self.assertEqual(
                hashlib.sha256((directory / "9999999.jpg").read_bytes()).hexdigest(),
                records[0]["sha256"],
            )

    def test_local_upload_without_preset_or_cloud(self):
        with (
            TestClient(
                main.app, base_url="http://localhost", headers={"x-studio": "1"}
            ) as client,
            patch(
                "server.providers.visual_json",
                side_effect=AssertionError("Unexpected model call"),
            ),
            patch(
                "server.main.counts", side_effect=AssertionError("Unexpected charge")
            ),
        ):
            for file, cues in [
                ("cat", {"猫"}),
                ("street", {"城市", "天际线"}),
                ("lake", {"湖水", "远山"}),
                ("food", {"美食", "餐具"}),
                ("flowers", {"花卉"}),
                ("portrait", {"人物", "人像"}),
                ("architecture", {"建筑"}),
            ]:
                data = (ROOT / f"public/samples/{file}.jpg").read_bytes()
                result = client.post(
                    "/api/analyze", files={"file": ("upload.jpg", data)}
                ).json()
                self.assertEqual(result["provider"], "local")
                self.assertIn(result["scene"], matching.SUBJECTS)
                response = client.post("/api/recommend", json=result).json()
                work = main.reference(
                    response["match"]["id"], response["match"]["style"]
                )
                self.assertTrue(cues.intersection(work["tags"]), (file, work["title"]))
                if file == "cat":
                    override = client.post(
                        "/api/recommend", json={**result, "subject": "城市天际线"}
                    ).json()["match"]
                    self.assertIn(
                        "城市",
                        main.reference(override["id"], override["style"])["tags"],
                    )

    def test_local_uncertainty_and_fallback(self):
        im = Image.new("RGB", (256, 140), "#222222")
        v = matching.visual(im)
        self.assertIsNone(scenes.identify(im, v))
        with patch("server.scenes._model", return_value=None):
            self.assertIsNone(scenes.identify(im, v))
        for cue in ("蓝色", "宁静", "暗调"):
            result = matching.match(main.collection, v, {cue}, "auto")
            self.assertIn("局部相似", result["reason"])
        wrong_style = matching.match(main.collection, v, {"猫"}, "bauhaus", "猫")
        self.assertIn("题材有差异", wrong_style["reason"])
        self.assertEqual(wrong_style["style"], "bauhaus")

    def test_selection_is_stable_and_unique(self):
        v = main.collection[0][1]
        tags = {"猫", "室内", "蓝色"}
        ranked = matching.rank(main.collection, v, tags, "auto")
        self.assertEqual(
            ranked, matching.rank(reversed(main.collection), v, tags, "auto")
        )
        self.assertEqual(len({row["id"] for _, row in ranked}), len(main.collection))
        self.assertTrue(
            all(
                "猫" in main.reference(row["id"], row["style"])["tags"]
                for _, row in ranked[:5]
            )
        )

    def test_frozen_splits_and_annotations(self):
        folder = ROOT / "tests"
        dataset = json.loads((folder / "scenes.json").read_text("utf8"))
        expected = json.loads((folder / "art-topics.json").read_text("utf8"))
        features = json.loads((folder / "scene-features.json").read_text("utf8"))
        self.assertEqual(len({r[4] for r in dataset}), 100)
        extra = json.loads((folder / "extra-scenes.json").read_text("utf8"))
        self.assertEqual(len(extra), 24)
        for index in (3, 4):
            self.assertEqual(
                len({r[index] for r in dataset + [x[0] for x in extra]}), 124
            )
        for row, ids in extra:
            self.assertEqual(row[0], "extra")
            self.assertEqual(len(set(ids)), 5)
            self.assertTrue(all(str(key) in expected for key in ids))
        legacy = json.loads((folder / "legacy-ranking.json").read_text("utf8"))
        self.assertEqual(set(features), set(legacy))
        self.assertLessEqual(len({key for ids in legacy.values() for key in ids}), 42)
        for ids in legacy.values():
            self.assertEqual(len(set(ids)), 5)
            self.assertTrue(all(str(key) in expected for key in ids))
        self.assertEqual(len(features), 100)
        self.assertEqual(set(features), {r[3] for r in dataset})
        self.assertEqual(set(expected), {str(w["id"]) for w, _ in main.collection})
        for part, n in [("dev", 4), ("test", 6)]:
            counts = Counter(r[1] for r in dataset if r[0] == part)
            self.assertEqual(len(counts), 10)
            self.assertEqual(set(counts.values()), {n})
