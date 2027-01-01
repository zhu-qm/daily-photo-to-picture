"""Drawing directions inferred from our catalogue notes. Parameters are
renderer settings, not measurements of an artist's actual tools.
"""

from dataclasses import asdict, dataclass

from PIL import Image, ImageFilter


def measure(image):
    """Two bounded proxies from the digitisation, without storing any patches."""
    import numpy as np

    grey = image.convert("L")
    grey.thumbnail((480, 480), Image.Resampling.LANCZOS)
    if min(grey.size) < 16:
        return {}

    # Exclude the border. Compare fine detail with a broader band to reduce
    # sensitivity to the contrast of the reproduction.
    def pixels(im):
        return np.asarray(im, dtype=np.float32)[3:-3, 3:-3]

    base = pixels(grey)
    mid = pixels(grey.filter(ImageFilter.GaussianBlur(1.25)))
    soft = pixels(grey.filter(ImageFilter.GaussianBlur(4)))
    fine = np.abs(base - mid).mean()
    broad = np.abs(mid - soft).mean()
    # Doubled angles describe parallel marks independent of their direction.
    # Use their concentration in small neighbourhoods, not the angle itself:
    # the sitter's features and the horizon must come from the new photograph.
    y, x = np.gradient(base - soft)

    def tiles(arr):
        h, w = (d // 10 for d in arr.shape)
        return arr[: h * 10, : w * 10].reshape(h, 10, w, 10).sum(axis=(1, 3))

    pairs = np.hypot(tiles(x * x - y * y), tiles(2 * x * y))
    energy = tiles(x * x + y * y)
    return {
        "fine": round(float(fine / (fine + broad + 0.1)), 4),
        "coherence": round(float(pairs.sum() / (energy.sum() + 1)), 4),
    }


@dataclass(frozen=True)
class Method:
    label: str
    instruction: str
    motion: str
    # Multipliers relative to the selected medium, at the middle painting pass.
    length: float = 1
    width: float = 1
    spacing: float = 1
    bend: float = 1
    load: float = 1
    softness: float = 0.25
    color: float = 1


# The same artist may require very different methods in different media.
# Method(label, instruction, motion, length, width, spacing, bend, load,
#        softness, color). Defaults are neutral multipliers except softness.
# fmt: off
METHODS = {
    "light": Method("横向碎笔", "把大色面拆成错落的横向短笔。冷暖两笔并排留缝，在反光处穿插细长亮笔，轮廓间歇融入邻色。","flick",1.32,0.78,0.85,0.7,0.86,0.42,1.35),
    "street": Method("交错短排笔", "先归并冷暖灰的大面，再让成组短竖笔与斜笔交错。受光边断续提亮，向远处收小笔距。","cross",0.84,0.91,0.78,0.42,1.12,0.17,0.8),
    "petal": Method("柔边叠色", "用圆转的轻笔交叠暖色半调与冷色反光，柔化暗边，只在焦点落几笔清晰重色。","arc",0.94,1.18,0.82,1.3,0.62,0.83,0.79),
    "sky": Method("横铺与竖点", "大笔横铺低饱和灰蓝，保留大段平静色面，用几笔短竖点压住近处的重心。","level",1.65,1.04,1.13,0.4,0.81,0.48,0.58),
    "slip": Method("斜向扫笔", "以倾斜的长短笔穿过中间调，沿轮廓转折减压提笔，亮部留出底色。","slant",1.43,0.74,0.94,1.2,0.9,0.39,0.89),
    "plane": Method("宽笔切面", "从暗形起笔，一次落下完整的宽色面。让利落的亮边和融入暗部的轮廓交替出现。","plane",1.18,1.39,1.18,0.16,1.1,0.13,0.68),
    "current": Method("顺形弧笔", "把颜料拉成一束束有起伏的弧线。沿不同物体分别改向，暗笔立骨，短而厚的亮笔顺着转折挑起。","curl",1.47,0.7,0.82,1.64,1.48,0.09,1.19),
    "build": Method("平行斜笔", "沿结构铺出几组平直斜笔，每逢体面转向再改变倾角。用冷暖邻色搭起体积，保留笔腹压出的方边。","facet",0.98,1.21,0.92,0.13,0.91,0.11,0.83),
    "dots": Method("分色点簇", "以同明度的冷暖小点成簇塑形，交界处改变点距。明部透底，暗部加密，点群服从大形。","dot",0.56,0.83,0.64,0.07,0.77,0.18,1.45),
    "flat": Method("长弧围色", "先用克制的深色长弧界定相邻形体，再在内部归并大块平色，减少零碎明暗。","plane",1.23,1.54,1.27,0.61,0.55,0.17,0.74),
    "mosaic": Method("并置色片", "用大小参差的色片拼出大形，穿插短竖笔，在阴影里保留亮色间隙。","tile",0.75,1.19,0.86,0.24,0.96,0.19,1.14),
    "glaze": Method("薄层罩染", "先用细笔定下转折，以多层薄色逐渐收拢明暗，保留半调和少量清晰边缘。","arc",1.06,0.87,0.83,0.85,0.49,0.89,0.66),
    "gold": Method("暗薄亮厚", "暗部用薄色连成一片，受光面以短而饱满的亮色堆起，笔腹拖开后在边缘收住。","plane",1.06,1.33,1.06,0.5,1.55,0.42,0.86),
    "pearl": Method("柔光点染", "用柔和的冷暖半调连接明暗，减少轮廓硬线。小而集中的亮点只落在受光转折处。","glint",0.78,0.88,0.81,0.7,0.67,0.74,0.63),
    "pin": Method("细笔提光", "在连续的深色底上沿物象细写质感。微小的高光疏密有别，只点亮少数关键边缘。","glint",0.73,0.72,0.75,0.64,1.05,0.24,0.82),
    "silk": Method("细线塑形", "以轻重有别的弧线勾勒形体，转折处收细。顺轮廓的疏密排笔让亮面透出底色。","arc",1.24,0.65,0.83,1.21,0.72,0.36,0.74),
    "haze": Method("湿墨点苔", "用宽笔淡墨晕开远处，以提按分明的湿笔搭起近景，浓墨短点聚在转折处，空白连成气脉。","wash",0.9,1.35,1.11,1.31,1.15,0.68,0.82),
    "thread": Method("干笔积皴", "把侧锋拖成疏密相间的细长皴线，逐层积墨，近处加深，远处断开露出纸白。","dry",1.48,0.6,0.8,0.7,0.84,0.08,0.6),
    "mist": Method("淡墨留白", "以细而平缓的横笔分出层次，淡墨之间留大片纸白，局部用干笔斜挑。","level",1.39,0.71,1.21,0.55,0.68,0.43,0.59),
    "pool": Method("湿接与重笔", "让冷暖水色趁湿交融，干透后用果断的宽笔切出光影。转折处留一两道干净的纸白。","wash",1.18,1.34,1.06,0.43,1.19,0.75,1.14),
    "shore": Method("横洗与干擦", "用连贯的透明横洗定下大面，留出明亮负形。半干时横向拖出断续边缘，近景落几笔深色。","level",1.57,0.88,1.04,0.41,0.95,0.31,0.84),
    "bloom": Method("透明细染", "以轻薄浅色分层罩染，贴着外缘用尖笔写细小转折，受光处让纸白自然露出。","arc",0.88,0.76,0.79,0.99,0.84,0.51,0.92),
    "reed": Method("短划与点簇", "让短促的苇笔式排线随物象转向，点簇穿插其间。暗面压重，亮面留出不连续的线头。","cross",0.71,1.31,0.8,1.4,1.05,0.14),
    "draft": Method("透视长线", "用轻而长的直线搭起透视骨架，转折处稍加重，在背光面集中细密的平行排线。","slant",1.52,0.77,0.85,0.17,0.91,0.22),
    "loop": Method("连续弧线", "以连贯而有弹性的长弧概括外形，松开亮面，少量短线收紧结构转折。","arc",1.26,1.15,1.29,1.76,0.93,0.35),
    "dry": Method("断续速写", "用疏落的短线试探形体，沿转折处加密，压笔与提锋交替，刻意断开次要边缘。","dry",0.84,0.91,1.09,0.86,0.86,0.16),
    "block": Method("主版勾线", "用有轻重的清晰主版线统领长轮廓，套色大面保持干净，在前景收紧细小折线。","curve",1.13,1.36,1.06,0.75,1.13,0.12),
    "fade": Method("木版渐层", "以细而断续的墨线连起远近，用透明渐层压出气氛，前景保留少数深色剪影。","curve",1.26,0.72,0.89,1.1,0.73,0.81),
    "grid": Method("横竖分面", "把主要轮廓提炼成不等距的横竖边界。少数深色结构线控制大片浅色和小块重色的平衡。","grid",1.3,1.39,1.15,0.1,1.03,0.17),
    "balance": Method("游线与留白", "用轻细折线穿过半透明色面，以少量墨点和大片留白在主体两侧取得平衡。","cut",0.87,0.59,0.86,0.76,0.84,0.61),
    "cut": Method("斜切色面", "以宽窄不同的斜切面咬合形体，少数硬边压住重心，留出呼吸的负形。","cut",1.19,1.17,1.21,0.14,1.07,0.15),
    "silhouette": Method("整形留白", "从实黑和纸白的关系起稿，用大片连贯剪影建立重心。只在关键处刻出少数亮线。","cut",1.04,1.22,1.05,0.34,1.04,0.46),
    "petals": Method("曲面套色", "让大块弯曲的浅色面围绕主体中心展开，以纤细的弧形留白分开相邻的转面。","curve",1.28,0.71,1.16,1.19,0.71,0.74),
}
# fmt: on

# Catalogue keys, deliberately separate from translated names. Entries with
# similar techniques share a base, then use the individual work's measurements.
SCHOOLS = {
    "impression": {
        "monet": "light",
        "pissarro": "street",
        "renoir": "petal",
        "sargent": "plane",
        "cma-1568": "sky",
        "cma-1759": "slip",
        "cma-1796": "plane",
        "cma-1819": "light",
        "cma-1865": "slip",
    },
    "post": {
        "gogh": "current",
        "cezanne": "build",
        "cma-1816": "dots",
        "cma-1776": "flat",
        "cma-1733": "mosaic",
        "cma-1748": "petal",
        "cma-3246": "mosaic",
    },
    "watercolor": {
        "sargent": "pool",
        "homer": "shore",
        "cezanne": "build",
        "gogh": "shore",
        "pissarro": "slip",
        "cma-11654": "bloom",
        "cma-11930": "silk",
        "cma-12110": "shore",
        "cma-1310": "bloom",
        "cma-1865": "petal",
        "cma-3179": "build",
        "cma-3246": "mosaic",
        "cma-3989": "pool",
        "cma-68798": "bloom",
    },
    "ink": {
        "shi": "haze",
        "wang": "thread",
        "min": "bloom",
        "wang-collab": "silk",
        "cma-11204": "thread",
        "cma-23575": "bloom",
        "cma-23580": "mist",
        "cma-6274": "silk",
        "cma-6341": "mist",
    },
    "baroque": {
        "rem": "gold",
        "rem-studio": "gold",
        "rubens": "glaze",
        "vermeer": "pearl",
        "canaletto": "silk",
        "hondius": "silk",
        "huls": "pin",
        "kalf": "pin",
        "cma-2394": "pin",
        "cma-2397": "gold",
        "cma-2443": "glaze",
        "cma-2653": "pearl",
        "cma-2656": "gold",
        "cma-2791": "pin",
        "cma-60577": "pearl",
    },
    "renaissance": {
        "botticelli": "silk",
        "bruegel": "pin",
        "massys": "glaze",
        "titian-studio": "slip",
        "cma-11617": "silk",
        "cma-4584": "glaze",
        "cma-68231": "silk",
    },
    "pen": {
        "gogh": "reed",
        "canaletto": "draft",
        "mondrian": "draft",
        "pissarro": "dry",
        "rem": "dry",
        "renoir": "loop",
        "sargent": "draft",
        "cma-13751": "loop",
        "cma-1582": "reed",
        "cma-1759": "dry",
        "cma-1776": "loop",
        "cma-1796": "loop",
        "cma-27657": "draft",
        "cma-3005": "reed",
        "cma-3330": "dry",
        "cma-3995": "loop",
    },
    "ukiyo": {
        "hokusai": "block",
        "hiro": "fade",
        "cma-23355": "block",
        "cma-35861": "fade",
    },
    "bauhaus": {"klee": "balance"},
    "abstract": {
        "klee": "balance",
        "mondrian": "grid",
        "dickinson": "cut",
        "cma-34885": "cut",
        "cma-715332": "cut",
    },
    "modern": {
        "homer": "silhouette",
        "kaufman": "grid",
        "mondrian": "grid",
        "cma-23828": "silhouette",
        "cma-26284": "grid",
        "cma-3005": "cut",
        "cma-3228": "petals",
        "cma-3330": "silhouette",
    },
}


def profile(work, features):
    key = SCHOOLS.get(work["style"], {}).get(work["artistId"])
    if key is None:
        return None
    method = asdict(METHODS[key])
    # Bound these corrections. Photographic reproductions also contain grain,
    # paper texture and compression, so they cannot identify individual strokes.
    marks = features.get("marks", {})
    grain = min(0.14, max(-0.14, (marks.get("fine", 0.43) - 0.43) * 0.95))
    alignment = min(0.16, max(-0.16, (marks.get("coherence", 0.4) - 0.4) * 0.7))
    for field, ratio in (
        ("width", 1 - grain),
        ("length", 1 + alignment),
        ("spacing", 1 - grain * 0.7),
    ):
        method[field] = round(method[field] * ratio, 3)
    return method
