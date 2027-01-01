"""Curator notes and style recipes, keyed by stable museum object numbers."""

import hashlib
import json
import sqlite3
from pathlib import Path

from .brushwork import profile

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "public" / "art"
INDEX = ROOT / "server" / "art-features.json"
# name, display artwork, default treatment
STYLES = {
    "impression": (
        "印象派",
        95272,
        "保留轮廓比例。短而分离的色笔并置冷暖，捕捉空气和瞬间光色。",
    ),
    "ink": (
        "中式水墨",
        142579,
        "山石用干笔皴擦，远景水墨淡出，纸色留白，主体用焦墨落笔。",
    ),
    "renaissance": (
        "文艺复兴",
        144966,
        "严谨透视与准确造型，薄罩染，细腻的明暗过渡，保留服饰与表情。",
    ),
    "baroque": (
        "巴洛克",
        437394,
        "暖褐暗部透明，集中光源照亮主体，亮部略有厚涂，强化明暗层次。",
    ),
    "ukiyo": (
        "浮世绘",
        45434,
        "稳健墨线和平涂套色，有限的矿物色与木版渐层，不加落款。",
    ),
    "bauhaus": (
        "包豪斯",
        "bauhaus",
        "将物体概括为相交的几何色面，平衡线、面和原色，保留主体位置。",
    ),
    "abstract": (
        "几何抽象",
        143278,
        "在原有轮廓内提炼几何形，非对称节奏与色块关系，保留整体构图。",
    ),
    "retro": (
        "复古未来",
        "retro",
        "复古科幻印刷插画，珊瑚橙与冷青对比，丝网颗粒与流线，保留原有物体。",
    ),
    "impasto": (
        "厚涂油画",
        436535,
        "用厚重色片转折形体，刮刀与平头笔交替，颜料脊在光下起伏。",
    ),
    "watercolor": (
        "水彩",
        12150,
        "利用纸白表现亮部，透明色层由淡入深，湿画晕开远景，干笔收束近景。",
    ),
    "pen": (
        "钢笔速写",
        336318,
        "用有轻重和断续的墨线提炼结构，转折处交叉排线，亮部大面积留白。",
    ),
}


def compatible(style, work):
    """A painting may supply a technique as well as a historical movement."""
    if style == "impasto":
        if work["style"] not in ("impression", "post"):
            return False
        # New records carry the actual medium, including pastels and prints.
        if "technique" in work:
            return work["type"] == "Painting" and "oil" in work["technique"].lower()
        return work["type"] != "Drawing"
    return style in ("auto", work["style"])


