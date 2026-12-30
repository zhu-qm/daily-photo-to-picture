"""Quotes are selected by id and never synthesized or translated."""

import json

ZH = "https://zh.wikisource.org/zh-hans/"
FR = "https://fr.wikisource.org/wiki/Le_Bestiaire,_ou_Cortège_d’Orphée/"
JP = "https://ja.wikisource.org/wiki/芭蕉俳句全集"
# id, language, author, title, excerpt, source, scene keywords, wider mood keywords
ROWS = [
    (
        "autumn",
        "zh",
        "王维",
        "山居秋暝",
        "空山新雨后，\n天气晚来秋。",
        ZH + "山居秋暝",
        "山峰 远山 云雾 雨 秋天 山林",
        "宁静 清冷 自然",
    ),
    (
        "valley",
        "zh",
        "王维",
        "鸟鸣涧",
        "人闲桂花落，\n夜静春山空。",
        ZH + "鳥鳴澗",
        "夜晚 山林 月亮 春天 花卉",
        "宁静 自然",
    ),
    (
        "deer",
        "zh",
        "王维",
        "鹿柴",
        "返景入深林，\n复照青苔上。",
        ZH + "鹿柴_(王維)",
        "树木 山林 松树 侧光 夕阳",
        "宁静 自然 暖光",
    ),
    (
        "lake",
        "zh",
        "刘禹锡",
        "望洞庭",
        "湖光秋月两相和，\n潭面无风镜未磨。",
        ZH + "望洞庭",
        "水面 湖水 月亮 倒影 秋天",
        "宁静 自然",
    ),
    (
        "sea",
        "zh",
        "张九龄",
        "望月怀远",
        "海上生明月，\n天涯共此时。",
        ZH + "望月懷遠",
        "月亮 大海 夜晚 海岸",
        "思念 清冷",
    ),
    (
        "river",
        "zh",
        "李白",
        "早发白帝城",
        "两岸猿声啼不住，\n轻舟已过万重山。",
        ZH + "早發白帝城",
        "江河 船 山峰 旅行",
        "动势 明亮",
    ),
    (
        "city",
        "zh",
        "王勃",
        "送杜少府之任蜀州",
        "海内存知己，\n天涯若比邻。",
        ZH + "送杜少府之任蜀州",
        "合照 朋友 人群 人物 城市 天际线 旅行",
        "思念 温暖",
    ),
    (
        "home",
        "zh",
        "杜甫",
        "客至",
        "花径不曾缘客扫，\n蓬门今始为君开。",
        ZH + "客至",
        "房屋 建筑 街道 庭院 窗户 花园",
        "温暖 宁静",
    ),
    (
        "flower",
        "zh",
        "杜甫",
        "江畔独步寻花七绝句·其六",
        "黄四娘家花满蹊，\n千朵万朵压枝低。",
        ZH + "江畔獨步尋花七絕句",
        "花卉 花束 春天 花园",
        "明亮 自然",
    ),
    (
        "food",
        "zh",
        "孟浩然",
        "过故人庄",
        "开筵面场圃，\n把酒话桑麻。",
        ZH + "過故人莊",
        "美食 桌面 餐具 水果 朋友 乡野",
        "温暖 室内",
    ),
    (
        "spring",
        "zh",
        "杜甫",
        "绝句二首·其一",
        "泥融飞燕子，\n沙暖睡鸳鸯。",
        ZH + "絕句（遲日江山麗）",
        "动物 鸟 阳光 春天",
        "宁静 温暖",
    ),
    (
        "snow",
        "zh",
        "白居易",
        "问刘十九",
        "晚来天欲雪，\n能饮一杯无？",
        ZH + "問劉十九",
        "冬季 雪 室内 杯子 夜晚 静物",
        "温暖 暗调",
    ),
    (
        "fog",
        "en",
        "Carl Sandburg",
        "Fog",
        "The fog comes\non little cat feet.",
        "https://poets.org/poem/fog",
        "城市 天际线 云雾 猫 宠物",
        "清冷 宁静",
    ),
    (
        "eagle",
        "en",
        "Alfred, Lord Tennyson",
        "The Eagle",
        "He clasps the crag with crooked hands;\nClose to the sun in lonely lands,",
        "https://en.wikisource.org/wiki/The_Eagle_(Tennyson)",
        "山峰 海岸 鸟 山崖 大海",
        "动势 清冷",
    ),
    (
        "joy",
        "en",
        "William Blake",
        "Eternity",
        "But he who kisses the joy as it flies\nLives in eternity's sunrise.",
        "https://en.wikisource.org/wiki/Eternity_(Blake)",
        "日出 阳光 人物 合照 花卉 家庭",
        "温暖 明亮",
    ),
    (
        "cat",
        "fr",
        "Guillaume Apollinaire",
        "Le Chat",
        "Un chat passant parmi les livres,\nDes amis en toute saison",
        FR + "Le_Chat",
        "猫 宠物 朋友 室内 书 静物",
        "温暖 宁静",
    ),
    (
        "pond",
        "fr",
        "Guillaume Apollinaire",
        "La Carpe",
        "Dans vos viviers, dans vos étangs,\nCarpes, que vous vivez longtemps !",
        FR + "La_Carpe",
        "湖水 池塘 水面 倒影 鱼",
        "自然 宁静",
    ),
    (
        "butterfly",
        "fr",
        "Guillaume Apollinaire",
        "La Chenille",
        "La chenille en peinant sans cesse\nDevient le riche papillon.",
        FR + "La_Chenille",
        "花卉 蝴蝶 花园 树木 春天",
        "明亮 自然",
    ),
    (
        "frog",
        "ja",
        "松尾芭蕉",
        "芭蕉俳句全集",
        "古池や蛙とびこむ水の音",
        JP,
        "水面 湖水 池塘 倒影",
        "宁静 自然",
    ),
    (
        "rock",
        "ja",
        "松尾芭蕉",
        "芭蕉俳句全集",
        "閑さや岩にしみ入るせみの聲",
        JP,
        "山峰 夏天 山林 树木",
        "宁静 自然",
    ),
    (
        "plum",
        "ja",
        "松尾芭蕉",
        "芭蕉俳句全集",
        "梅が香にのつと日の出る山路哉",
        JP,
        "日出 阳光 花卉 山峰 春天",
        "温暖 明亮",
    ),
    (
        "road",
        "ja",
        "松尾芭蕉",
        "芭蕉俳句全集",
        "茶の花や人里ちかき山路哉",
        JP,
        "房屋 街道 乡野 山林 花卉 旅行",
        "温暖 自然",
    ),
]
POEMS = [
    {
        "id": key,
        "lang": language,
        "author": author,
        "title": title,
        "verse": verse,
        "link": link,
        "tags": tags.split(),
        "mood": mood.split(),
    }
    for key, language, author, title, verse, link, tags, mood in ROWS
]


def select_poems(db, tags, language):
    items = [
        json.loads(r[0])
        for r in db.execute(
            "SELECT info FROM poems WHERE lang=? OR ?='auto' ORDER BY rowid",
            (language, language),
        )
    ]
    exact, broad = [], []
    for item in items:
        score = len(tags.intersection(item["tags"]))
        mood = len(tags.intersection(item["mood"]))
        if score:
            exact.append((score * 4 + mood, item))
        elif mood:
            broad.append((mood, item))
    ordered = sorted(exact or broad, key=lambda pair: -pair[0])
    return {
        "poems": [p["id"] for _, p in ordered],
        "broadened": not exact and bool(broad),
    }
