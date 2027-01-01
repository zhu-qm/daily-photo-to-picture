"""Features of a local, metadata-free image. No face identity inference."""

import colorsys
import json
from io import BytesIO

from PIL import Image, ImageChops, ImageFilter, ImageOps, ImageStat

from .catalog import NOTES, compatible
from .poems import POEMS
from .semantic import similarities

SUBJECTS = {
    "自然风光": "自然 远山 天空",
    "城市街景": "城市 街道 建筑",
    "人物": "人物 人像",
    "宠物": "宠物 动物",
    "美食": "美食 餐具 桌面",
    "建筑": "建筑 透视 线条",
    "生活静物": "静物 室内 桌面",
    "湖光山色": "湖水 远山 山峰 自然 水面",
    "猫": "猫 宠物 动物",
    "狗": "狗 宠物 动物",
    "花卉": "花卉 花园 春天",
    "海边": "大海 海岸 水面",
    "城市天际线": "城市 天际线 高楼 建筑",
    "夜景": "夜晚 暗调",
}
WORDS = sorted(
    set(" ".join(r[3] for r in NOTES.values()).split()).union(
        *(p["tags"] + p["mood"] for p in POEMS), *(v.split() for v in SUBJECTS.values())
    )
)


def sanitized(data, side=2048):
    with Image.open(BytesIO(data)) as raw:
        if (
            raw.format not in ("JPEG", "PNG", "WEBP")
            or raw.width * raw.height > 48000000
            or max(raw.size) > 16000
        ):
            raise ValueError
        raw.draft("RGB", (side, side))
        im = ImageOps.exif_transpose(raw)
        im.thumbnail((side, side), Image.Resampling.LANCZOS)
        if "A" in im.getbands() or "transparency" in im.info:
            im = im.convert("RGBA")
            base = Image.new("RGB", im.size, "white")
            base.paste(im, mask=im.getchannel("A"))
            im = base
        im = im.convert("RGB")
        im.info.clear()
        return im


def jpeg(im, side=2048):
    copy = im.copy()
    copy.thumbnail((side, side))
    out = BytesIO()
    copy.save(out, format="JPEG", quality=93)
    return out.getvalue()


def local_focus(photo):
    """Estimate a visual focal point, without assuming a semantic subject."""
    size = 72
    small = photo.resize((size, size), Image.Resampling.BOX)

    def contrast(radius):
        blurred = small.filter(ImageFilter.GaussianBlur(radius))
        r, g, b = ImageChops.difference(small, blurred).split()
        return ImageChops.lighter(ImageChops.lighter(r, g), b)

    # Pool short edges and broader colour changes. Favour a cluster over
    # isolated noise, and use the centre as a tie breaker on repeated patterns.
    energy = Image.blend(contrast(1.8), contrast(7), 0.65)
    density = energy.filter(ImageFilter.GaussianBlur(5))
    if density.getextrema()[1] < 5:
        return [0.5, 0.5]
    peak = max(
        ((x, y) for y in range(size) for x in range(size)),
        key=lambda p: (
            density.getpixel(p)
            * (1 - sum(((v + 0.5) / size - 0.5) ** 2 for v in p) * 0.65)
        ),
    )
    sx = sy = weight = 0
    for y in range(max(0, peak[1] - 9), min(size, peak[1] + 10)):
        for x in range(max(0, peak[0] - 9), min(size, peak[0] + 10)):
            value = energy.getpixel((x, y))
            sx += (x + 0.5) * value
            sy += (y + 0.5) * value
            weight += value
    return [round(v / (weight * size), 4) for v in (sx, sy)] if weight else [0.5, 0.5]


def visual(value):
    if isinstance(value, Image.Image):
        rgb = value.resize((120, 120))
    else:
        with Image.open(value) as im:
            rgb = im.convert("RGB").resize((120, 120))
    grey = rgb.convert("L")
    edges = grey.filter(ImageFilter.FIND_EDGES).crop((2, 2, 118, 118))
    tones = rgb.quantize(colors=6)
    pal = tones.getpalette()
    palette = [
        pal[i * 3 : i * 3 + 3] for _, i in sorted(tones.getcolors(), reverse=True)
    ]
    return {
        "colors": list(rgb.resize((3, 3)).tobytes()),
        "values": list(grey.resize((4, 4)).tobytes()),
        "lines": list(edges.resize((4, 4)).tobytes()),
        "texture": round(ImageStat.Stat(edges).mean[0]),
        "palette": palette,
    }


def local_tags(v):
    tags = []
    r, _g, b = [sum(v["colors"][i::3]) / 9 for i in range(3)]
    y = sum(v["values"]) / 16
    tags.append("明亮" if y > 148 else "暗调" if y < 92 else "宁静")
    tags.append("暖光" if r > b + 7 else "清冷" if b > r + 7 else "宁静")
    if v["texture"] > 58:
        tags.append("线条")
    for color in v["palette"][:3]:
        h, s, _ = colorsys.rgb_to_hsv(*color)
        if s > 0.23 and 0.19 < h < 0.46:
            tags.append("自然")
        if s > 0.28 and 0.51 < h < 0.71:
            tags.append("蓝色")
    return list(dict.fromkeys(tags))