# Artist biographies are original short summaries. The museum record carries original attribution.
AUTHORS = {
    "sargent": (
        "约翰·辛格·萨金特",
        "美国画家。他用水彩记录旅途中的山谷、水面与建筑，常用纸白和透明色层之间的明暗反差表现日光。",
    ),
    "homer": (
        "温斯洛·霍默",
        "美国画家，以海岸和户外生活为创作题材。在百慕大的水彩中，他用大面积的冷暖色块衬托明亮的屋舍与植物。",
    ),
    "pissarro": (
        "卡米耶·毕沙罗",
        "法国印象派画家。1897 年，他在巴黎的旅馆窗口俯瞰蒙马特大道，反复画下街道在不同天气与光线里的变化。",
    ),
    "monet": (
        "克劳德·莫奈",
        "法国印象派画家。他在不同时刻反复画同一处风景，观察光线如何改变颜色与轮廓。吉维尼的池塘是他晚年的重要主题。",
    ),
    "gogh": (
        "文森特·梵高",
        "荷兰后印象派画家。在法国南部生活时，他常用有方向的厚重色笔，把麦田、柏树和天空画成起伏的节奏。",
    ),
    "renoir": (
        "皮埃尔-奥古斯特·雷诺阿",
        "法国印象派画家，常画日常生活和人物，用闪烁的光斑与温暖的肤色传达亲密感。",
    ),
    "shi": (
        "石涛",
        "清初画家，原名朱若极。山游经历和对自然的直接观察，让他的山水在浓淡、干湿之间富于变化。",
    ),
    "wang": (
        "王翚",
        "清初山水画家，号石谷，清初四王之一。他融会历代山水技法，尤其善于组织层层展开的远山和林木。",
    ),
    "hokusai": (
        "葛饰北斋",
        "日本江户时代浮世绘画师。《富岳三十六景》以不同地点、季节和观看距离呈现富士山。",
    ),
    "hiro": (
        "歌川广重",
        "日本江户时代浮世绘画师。他记录驿站、江河与旅人，常让风雪和骤雨成为构图的重要部分。",
    ),
    "rem": (
        "伦勃朗",
        "荷兰画家、版画家。肖像和历史画中，明亮的厚涂与透明的暗部让人物从背景中浮现。",
    ),
    "vermeer": (
        "约翰内斯·维米尔",
        "荷兰代尔夫特画家。他将日常室内场景组织成安静的几何关系，善于描绘窗边的光。",
    ),
    "klee": (
        "保罗·克利",
        "出生于瑞士的艺术家，曾在包豪斯任教。他把细线、符号、透明色层与音乐般的节奏结合起来。",
    ),
    "mondrian": (
        "皮特·蒙德里安",
        "荷兰画家，风格派的重要成员。从早期风景画逐渐转向以水平线、垂直线和原色构成的抽象绘画。",
    ),
    "rubens": (
        "彼得·保罗·鲁本斯",
        "佛兰德斯巴洛克画家，活跃于安特卫普。肖像中细腻的肌肤和松动的衣饰笔触形成对照。",
    ),
    "botticelli": (
        "桑德罗·波提切利",
        "意大利文艺复兴时期佛罗伦萨画家。他用绵长的曲线组织人物、头发与衣纹。",
    ),
    "bruegel": (
        "老彼得·勃鲁盖尔",
        "尼德兰文艺复兴画家。广阔的风景、劳作的人群和季节变化共同构成他的乡村叙事。",
    ),
    "massys": (
        "昆廷·马西斯",
        "尼德兰画家，活跃于安特卫普。肖像重视五官造型、服装材质及细微的光影。",
    ),
    "cezanne": (
        "保罗·塞尚",
        "法国后印象派画家。他反复描绘静物与普罗旺斯的山峦，通过相邻色块塑造体积。",
    ),
    "canaletto": (
        "卡纳莱托",
        "威尼斯画家，以城市景观闻名。他细察建筑透视，将运河、水光和人物置于清晰的空间秩序中。",
    ),
    "dickinson": (
        "普雷斯顿·迪金森",
        "美国现代主义画家，以精确主义的几何结构描绘工业景观和日常静物。",
    ),
    "min": (
        "闵贞",
        "清代画家，擅长人物和花鸟。他以疏密不同的线条和墨色描摹动物的神态。",
    ),
    "kalf": (
        "威廉·卡尔夫",
        "荷兰静物画家，善于以低调背景衬托玻璃、陶瓷和果实的不同反光。",
    ),
    "hondius": (
        "亚伯拉罕·洪迪乌斯",
        "荷兰画家，后在英国生活。他擅长以生动的姿态和光影描绘动物。",
    ),
    "huls": (
        "雅各布·范·胡尔斯东克",
        "佛兰德斯静物画家，活跃于安特卫普。精细的轮廓与高光让果实和餐桌器物各具质感。",
    ),
    "kaufman": (
        "埃德温·考夫曼",
        "美国艺术家。这幅二十世纪早期的城市作品以建筑群的轮廓表现现代都市的尺度。",
    ),
}
# Automatic search includes adjacent movements. Manual search only uses the listed movement.
NOTES = {
    12460: (
        "sargent",
        "威尼斯",
        "watercolor",
        "城市 街道 建筑 水面 倒影 房屋 暖光",
        "先让赭黄与冷灰在湿纸上交融，干后用深色立起门洞，水面用几笔横色带出反光。",
    ),
    12150: (
        "sargent",
        "多洛米蒂山谷",
        "watercolor",
        "远山 山峰 自然 天空 云 山林 阳光",
        "以通透的淡紫铺开山雾，留纸白作云，蓝绿湿色衔接草坡，近景用较干的笔尖加深。",
    ),
    12265: (
        "sargent",
        "湖上帆船",
        "watercolor",
        "湖水 水面 船 远山 倒影 宁静",
        "用极淡的平涂分开天水，远岸层层淡出，让船帆与水中倒影在留白间相接。",
    ),
    12064: (
        "sargent",
        "男子肖像",
        "watercolor",
        "人物 人像 正面 室内",
        "深色背景反衬亮面，淡洗五官转折，在眼角与领口用小笔收形。",
    ),
    11121: (
        "homer",
        "百慕大的花园与平房",
        "watercolor",
        "花卉 花园 海岸 大海 房屋 树木 明亮",
        "远海用连贯透明的蓝色铺洗，屋顶以纸白露出，近处把叶片归成深绿团块，最后点出红花。",
    ),
    336318: (
        "gogh",
        "圣玛丽镇的街道",
        "pen",
        "城市 街道 建筑 房屋 透视 树木 线条",
        "参考苇笔和羽毛笔的疏密，用长线立起屋墙，短排线转折屋顶，弧线与点簇疏密交替。",
    ),
    335537: (
        "gogh",
        "麦田",
        "pen",
        "麦田 自然 乡野 树木 天空 远山 阳光",
        "借鉴苇笔短弧与点群，前景排线顺势转弯，远景以稀疏的短划与留白推远。",
    ),
    335536: (
        "gogh",
        "祖阿夫兵",
        "pen",
        "人物 人像 侧脸 线条",
        "只借鉴原作的笔墨部分，以有停顿的长线定外形，眼鼻落笔肯定，转折处用短线组织体积。",
    ),
    136510: (
        "monet",
        "睡莲",
        "impression",
        "池塘 湖水 倒影 睡莲 水面 花卉 自然 宁静",
        "用横向短笔碎开天光，蓝紫底色间点入浅绿和粉白。",
    ),
    135382: (
        "monet",
        "红围巾",
        "impression",
        "人物 窗户 雪 冬季 侧光 红色",
        "薄涂冷灰帘幕，轮廓轻软，小面积暖色作为视线落点。",
    ),
    125234: (
        "monet",
        "普尔维尔的低潮",
        "impression",
        "大海 海岸 山崖 海滩 天空 水面 倒影 自然 宁静",
        "细密的横笔铺开蓝色水纹，暖色反光在平行短笔间跳动。",
    ),
    95272: (
        "monet",
        "昂蒂布的园丁小屋",
        "impression",
        "花卉 房屋 花园 树木 春天 阳光 自然 明亮",
        "斜向碎笔交叠出粉橙与青蓝，在叶隙间留下细碎天光。",
    ),
    130391: (
        "monet",
        "春花",
        "impression",
        "花卉 花瓶 静物 室内 花束",
        "用深色托住花束，大笔分出花团，在瓣缘点亮。",
    ),
    111702: (
        "canaletto",
        "泻湖边的宫殿庭院",
        "baroque",
        "建筑 城市 街道 桥 拱门 透视",
        "细线勾勒立面与透视，灰褐淡洗中提亮石材的边缘。",
    ),
    126086: (
        "hiro",
        "庄野白雨",
        "ukiyo",
        "雨 街道 行人 树木 山林 风 旅行",
        "用短小弧线定人物姿态，倾斜平行线与灰色渐层交织。",
    ),
    111654: (
        "hokusai",
        "凯风快晴",
        "ukiyo",
        "山峰 天空 云 日出 自然 红色",
        "山体大色面与浅淡的横云对照，轮廓干净，近处点入重复纹样。",
    ),
    45434: (
        "hokusai",
        "神奈川冲浪里",
        "ukiyo",
        "大海 海浪 船 海岸 水面 动势",
        "沿主轮廓铺设蓝色弧线，亮部留纸白，端部拆成细小钩形。",
    ),
    437310: (
        "pissarro",
        "冬晨的蒙马特大道",
        "impression",
        "城市 街道 建筑 透视 行人 冬季",
        "俯瞰的街道由大块冷暖灰面逐渐推远，屋顶用断续的亮笔勾出，立面靠一组组竖笔交代体积。",
    ),
    436535: (
        "gogh",
        "有柏树的麦田",
        "post",
        "麦田 树木 山峰 自然 云 乡野 风 阳光",
        "用起伏的长笔组织云层，短促厚笔铺出金色田野，深绿笔势向上。",
    ),
    437430: (
        "renoir",
        "在海边",
        "impression",
        "人物 人像 侧脸 大海 阳光",
        "薄而细腻的冷暖色笔刻画面部，背景用柔和的蓝绿碎笔。",
    ),
    435809: (
        "bruegel",
        "收割者",
        "renaissance",
        "自然 麦田 树木 乡野 人群 秋天",
        "以细笔分出前景人物和遥远田地，大片赭黄串起不同景深。",
    ),
    437394: (
        "rem",
        "凝望荷马半身像的亚里士多德",
        "baroque",
        "人物 人像 室内 暗调 侧光",
        "深褐薄层中以有厚度的暖光塑造面部、手部和织物。",
    ),
    436528: (
        "gogh",
        "鸢尾花",
        "post",
        "花卉 花瓶 静物 室内 蓝色",
        "青绿底色衬出蓝紫花瓣，弯折长笔贴合每一片叶缘。",
    ),
    435882: (
        "cezanne",
        "苹果与报春花静物",
        "post",
        "静物 花卉 水果 美食 桌面",
        "并排的斜向色块建立体积，果实用暖橙与冷绿分出受光面。",
    ),
    437881: (
        "vermeer",
        "持水壶的年轻女子",
        "baroque",
        "人物 窗户 室内 侧光 桌面 蓝色",
        "左侧柔光穿过蓝与赭的色面，以极小的亮点提示材质。",
    ),
    436986: (
        "massys",
        "女子肖像",
        "renaissance",
        "人物 人像 正面 室内",
        "薄层描绘肤色，轮廓沉静，对织物与皮肤采用不同清晰度。",
    ),
    136592: (
        "klee",
        "走钢丝的人",
        "bauhaus",
        "人物 线条 几何 动势",
        "细线交错构成平衡关系，在透明的粉褐色层上保留轻盈黑点。",
    ),
    137078: (
        "klee",
        "带圆点的画",
        "abstract",
        "线条 几何 圆点 黑白",
        "以点和游走的细线提炼轮廓，用留白保持节奏。",
    ),
    125247: (
        "rubens",
        "伊莎贝拉·布兰特肖像",
        "baroque",
        "人物 人像 侧脸 暖光",
        "面部使用轻薄过渡，在衣领处用疏密相间的亮色短笔。",
    ),
    143278: (
        "mondrian",
        "红、黄、蓝的构成",
        "abstract",
        "几何 线条 方格 原色",
        "黑色横竖线形成不对称间隔，大面积浅色间配置少量原色。",
    ),
    144966: (
        "botticelli",
        "圣母子与幼年施洗者约翰",
        "renaissance",
        "人物 合照 家庭 人群 孩子",
        "弧形轮廓环抱人物，细笔描出衣褶，面部柔和渐变。",
    ),
    142579: (
        "shi",
        "秦淮忆游图册",
        "ink",
        "山峰 远山 松树 山林 自然 云雾",
        "以淡赭勾出山势，湿墨晕染沟壑，浓墨点苔，远处留空。",
    ),
    131335: (
        "shi",
        "江南春霭",
        "ink",
        "湖水 云雾 山峰 远山 江河 倒影 春天 自然 宁静",
        "远山浅墨如雾，近树干笔点簇，以纸白留出水气。",
    ),
    130940: (
        "wang",
        "高竹远山图",
        "ink",
        "山林 树木 竹子 远山 自然",
        "纤细干笔铺叠坡石，重墨在前，淡墨退远。",
    ),
    159731: (
        "wang",
        "高松堂图",
        "ink",
        "树木 松树 房屋 庭院 山林",
        "细笔叠加松枝与山石，用淡墨连起前后景，保持空间疏朗。",
    ),
    93239: (
        "dickinson",
        "静物",
        "abstract",
        "静物 餐具 室内 几何 桌面",
        "以斜切色面表现器皿折光，深色轮廓统合物件。",
    ),
    122737: (
        "kaufman",
        "天际线",
        "modern",
        "建筑 城市 天际线 高楼 线条",
        "以高低交错的明暗块面简化城市天际线，突出建筑竖线。",
    ),
    127235: (
        "renoir",
        "乡村女孩与狗",
        "impression",
        "狗 宠物 人物 田野 阳光",
        "蓬松暖色小笔触塑造毛发，在人物周围交织草地的反光。",
    ),
    138359: (
        "kalf",
        "酒杯与一碗水果",
        "baroque",
        "水果 美食 餐具 静物 玻璃 暗调",
        "暗背景中用精细高光点出器物，厚实暖色塑造果皮。",
    ),
    149770: (
        "hondius",
        "猴子与猫",
        "baroque",
        "宠物 猫 动物 室内 暗调",
        "顺着皮毛方向画细碎的暖色，靠明暗转折表现动作。",
    ),
    152829: (
        "min",
        "猫蝶图",
        "ink",
        "猫 宠物 动物 蝴蝶 花园",
        "湿墨分染毛色，细线刻画须爪和眼睛，大块留白。",
    ),
    315934: (
        "huls",
        "肉、鱼、蔬果静物",
        "baroque",
        "美食 水果 桌面 餐具 蔬菜 静物",
        "以细小亮点刻画食材肌理，暖褐暗面区分相邻物件。",
    ),
}


