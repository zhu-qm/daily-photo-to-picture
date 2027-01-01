import base64
import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import httpx
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageOps

from server import main
from server.catalog import EXTRA, NOTES, ROOT, STYLES
from server.matching import jpeg, sanitized
from server.painting import (
    COMPOSITION,
    MEDIA,
    REVISIONS,
    canvas_size,
    illustration_prompt,
    looks_like_photo_copy,
    repaint_prompt,
)

GUIDE = {
    "palette": [[8, 46, 36], [156, 172, 116], [248, 223, 190]],
    "strength": 0.32,
    "stroke": 1.2,
    "direction": "contour",
}


def chat_response(content):
    return httpx.Response(
        200,
        json={"choices": [{"message": {"content": content}}]},
        request=httpx.Request("POST", "https://api.deepseek.com/chat/completions"),
    )


class Studio(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.client = TestClient(
            main.app, base_url="http://127.0.0.1:8766", headers={"x-studio": "1"}
        )
        self.addCleanup(self.client.close)
        p = patch.object(main, "COUNTER", Path(self.tmp.name) / "calls.sqlite3")
        p.start()
        self.addCleanup(p.stop)
        env = patch.dict(
            "os.environ",
            {
                "OPENAI_API_KEY": "test-only-placeholder-1",
                "DEEPSEEK_API_KEY": "test-only-placeholder-2",
                "DEEPSEEK_MODEL": "",
                "OPENAI_DAILY_BUDGET": "0",
                "DEEPSEEK_DAILY_BUDGET": "0",
            },
            clear=False,
        )
        env.start()
        self.addCleanup(env.stop)
        self.enterContext(patch.object(main, "LIMIT", 0))
        self.enterContext(
            patch(
                "httpx.AsyncClient.post",
                side_effect=AssertionError("Unexpected network request"),
            )
        )
        self.file = {
            "file": (
                "lake.jpg",
                (ROOT / "public/samples/lake.jpg").read_bytes(),
                "image/jpeg",
            )
        }
        self.analysis = self.client.post("/api/analyze", files=self.file).json()

    def recommendation(self, **query):
        r = self.client.post("/api/recommend", json={**self.analysis, **query})
        self.assertEqual(200, r.status_code)
        return r.json()

    def test_works_and_poems(self):
        data = self.client.get("/api/catalog").json()
        self.assertEqual(len(data["works"]), len(NOTES))
        self.assertEqual(len(data["styles"]), 11)
        self.assertEqual(
            [s["name"] for s in data["styles"]][-3:], ["厚涂油画", "水彩", "钢笔速写"]
        )
        for style in data["styles"]:
            self.assertTrue((ROOT / "public" / style["cover"][1:]).is_file())
        self.assertEqual({p["lang"] for p in data["poems"]}, {"zh", "en", "fr", "ja"})
        for item in data["works"]:
            self.assertTrue(item["link"].startswith("https://"))
            self.assertTrue(item["bio"] and item["brush"])
            with Image.open(ROOT / "public" / item["src"][1:]) as im:
                im.verify()

    def test_independence_and_language(self):
        r = self.recommendation(subject="湖光山色")
        self.assertEqual(r["match"], r["candidates"][0])
        self.assertIn(132366, [w["id"] for w in r["candidates"]])
        ink = self.recommendation(subject="湖光山色", style="ink")
        self.assertTrue(all(item["style"] == "ink" for item in ink["candidates"]))
        # Older gallery entries lack embeddings and keep their original matches.
        old = {**self.analysis["features"]}
        old.pop("siglip2", None)
        self.assertEqual(
            self.recommendation(features=old, subject="湖光山色")["match"]["id"], 132366
        )
        self.assertEqual(
            self.recommendation(features=old, subject="湖光山色", style="ink")["match"][
                "id"
            ],
            131335,
        )
        self.assertEqual(r["poems"][0], "autumn")
        self.assertEqual(
            self.recommendation(subject="湖光山色", style="baroque")["poems"],
            r["poems"],
        )
        for language in ["zh", "ja", "fr", "en"]:
            p = self.recommendation(language=language, subject="湖光山色")
            self.assertEqual(p["match"], r["match"])
            self.assertTrue(p["poems"])
            self.assertTrue(
                all(
                    item["lang"] == language
                    for item in main.POEMS
                    if item["id"] in p["poems"]
                )
            )
        self.assertEqual([], self.recommendation(language="none")["poems"])
        self.assertEqual([], self.recommendation(language="ja", tags=["几何"])["poems"])
        self.assertTrue(self.recommendation(language="ja", tags=["宁静"])["broadened"])

    def test_concurrent_style_requests(self):
        def choose(i):
            city = i % 2 == 0
            query = main.Query.model_validate(
                {
                    **self.analysis,
                    "subject": "城市天际线" if city else "湖光山色",
                    "style": "impasto" if city else "ink",
                }
            )
            return main.recommend(query)["match"]["id"]

        with ThreadPoolExecutor(max_workers=6) as pool:
            expected = [choose(0), choose(1)]
            self.assertNotEqual(expected[0], expected[1])
            self.assertEqual(list(pool.map(choose, range(48))), expected * 24)

    def test_all_scene_style_pairs(self):
        for name, subject in [
            ("lake", "自然风光"),
            ("street", "城市街景"),
            ("portrait", "人物"),
            ("cat", "宠物"),
            ("food", "美食"),
            ("architecture", "建筑"),
            ("flowers", "生活静物"),
        ]:
            f = (ROOT / f"public/samples/{name}.jpg").read_bytes()
            a = self.client.post(
                "/api/analyze", files={"file": (name + ".jpg", f)}
            ).json()
            for style in STYLES:
                m = self.recommendation(**a, style=style, subject=subject)["match"]
                self.assertEqual(m["style"], style)
                if style == "retro":
                    self.assertIsNone(m["id"])
                elif style == "impasto":
                    self.assertIn(NOTES[m["id"]][2], ("post", "impression"))
                else:
                    self.assertEqual(NOTES[m["id"]][2], style)
        self.assertEqual(0, main.counts("openai")["vision"])

    def test_local_focus_and_invalid_cloud_coordinates(self):
        scene = Image.new("RGB", (420, 280), "#81baf1")
        self.assertEqual(main.local_focus(scene), [0.5, 0.5])
        for x, y in [(47, 35), (365, 35), (55, 239), (372, 245)]:
            img = scene.copy()
            ImageDraw.Draw(img).ellipse(
                (x - 15, y - 15, x + 15, y + 15), fill="#d53626"
            )
            data = {"file": ("test.jpg", jpeg(img), "image/jpeg")}
            result = self.client.post("/api/analyze", files=data).json()["focus"]
            self.assertAlmostEqual(result[0], x / img.width, delta=0.035)
            self.assertAlmostEqual(result[1], y / img.height, delta=0.035)
        for bad in (None, [1], [-0.2, 0.1], "42"):
            with patch(
                "server.providers.visual_json",
                return_value={"tags": ["湖水"], "focus": bad},
            ):
                cloud = self.client.post(
                    "/api/analyze", files=data, data={"provider": "openai"}
                ).json()
                self.assertEqual(cloud["focus"], result)
                self.assertIn("湖水", cloud["tags"])

    def test_photo_checks(self):
        self.assertEqual(
            400,
            self.client.post(
                "/api/analyze", files={"file": ("wrong.jpg", b"not an image")}
            ).status_code,
        )
        buf = BytesIO()
        im = Image.new("RGB", (100, 200), "red")
        exif = Image.Exif()
        exif[274] = 6
        exif[270] = "private"
        im.save(buf, "JPEG", exif=exif)
        cleaned = sanitized(buf.getvalue())
        self.assertEqual(cleaned.size, (200, 100))
        self.assertNotIn(b"private", jpeg(cleaned))
        self.assertEqual(
            403,
            self.client.post(
                "/api/analyze",
                files=self.file,
                headers={"Origin": "https://example.org"},
            ).status_code,
        )

    def test_limits_and_no_keys(self):
        self.assertNotIn("test-only-placeholder", self.client.get("/api/settings").text)
        services = self.client.get("/api/settings").json()
        self.assertEqual(set(services), {"openai", "deepseek"})
        self.assertEqual(services["deepseek"]["vision"], "deepseek-flash")
        self.assertEqual(services["deepseek"]["cost"]["currency"], "CNY")
        with patch.object(main, "LIMIT", 1):
            main.counts("openai", "image")
            r = self.client.post(
                "/api/analyze", files=self.file, data={"provider": "openai"}
            )
            self.assertEqual(429, r.status_code)
            self.assertEqual(main.counts("deepseek")["image"], 0)
        with patch.dict("os.environ", {}, clear=True):
            self.assertEqual(
                400,
                self.client.post(
                    "/api/analyze", files=self.file, data={"provider": "deepseek"}
                ).status_code,
            )

    def test_daily_budget_reservations(self):
        with patch.dict(
            "os.environ",
            {
                "OPENAI_VISION_ESTIMATE": "0.007",
                "OPENAI_IMAGE_ESTIMATE": "0.8",
                "OPENAI_DAILY_BUDGET": "0.807",
            },
        ):
            main.counts("openai", "vision")
            main.counts("openai", "image")
            r = self.client.post(
                "/api/analyze", files=self.file, data={"provider": "openai"}
            )
            self.assertEqual(429, r.status_code)
            self.assertEqual(main.counts("openai")["vision"], 1)
            self.assertEqual(main.counts("deepseek")["image"], 0)

    def analyze_for_paint(self, provider="openai", paint_provider="openai"):
        return self.client.post(
            "/api/analyze",
            files=self.file,
            data={"provider": provider, "paint_provider": paint_provider},
        )

    def use_paint_hold(self, token, provider="openai"):
        return self.client.post(
            "/api/paint",
            files=self.file,
            data={
                "style": "impasto",
                "work_id": 125234,
                "provider": provider,
                "reservation": token,
            },
        )

    def test_joint_check_before_vision_same_or_different_provider(self):
        with patch("server.providers.analyze") as analyze:
            with patch.object(main, "LIMIT", 1):
                self.assertEqual(self.analyze_for_paint().status_code, 429)
            with patch.dict(
                "os.environ",
                {
                    "OPENAI_DAILY_BUDGET": "0.80",
                    "OPENAI_IMAGE_ESTIMATE": "0.80",
                    "OPENAI_VISION_ESTIMATE": "0.01",
                },
            ):
                self.assertEqual(self.analyze_for_paint().status_code, 429)
                with patch.dict("os.environ", {"OPENAI_DAILY_BUDGET": "0.79"}):
                    self.assertEqual(
                        self.analyze_for_paint("deepseek").status_code, 429
                    )
            with patch.dict("os.environ", {"OPENAI_API_KEY": ""}):
                self.assertEqual(self.analyze_for_paint("deepseek").status_code, 400)
            analyze.assert_not_awaited()
            for provider in ("deepseek", "openai"):
                self.assertEqual(main.counts(provider), {"vision": 0, "image": 0})
                with patch.object(main, "LIMIT", 1):
                    self.assertEqual(main.counts(provider, "image")["image"], 1)

    def test_joint_hold_same_provider_exact_budget_and_response_focus(self):
        painting = (ROOT / "public/samples/street-impasto.png").read_bytes()
        with (
            patch.dict(
                "os.environ",
                {
                    "OPENAI_DAILY_BUDGET": "0.81",
                    "OPENAI_IMAGE_ESTIMATE": "0.80",
                    "OPENAI_VISION_ESTIMATE": "0.01",
                },
            ),
            patch("server.providers.analyze", return_value=(["猫"], [0.13, 0.72])),
            patch("server.providers.edit_openai", return_value=painting) as edit,
        ):
            r = self.analyze_for_paint()
            self.assertEqual(r.status_code, 200)
            token = r.headers["X-Paint-Reservation"]
            self.assertEqual(main.counts("openai"), {"vision": 1, "image": 0})
            self.assertEqual(
                self.client.post(
                    "/api/illustrate", files=self.file, data={"style": "ink"}
                ).status_code,
                429,
            )
            self.assertEqual(
                self.client.post(
                    "/api/illustrate",
                    files=self.file,
                    data={"style": "ink", "reservation": token},
                ).status_code,
                409,
            )
            self.assertEqual(self.use_paint_hold(token, "deepseek").status_code, 409)
            result = self.use_paint_hold(token)
            self.assertEqual(result.status_code, 200)
            self.assertEqual(
                json.loads(result.headers["X-Painting-Focus"]),
                main.local_focus(sanitized(painting)),
            )
            self.assertEqual(self.use_paint_hold(token).status_code, 409)
            edit.assert_awaited_once()
            self.assertEqual(main.counts("openai"), {"vision": 1, "image": 1})

    def test_cross_provider_hold_is_atomic_and_charges_each_once(self):
        with (
            patch.object(main, "LIMIT", 1),
            patch(
                "server.providers.analyze", return_value=(["猫"], [0.2, 0.3])
            ) as analyze,
            patch(
                "server.providers.edit_openai",
                return_value=(ROOT / "public/samples/street-impasto.png").read_bytes(),
            ),
        ):
            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(
                    pool.map(lambda _: self.analyze_for_paint("deepseek"), range(2))
                )
            self.assertEqual(sorted(r.status_code for r in results), [200, 429])
            analyze.assert_awaited_once()
            token = next(r for r in results if r.status_code == 200).headers[
                "X-Paint-Reservation"
            ]
            self.assertEqual(
                self.client.post(
                    "/api/analyze", files=self.file, data={"provider": "openai"}
                ).status_code,
                429,
            )
            self.assertEqual(self.use_paint_hold(token).status_code, 200)
            self.assertEqual(main.counts("deepseek"), {"vision": 1, "image": 0})
            self.assertEqual(main.counts("openai"), {"vision": 0, "image": 1})

    def test_failed_cancelled_and_expired_paint_holds(self):
        with patch.object(main, "LIMIT", 3):
            with patch(
                "server.providers.analyze",
                side_effect=main.HTTPException(502, "model unavailable"),
            ):
                self.assertEqual(self.analyze_for_paint("deepseek").status_code, 502)
            with patch("server.providers.analyze", return_value=(["猫"], [0.1, 0.3])):
                first = self.analyze_for_paint("deepseek").headers[
                    "X-Paint-Reservation"
                ]
                for _ in range(2):
                    self.assertEqual(
                        self.client.post(
                            "/api/cancel-paint", data={"reservation": first}
                        ).status_code,
                        204,
                    )
                with patch.object(main, "time", return_value=100):
                    last = self.analyze_for_paint("deepseek").headers[
                        "X-Paint-Reservation"
                    ]
                with patch.object(main, "time", return_value=100 + main.HOLD_SECONDS):
                    for token in (first, last):
                        self.assertEqual(self.use_paint_hold(token).status_code, 409)
                for n in range(1, 4):
                    self.assertEqual(main.counts("openai", "image")["image"], n)

    def start_pair(self):
        return self.client.post(
            "/api/paint-pair",
            files=self.file,
            data={"work_id": 125234, "style": "impasto"},
        )

    def test_pair_checks_capacity_before_any_model_call(self):
        with patch("server.providers.edit_openai") as edit:
            with patch.object(main, "LIMIT", 1):
                self.assertEqual(self.start_pair().status_code, 429)
            with patch.dict(
                "os.environ",
                {
                    "OPENAI_DAILY_BUDGET": "1.59",
                    "OPENAI_IMAGE_ESTIMATE": "0.80",
                    "OPENAI_VISION_ESTIMATE": "0.01",
                },
            ):
                self.assertEqual(self.start_pair().status_code, 429)
            edit.assert_not_awaited()
        self.assertEqual(main.counts("openai"), {"vision": 0, "image": 0})

    def test_pair_reserves_then_charges_illustration_once(self):
        painting = (ROOT / "public/samples/street-impasto.png").read_bytes()
        output = (ROOT / "public/samples/flowers.jpg").read_bytes()
        with (
            patch.dict(
                "os.environ",
                {
                    "OPENAI_DAILY_BUDGET": "1.60",
                    "OPENAI_IMAGE_ESTIMATE": "0.80",
                    "OPENAI_VISION_ESTIMATE": "0.01",
                },
            ),
            patch("server.providers.edit_openai", return_value=painting) as edit,
            patch("server.providers.illustrate_openai", return_value=output) as draw,
        ):
            first = self.start_pair()
            self.assertEqual(first.status_code, 200)
            token = first.headers["X-Illustration-Reservation"]
            self.assertEqual(first.content, painting)
            self.assertEqual(main.counts("openai")["image"], 1)
            self.assertEqual(self.start_pair().status_code, 429)
            self.assertEqual(
                self.client.post(
                    "/api/analyze", files=self.file, data={"provider": "openai"}
                ).status_code,
                429,
            )
            files = {"file": ("work.png", painting, "image/png")}
            self.assertEqual(
                self.client.post(
                    "/api/illustrate",
                    files=files,
                    data={"style": "impasto"},
                ).status_code,
                429,
            )
            data = {"style": "impasto", "reservation": token}
            self.assertEqual(
                self.client.post("/api/illustrate", files=files, data=data).status_code,
                200,
            )
            self.assertEqual(
                self.client.post("/api/illustrate", files=files, data=data).status_code,
                409,
            )
            self.assertEqual(main.counts("openai")["image"], 2)
            edit.assert_awaited_once()
            draw.assert_awaited_once()

    def test_pair_releases_unused_call_on_failure(self):
        with (
            patch.object(main, "LIMIT", 2),
            patch("server.providers.edit_openai", return_value=self.file["file"][1]),
        ):
            # A rejected copy was still sent to the model.
            self.assertEqual(self.start_pair().status_code, 502)
            self.assertEqual(main.counts("openai")["image"], 1)
            self.assertEqual(main.counts("openai", "image")["image"], 2)

    def test_pair_cancellation_and_abandoned_holds(self):
        painting = (ROOT / "public/samples/street-impasto.png").read_bytes()
        with (
            patch.object(main, "LIMIT", 3),
            patch("server.providers.edit_openai", return_value=painting),
        ):
            held = self.start_pair().headers["X-Illustration-Reservation"]
            for _ in range(2):
                self.assertEqual(
                    self.client.post(
                        "/api/cancel-illustration", data={"reservation": held}
                    ).status_code,
                    204,
                )
            with patch.object(main, "time", return_value=100):
                other = self.start_pair().headers["X-Illustration-Reservation"]
                self.assertEqual(self.start_pair().status_code, 429)
            with patch.object(main, "time", return_value=100 + main.HOLD_SECONDS):
                for token in [held, other]:
                    self.assertEqual(
                        self.client.post(
                            "/api/illustrate",
                            files=self.file,
                            data={"style": "ink", "reservation": token},
                        ).status_code,
                        409,
                    )
                self.assertEqual(main.counts("openai", "image")["image"], 3)

    def test_pair_is_atomic_across_tabs(self):
        with (
            patch.object(main, "LIMIT", 2),
            patch(
                "server.providers.edit_openai",
                return_value=(ROOT / "public/samples/street-impasto.png").read_bytes(),
            ) as edit,
        ):
            with ThreadPoolExecutor(max_workers=2) as pool:
                responses = list(pool.map(lambda _: self.start_pair(), range(2)))
            self.assertEqual(sorted(r.status_code for r in responses), [200, 429])
            edit.assert_awaited_once()
            self.assertEqual(main.counts("openai")["image"], 1)

    def test_deepseek_estimate_and_override(self):
        with patch.dict(
            "os.environ",
            {
                "DEEPSEEK_VISION_ESTIMATE": "0.01",
                "DEEPSEEK_IMAGE_ESTIMATE": "0.02",
                "DEEPSEEK_DAILY_BUDGET": "0.025",
                "DEEPSEEK_MODEL": "alternate-flash",
            },
        ):
            main.counts("deepseek", "vision")
            cfg = self.client.get("/api/settings").json()["deepseek"]
            self.assertEqual(cfg["vision"], "alternate-flash")
            self.assertEqual(cfg["image"], "alternate-flash")
            r = self.client.post(
                "/api/paint",
                files=self.file,
                data={"provider": "deepseek", "work_id": 131335, "style": "ink"},
            )
            self.assertEqual(429, r.status_code)
            self.assertEqual(main.counts("deepseek"), {"vision": 1, "image": 0})

    def test_impasto_matches_oil_paintings_and_preserves_poems(self):
        urban = self.recommendation(
            subject="城市天际线", tags=["蓝色"], style="impasto"
        )
        self.assertIn(437310, [w["id"] for w in urban["candidates"]])
        self.assertIn("城市", NOTES[urban["match"]["id"]][3])
        for scene in ("城市天际线", "湖光山色", "人物", "宠物"):
            normal = self.recommendation(subject=scene)
            impasto = self.recommendation(subject=scene, style="impasto")
            self.assertEqual(impasto["match"]["style"], "impasto")
            self.assertEqual(normal["poems"], impasto["poems"])
        for path in ("paint-kit", "paint"):
            r = self.client.post(
                "/api/" + path,
                data={"provider": "openai", "style": "impasto", "work_id": 131335},
                files=self.file,
            )
            self.assertEqual(400, r.status_code)
        self.assertEqual(main.counts("openai")["image"], 0)

    def test_every_style_uses_an_original_drawing_brief(self):
        prompts = set()
        for style, (title, _, _) in STYLES.items():
            with self.subTest(style=style):
                choice = self.recommendation(subject="城市街景", style=style)["match"]
                result = self.client.post(
                    "/api/paint-kit",
                    files=self.file,
                    data={"style": choice["style"], "work_id": choice["id"] or 0},
                )
                with ZipFile(BytesIO(result.content)) as kit:
                    prompt = kit.read("prompt.txt").decode()
                    self.assertEqual(
                        "02-reference.jpg" in kit.namelist(), bool(choice["id"])
                    )
                for token in (
                    title,
                    "从空白画面起稿",
                    "禁止保留摄影底层",
                    "套滤镜",
                    "重新造型",
                ):
                    self.assertIn(token, prompt)
                if style == "pen":
                    self.assertIn("交叉线", prompt)
                if style == "watercolor":
                    self.assertIn("湿接", prompt)
                prompts.add(prompt)
        self.assertEqual(len(prompts), 11)

    def test_composition_for_every_catalog_and_automatic_style(self):
        styles = set(STYLES) | set(EXTRA)
        self.assertEqual(styles, set(COMPOSITION))
        self.assertEqual(styles, set(MEDIA))
        for column in (0, 1):
            self.assertEqual(
                len({pair[column] for pair in COMPOSITION.values()}), len(styles)
            )
        for style in styles:
            with self.subTest(style=style):
                full, miniature = COMPOSITION[style]
                brief = repaint_prompt(None, style)
                drawing = illustration_prompt(style)
                self.assertIn(full, brief)
                self.assertIn("禁止保留摄影底层", brief)
                self.assertIn(miniature, drawing)
                self.assertNotIn(full, drawing)
                self.assertIn("独立小构图", drawing)
                self.assertIn("眼睛、瞳孔与高光", drawing)
                self.assertIn("缩印全图", drawing)

    def test_rejects_photo_copies_without_retry(self):
        photo = sanitized(self.file["file"][1])
        self.assertTrue(looks_like_photo_copy(photo, photo.convert("L").convert("RGB")))
        self.assertTrue(
            looks_like_photo_copy(photo, photo.point(lambda n: 0.85 * n + 15))
        )
        self.assertFalse(
            looks_like_photo_copy(
                sanitized((ROOT / "public/samples/street.jpg").read_bytes()),
                sanitized((ROOT / "public/samples/street-impasto.png").read_bytes()),
            )
        )
        with patch("server.providers.edit_openai", return_value=jpeg(photo)) as call:
            r = self.client.post(
                "/api/paint",
                files=self.file,
                data={
                    "provider": "openai",
                    "work_id": 336318,
                    "style": "pen",
                },
            )
        self.assertEqual(r.status_code, 502)
        self.assertIn("调色", r.json()["detail"])
        call.assert_awaited_once()
        self.assertEqual(main.counts("openai")["image"], 1)

    def test_rejects_reduced_palette_and_a_pasted_poster_without_retry(self):
        painting = sanitized(self.file["file"][1])
        self.assertTrue(
            looks_like_photo_copy(painting, ImageOps.posterize(painting, 4))
        )
        copy = painting.copy()
        copy.thumbnail((768, 768))
        sheet = Image.new("RGB", (1024, 1024), "white")
        sheet.paste(copy, ((1024 - copy.width) // 2, (1024 - copy.height) // 2))
        png = BytesIO()
        sheet.save(png, "PNG")
        with patch(
            "server.providers.illustrate_openai", return_value=png.getvalue()
        ) as call:
            r = self.client.post(
                "/api/illustrate", files=self.file, data={"style": "watercolor"}
            )
        self.assertEqual(r.status_code, 502)
        self.assertIn("缩印", r.json()["detail"])
        call.assert_awaited_once()

    def test_control_bounds_before_dispatch(self):
        data = {"work_id": 125234, "style": "impasto", "provider": "openai"}
        with (
            patch("server.providers.edit_openai") as paint,
            patch("server.providers.illustrate_openai") as draw,
        ):
            for endpoint in ("paint", "paint-kit", "paint-pair", "illustrate"):
                for bad in (
                    {"expression": -1},
                    {"fidelity": 101},
                    {"fidelity": "abc"},
                    {"feedback": "unknown"},
                    {"feedback": ["palette", "palette"]},
                    *(
                        {"region": value}
                        for value in (
                            "bad",
                            "[0,0,1]",
                            "[0,0,1,1.5]",
                            "[false,0,1,1]",
                            "[0,0,NaN,1]",
                            "[0,0,0,1]",
                            "[0,1,1,0.4]",
                        )
                    ),
                ):
                    r = self.client.post(
                        "/api/" + endpoint, files=self.file, data={**data, **bad}
                    )
                    self.assertEqual(r.status_code, 422)
            paint.assert_not_awaited()
            draw.assert_not_awaited()
        self.assertEqual(main.counts("openai")["image"], 0)

    def test_feedback_in_all_media_and_guide(self):
        for style in MEDIA:
            self.assertNotIn("本次重绘优先调整", repaint_prompt(None, style))
            for issue, direction in REVISIONS.items():
                controls = main.PaintControls(feedback=(issue,))
                prompt = repaint_prompt(None, style, controls)
                self.assertIn(direction, prompt)
                self.assertEqual(sum(d in prompt for d in REVISIONS.values()), 1)
                self.assertIn(MEDIA[style], prompt)
        with patch(
            "httpx.AsyncClient.post", return_value=chat_response(json.dumps(GUIDE))
        ) as call:
            response = self.client.post(
                "/api/paint",
                files=self.file,
                data={
                    "work_id": 0,
                    "provider": "deepseek",
                    "style": "pen",
                    "feedback": ["marks", "subject"],
                },
            )
        self.assertEqual(response.status_code, 200, response.text)
        prompt = call.call_args.kwargs["json"]["messages"][0]["content"][0]["text"]
        for key in ("marks", "subject"):
            self.assertIn(REVISIONS[key], prompt)

    def test_critique_uses_two_ordered_images_and_one_vision_call(self):
        files = {
            **self.file,
            "painting": (
                "street.png",
                (ROOT / "public/samples/street-impasto.png").read_bytes(),
                "image/png",
            ),
        }
        review = {
            "summary": "山脊轮廓清晰，但近岸的笔触过细。",
            "issues": ["marks", "photo"],
        }
        for provider in ("openai", "deepseek"):
            data = {"work_id": 125234, "style": "impasto", "provider": provider}
            with patch(
                "httpx.AsyncClient.post", return_value=chat_response(json.dumps(review))
            ) as call:
                r = self.client.post("/api/critique", files=files, data=data)
            self.assertEqual(r.status_code, 200, r.text)
            self.assertEqual(r.json(), review)
            call.assert_awaited_once()
            self.assertTrue(call.call_args.args[0].endswith("/chat/completions"))
            body = call.call_args.kwargs["json"]
            self.assertEqual(body["model"], main.providers.selected(provider)["vision"])
            prompt, before, after = body["messages"][0]["content"]
            self.assertIn("莫奈", prompt["text"])
            self.assertIn(MEDIA["impasto"], prompt["text"])
            for sent, key in [(before, "file"), (after, "painting")]:
                self.assertEqual(
                    sent["image_url"]["url"],
                    main.providers.encoded(jpeg(sanitized(files[key][1]), 768)),
                )
            self.assertEqual(main.counts(provider), {"vision": 1, "image": 0})

    def test_critique_validation_and_precheck_before_dispatch(self):
        files = {**self.file, "painting": self.file["file"]}
        data = {"work_id": 0, "style": "pen", "provider": "openai"}
        for images, params in (
            ({**files, "painting": ("bad", b"bad")}, data),
            (files, {**data, "style": "auto"}),
            (files, {**data, "work_id": 125234}),
            (files, {**data, "provider": "local"}),
        ):
            r = self.client.post("/api/critique", files=images, data=params)
            self.assertIn(r.status_code, (400, 422))
        with patch.dict(
            "os.environ",
            {
                "OPENAI_DAILY_BUDGET": "0.01",
                "OPENAI_VISION_ESTIMATE": "0.02",
                "OPENAI_IMAGE_ESTIMATE": "0.04",
            },
        ):
            r = self.client.post("/api/critique", files=files, data=data)
            self.assertEqual(r.status_code, 429)
        self.assertEqual(main.counts("openai")["vision"], 0)
        with patch.object(main, "LIMIT", 1):
            main.counts("openai", "image")
            self.assertEqual(
                self.client.post("/api/critique", files=files, data=data).status_code,
                429,
            )
        self.assertEqual(main.counts("openai")["vision"], 0)

    def test_malformed_review_is_not_retried_or_passed_to_paint(self):
        files = {**self.file, "painting": self.file["file"]}
        data = {"work_id": 0, "style": "ink", "provider": "deepseek"}
        for summary, issues in [
            (" ", []),
            ("画面", ["other"]),
            ("画面", ["marks", "marks"]),
            ("画面", "photo"),
            ("a" * 241, []),
        ]:
            with patch(
                "server.providers.visual_json",
                return_value={"summary": summary, "issues": issues},
            ) as call:
                r = self.client.post("/api/critique", files=files, data=data)
            call.assert_awaited_once()
            self.assertEqual(r.status_code, 502)
        with patch(
            "server.providers.visual_json",
            return_value={"summary": "水墨留白得当。", "issues": []},
        ):
            r = self.client.post("/api/critique", files=files, data=data)
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json()["issues"], [])
        self.assertEqual(main.counts("deepseek"), {"vision": 6, "image": 0})

    def test_control_extremes_preserve_identity_and_require_repainting(self):
        for style in MEDIA:
            low = repaint_prompt(None, style, main.PaintControls(0, 0))
            high = repaint_prompt(None, style, main.PaintControls(100, 100))
            self.assertIn("克制的小笔", low)
            self.assertIn("概括轮廓内部细节", low)
            self.assertIn("大胆的大形", high)
            self.assertIn("面部特征", high)
            for prompt in (low, high):
                self.assertIn("数量、身份和空间关系", prompt)
                self.assertIn("禁止保留摄影底层", prompt)

    def test_export_matches_model_request_without_calling_a_model(self):
        data = {
            "work_id": 125234,
            "style": "impasto",
            "expression": 90,
            "fidelity": 35,
            "region": "[0,0.12,0.55,1]",
            "feedback": list(REVISIONS),
        }
        with patch.dict("os.environ", {}, clear=True):
            r = self.client.post("/api/paint-kit", files=self.file, data=data)
        self.assertEqual(200, r.status_code)
        self.assertEqual("no-store", r.headers["cache-control"])
        self.assertEqual(main.counts("openai")["image"], 0)
        self.assertEqual(main.counts("deepseek")["image"], 0)
        with ZipFile(BytesIO(r.content)) as kit:
            self.assertEqual(
                kit.namelist(), ["01-photo.jpg", "02-reference.jpg", "prompt.txt"]
            )
            prompt = kit.read("prompt.txt").decode()
            for marker in (
                *REVISIONS.values(),
                "转绘强度 90/100",
                "主体保真度 35/100",
                "横向 0.0% 至 55.0%",
                "纵向 12.0% 至 100.0%",
                "莫奈",
                "普尔维尔的低潮",
                "刮刀",
                "第一张照片",
                "第二张图",
                "地平线",
                "禁止保留摄影底层",
            ):
                self.assertIn(marker, prompt)
            images = [kit.read(key) for key in kit.namelist()[:2]]
        self.assertEqual(images[0], jpeg(sanitized(self.file["file"][1])))
        self.assertNotEqual(*images)
        fake = httpx.Response(
            200,
            json={
                "data": [
                    {
                        "b64_json": base64.b64encode(
                            (ROOT / "public/samples/street-impasto.png").read_bytes()
                        ).decode()
                    }
                ]
            },
            request=httpx.Request("POST", "https://api.openai.com/v1/images/edits"),
        )
        with (
            patch.dict("os.environ", {"OPENAI_IMAGE_MODEL": "gpt-image-2"}),
            patch("httpx.AsyncClient.post", return_value=fake) as call,
        ):
            r = self.client.post(
                "/api/paint", files=self.file, data={**data, "provider": "openai"}
            )
        self.assertEqual(200, r.status_code)
        args = call.call_args.kwargs
        self.assertEqual([f[1][1] for f in args["files"]], images)
        self.assertEqual(args["data"]["prompt"], prompt)
        self.assertEqual(args["data"]["quality"], "high")
        self.assertEqual(args["data"]["size"], "1536x1024")
        self.assertEqual(main.counts("openai")["image"], 1)

    def test_no_phantom_reference_and_canvas_proportions(self):
        r = self.client.post(
            "/api/paint-kit", files=self.file, data={"work_id": 0, "style": "retro"}
        )
        with ZipFile(BytesIO(r.content)) as kit:
            self.assertEqual(kit.namelist(), ["01-photo.jpg", "prompt.txt"])
            self.assertNotIn("第二张图", kit.read("prompt.txt").decode())
        for w, h in [
            (123, 345),
            (512, 512),
            (3200, 1900),
            (800, 600),
            (600, 800),
            (900, 30),
        ]:
            photo = Image.new("RGB", (w, h))
            x, y = map(int, canvas_size(photo, "gpt-image-2").split("x"))
            self.assertEqual(x % 16 + y % 16, 0)
            self.assertLessEqual(max(x, y) / min(x, y), 3)
            if max(w, h) <= min(w, h) * 3:
                self.assertLess(abs((x / y) / (w / h) - 1), 0.016)
            self.assertEqual(canvas_size(photo, "custom"), "auto")

    def test_two_providers_actual_payloads(self):
        sent = []
        painted = (ROOT / "public/samples/street-impasto.png").read_bytes()

        async def capture(_client, url, **options):
            sent.append((url, options))
            if "completions" in url:
                if len(options["json"]["messages"][0]["content"]) == 3:
                    return chat_response(json.dumps(GUIDE))
                return chat_response(
                    json.dumps(
                        {"tags": ["湖水", "unknown", "山峰"], "focus": [0.2, 0.8]}
                    )
                )
            payload = {"data": [{"b64_json": base64.b64encode(painted).decode()}]}
            return httpx.Response(200, json=payload, request=httpx.Request("POST", url))

        with patch("httpx.AsyncClient.post", capture):
            for provider in ["openai", "deepseek"]:
                r = self.client.post(
                    "/api/analyze", data={"provider": provider}, files=self.file
                )
                self.assertEqual(200, r.status_code, r.text[:80])
                self.assertEqual([0.2, 0.8], r.json()["focus"])
                self.assertNotIn("unknown", r.json()["tags"])
                r = self.client.post(
                    "/api/paint",
                    files=self.file,
                    data={"work_id": 131335, "provider": provider, "style": "ink"},
                )
                self.assertEqual(r.status_code, 200, r.content[:80])
                if provider == "openai":
                    self.assertEqual(r.content, painted)
                else:
                    self.assertEqual(
                        r.json(), {"guide": GUIDE, "model": "deepseek-flash"}
                    )
        self.assertEqual(len(sent), 4)
        self.assertTrue(sent[1][0].endswith("/images/edits"))
        self.assertEqual(len(sent[1][1]["files"]), 2)
        self.assertIn("江南春霭", sent[1][1]["data"]["prompt"])
        for prompt in (
            sent[1][1]["data"]["prompt"],
            sent[3][1]["json"]["messages"][0]["content"][0]["text"],
        ):
            self.assertIn("湿墨点苔", prompt)
            self.assertIn("石涛", prompt)
        for url, options in sent[:2]:
            self.assertTrue(url.startswith("https://api.openai.com/v1/"))
            self.assertEqual(
                options["headers"]["Authorization"], "Bearer test-only-placeholder-1"
            )
        self.assertNotIn("thinking", sent[0][1]["json"])
        for number, (url, options) in enumerate(sent[2:], start=1):
            self.assertEqual(url, "https://api.deepseek.com/chat/completions")
            self.assertEqual(
                options["headers"]["Authorization"], "Bearer test-only-placeholder-2"
            )
            body = options["json"]
            self.assertEqual(body["model"], "deepseek-flash")
            self.assertEqual(body["thinking"], {"type": "disabled"})
            self.assertEqual(body["response_format"], {"type": "json_object"})
            blocks = body["messages"][0]["content"]
            self.assertEqual(
                [b["type"] for b in blocks], ["text"] + ["image_url"] * number
            )
            for b in blocks[1:]:
                self.assertTrue(
                    b["image_url"]["url"].startswith("data:image/jpeg;base64,")
                )
        self.assertIn("江南春霭", blocks[0]["text"])
        images = [
            base64.b64decode(b["image_url"]["url"].split(",")[1]) for b in blocks[1:]
        ]
        self.assertEqual(images[0], jpeg(sanitized(self.file["file"][1]), 1024))
        self.assertEqual(
            images[1],
            jpeg(sanitized((ROOT / "public/art/131335.jpg").read_bytes(), 1280), 1024),
        )
        self.assertEqual(main.counts("deepseek"), {"vision": 1, "image": 1})

    def test_poster_uses_validated_art_direction(self):
        with patch("server.providers.illustrate_openai") as draw:
            invalid = self.client.post(
                "/api/illustrate",
                files=self.file,
                data={"work_id": 136510, "style": "pen"},
            )
            self.assertEqual(invalid.status_code, 400)
            draw.assert_not_awaited()
            self.assertEqual(main.counts("openai")["image"], 0)
        for number, label in [(436535, "顺形弧笔"), (135185, "平行斜笔")]:
            ref = main.reference(number, "impasto")
            brief = illustration_prompt("impasto", work=ref)
            self.assertIn(label, brief)
            self.assertIn("刮刀", brief)
            self.assertNotIn("第二张图", brief)
            self.assertNotIn(ref["title"], brief)

    def test_poster_uses_only_the_completed_painting(self):
        painting = (ROOT / "public/samples/street-impasto.png").read_bytes()
        mock = (ROOT / "public/samples/flowers.jpg").read_bytes()
        files = {"file": ("painting.png", painting, "image/png")}
        response = httpx.Response(
            200,
            json={"data": [{"b64_json": base64.b64encode(mock).decode()}]},
            request=httpx.Request("POST", "https://example.org"),
        )
        with patch("httpx.AsyncClient.post", return_value=response) as request:
            for style in ["auto", "unlisted"]:
                invalid = self.client.post(
                    "/api/illustrate", files=files, data={"style": style}
                )
                self.assertEqual(invalid.status_code, 400)
            request.assert_not_called()
            r = self.client.post(
                "/api/illustrate",
                files=files,
                data={
                    "style": "impasto",
                    "work_id": 125234,
                    "expression": 35,
                    "fidelity": 95,
                    "region": "[0.23,0.13,0.76,0.95]",
                },
            )
            self.assertEqual((r.status_code, r.content == mock), (200, True))
            request.assert_awaited_once()
            kwargs = request.call_args.kwargs
            self.assertEqual(len(kwargs["files"]), 1)
            self.assertEqual(kwargs["files"][0][1][1], jpeg(sanitized(painting), 1536))
            self.assertIn("横向碎笔", kwargs["data"]["prompt"])
            self.assertIn("转绘强度 35/100", kwargs["data"]["prompt"])
            self.assertIn("主体保真度 95/100", kwargs["data"]["prompt"])
            self.assertIn("横向 23.0% 至 76.0%", kwargs["data"]["prompt"])
            self.assertIn("关键动作", kwargs["data"]["prompt"])
            self.assertIn("眼睛、瞳孔与高光", kwargs["data"]["prompt"])
            self.assertIn("禁止用不规则裁切", kwargs["data"]["prompt"])
            self.assertIn("刮刀", kwargs["data"]["prompt"])
            self.assertEqual(kwargs["data"]["size"], "1024x1024")
        self.assertEqual(main.counts("openai"), {"vision": 0, "image": 1})

    def test_deepseek_without_reference(self):
        with patch(
            "httpx.AsyncClient.post", return_value=chat_response(json.dumps(GUIDE))
        ) as request:
            r = self.client.post(
                "/api/paint",
                files=self.file,
                data={
                    "provider": "deepseek",
                    "work_id": 0,
                    "style": "retro",
                    "expression": 75,
                    "fidelity": 90,
                },
            )
            self.assertEqual(200, r.status_code)
            blocks = request.call_args.kwargs["json"]["messages"][0]["content"]
            self.assertEqual(len(blocks), 2)
            self.assertIn("复古未来", blocks[0]["text"])
            self.assertIn("转绘强度 75/100", blocks[0]["text"])
            self.assertIn("主体保真度 90/100", blocks[0]["text"])
            self.assertNotIn("第二张图", blocks[0]["text"])

    def test_deepseek_invalid_parameters_do_not_trigger_fallback(self):
        for raw in [
            "",
            "{}",
            json.dumps({**GUIDE, "stroke": 0}),
            json.dumps({**GUIDE, "palette": [[0, 0, 256]] * 3}),
        ]:
            with (
                self.subTest(raw=raw),
                patch(
                    "httpx.AsyncClient.post", return_value=chat_response(raw)
                ) as request,
            ):
                r = self.client.post(
                    "/api/paint",
                    files=self.file,
                    data={"provider": "deepseek", "work_id": 131335, "style": "ink"},
                )
                self.assertEqual(r.status_code, 502)
                request.assert_awaited_once()
        self.assertEqual(main.counts("openai")["image"], 0)

    def test_errors_no_automatic_retry(self):
        r = self.client.post(
            "/api/paint",
            files=self.file,
            data={"work_id": 131335, "provider": "deepseek", "style": "retro"},
        )
        self.assertEqual(400, r.status_code)
        response = httpx.Response(
            401,
            json={"message": "private"},
            request=httpx.Request("POST", "https://example.org"),
        )
        with patch("httpx.AsyncClient.post", return_value=response) as request:
            r = self.client.post(
                "/api/analyze", files=self.file, data={"provider": "deepseek"}
            )
            self.assertEqual(502, r.status_code)
            self.assertNotIn("private", r.text)
            request.assert_awaited_once()
        self.assertEqual(0, main.counts("openai")["vision"])


if __name__ == "__main__":
    unittest.main()