def similarity(a, b):
    def diff(k):
        return sum(abs(i - j) for i, j in zip(a[k], b[k])) / len(a[k])

    def layout(x):
        mean = sum(x) / len(x)
        return [n - mean for n in x]

    space = (
        sum(abs(i - j) for i, j in zip(layout(a["values"]), layout(b["values"]))) / 16
    )
    return (
        1 - min(space / 86, 1),
        1 - min(diff("lines") / 80, 1),
        1 - min(diff("colors") / 160, 1),
    )


# Lighting, colour and atmosphere describe many unrelated objects. Never
# let several such words outrank a concrete match by themselves.
MOOD = frozenset(
    [
        "自然",
        "宁静",
        "明亮",
        "暖光",
        "线条",
        "暗调",
        "侧光",
        "室内",
        "天空",
        "清冷",
        "蓝色",
        "红色",
        "阳光",
    ]
)
SCENE_TERMS = {
    "猫": {"猫"},
    "狗": {"狗"},
    "宠物": {"猫", "狗", "宠物"},
    "美食": {"美食", "水果", "食物", "面包", "甜点", "餐具"},
    "人物": {"人物", "人像", "孩子"},
    "花卉": {"花卉", "花朵"},
    "建筑": {"建筑", "拱门", "教堂", "房屋", "桥"},
    "城市街景": {"城市", "街道", "天际线"},
    "城市天际线": {"城市", "天际线", "高楼"},
    "生活静物": {"静物", "杯子", "餐具", "咖啡"},
    "海边": {"海岸", "大海", "海滩", "海浪", "港口"},
    "自然风光": {"山峰", "远山", "乡野", "树林", "山林", "湖水"},
    "湖光山色": {"湖水", "山峰", "远山"},
    "夜景": {"夜晚", "月亮"},
}


def candidates(db):
    return [
        (json.loads(raw), json.loads(features))
        for raw, features in db.execute("SELECT info,visual FROM works ORDER BY id")
    ]


def rank(records, v, tags, style, subject="", *, manual=False):
    records = tuple(records)
    semantic = similarities(records, v)
    ranked = []
    priority = SCENE_TERMS.get(subject, set())
    if not priority:
        for precise in ("猫", "狗", "花卉", "美食", "天际线", "夜晚", "人像"):
            if precise in tags:
                priority = {precise}
                break
    for item, ref in records:
        if not compatible(style, item):
            continue
        shared = [w for w in item["tags"] if w in tags]
        concrete = [w for w in shared if w not in MOOD]
        shape, edges, color = similarity(v, ref)
        visual_score = shape * 1.7 + edges * 0.85 + color * 1.45
        aligned = bool(priority.intersection(item["tags"]))
        # Prefer the requested subject when available. Bound the contribution
        # of related words so long catalogue entries get no unlimited bonus.
        score = visual_score + min(0.45, 0.15 * (len(shared) - len(concrete)))
        if concrete:
            score += 2.4 + min(3, len(concrete) - 1) * 0.75
        if aligned:
            score += 3.5
            if manual or not subject:
                # Prefer explicit user subjects and precise vision tags over
                # conflicting embeddings. Local inferred scenes remain softer.
                score += 10.0
        affinity = semantic.get(item["id"])
        if affinity is not None:
            score += 9.0 * min(0.5, max(-0.1, affinity))
        aspects = ["明暗布局", "纹理疏密", "色彩关系"]
        likeness = aspects[max(range(3), key=[shape, edges, color].__getitem__)]
        if priority and not aligned:
            why = f"局部相似 · 题材有差异，主要借鉴{likeness}与画法。"
        elif affinity is not None and affinity >= 0.25 and aligned:
            cue = "、".join(concrete[:2]) or "题材"
            why = f"{cue}与原作呼应，画面内容和{likeness}也相近。"
        elif concrete:
            why = "、".join(concrete[:3]) + f"与原作呼应，{likeness}也相近。"
        elif aligned:
            why = f"题材接近，主要参考{likeness}与画法。"
        else:
            why = f"局部相似 · 主要参考{likeness}，题材尚未确认。"
        ranked.append(
            (
                score,
                {
                    "id": item["id"],
                    "style": style if style != "auto" else item["style"],
                    "reason": why,
                    "palette": ref["palette"],
                },
            )
        )
    return sorted(ranked, key=lambda pair: (-pair[0], pair[1]["id"]))


def recommendations(records, v, tags, style, subject="", *, manual=False):
    ranked = rank(records, v, tags, style, subject, manual=manual)
    choices = [item for _, item in ranked[:3]]
    first = (
        choices[0]
        if choices
        else {
            "id": None,
            "style": style,
            "reason": "该流派暂缺可用原作，仅按流派转绘。",
            "palette": [],
        }
    )
    return {"match": first, "candidates": choices}


def match(records, v, tags, style, subject=""):
    return recommendations(records, v, tags, style, subject)["match"]