# Editorial metadata is separate from the museum's record and license.
def _extend_catalog():
    curated = json.loads((ROOT / "server/curation.json").read_text("utf-8"))
    notes = {int(k): tuple(v) for k, v in curated["notes"].items()}
    if AUTHORS.keys() & curated["authors"].keys() or NOTES.keys() & notes.keys():
        raise ValueError("馆藏或作者编号重复")
    AUTHORS.update(curated["authors"])
    NOTES.update(notes)


_extend_catalog()
EXTRA = {"post": "后印象派", "modern": "现代艺术"}


def artworks():
    for item in json.loads((ROOT / "server/sources.json").read_text("utf-8-sig")):
        key = item["id"]
        artist_id, title, style, tags, brush = NOTES[key]
        name, bio = AUTHORS[artist_id]
        assert item["license"] == "CC0" and (ART / f"{key}.jpg").exists()
        yield {
            **item,
            "original": item["title"],
            "title": title,
            "style": style,
            "movement": (EXTRA.get(style) or STYLES[style][0])
            + ("技法参考" if "technique" in item else ""),
            "tags": tags.split(),
            "brush": brush,
            "author": name,
            "bio": bio,
            "artistId": artist_id,
            "museum": "大都会艺术博物馆"
            if "metmuseum" in item["image"]
            else "克利夫兰艺术博物馆",
            "src": f"/art/{key}.jpg",
        }


def catalog_db(poems, feature):
    # Rebuild reproducibly from the shipped public dataset. No user images in this database.
    db = sqlite3.connect(":memory:", check_same_thread=False)
    db.execute(
        "CREATE TABLE works (id INTEGER PRIMARY KEY, style TEXT, info TEXT, visual TEXT)"
    )
    db.execute("CREATE TABLE poems (id TEXT PRIMARY KEY, lang TEXT, info TEXT)")
    # Look up only exact image bytes. Missing or new art works even before
    # rebuilding the index, at the cost of one image decode.
    index = json.loads(INDEX.read_text("utf8")) if INDEX.exists() else {}
    for work in artworks():
        path = ART / f"{work['id']}.jpg"
        v = index.get(hashlib.sha256(path.read_bytes()).hexdigest()) or feature(path)
        work["brushwork"] = profile(work, v)
        db.execute(
            "INSERT INTO works VALUES (?,?,?,?)",
            (work["id"], work["style"], json.dumps(work), json.dumps(v)),
        )
    for poem in poems:
        db.execute(
            "INSERT INTO poems VALUES (?,?,?)",
            (poem["id"], poem["lang"], json.dumps(poem)),
        )
    db.commit()
    return db
