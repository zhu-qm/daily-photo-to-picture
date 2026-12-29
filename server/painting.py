"""Shared art direction for image edits and the downloadable reference set."""

from .catalog import STYLES

IMPASTO = (
    "十九世纪末印象派外光油画，现场直接画法。先在暖灰亚麻布上铺大块冷暖底色，"
    "再用饱蘸两色的平头猪鬃笔湿画湿，粗细、长短、压力随机随形。厚颜料相互挤压，"
    "高光处有刮刀拖过的断边、笔腹压平的色片和收笔时微微隆起的油彩脊。暗部薄，亮部厚。"
    "形体在缩略图里也应由大胆、有方向的色块组成。保留安静的大色面，只在视觉中心落少量锐利亮笔。"
    "若有水面，用宽窄不一的水平断笔画天光与倒影。云和山体用斜向宽笔，树丛用成组的深浅色团。"
    "建筑只画主要体面和透视，用垂直拖笔塑造楼身，零星的亮色点出窗户，省略逐格排列的窗框。"
)
MEDIA = {
    "impression": "户外直接油画。短而不规则的色笔并置，日光处饱蘸颜料，阴影透出冷色。水面横笔、建筑竖笔，边缘在空气中时隐时现。",
    "post": "后印象派油画。沿着各物体的体积转折组织独立的笔群，方向有节奏地变化，暗部以色彩构成，亮部留有清晰的颜料峰。",
    "modern": "现代主义版画。先归纳剪影与大面积明暗，刻痕顺结构行进，纸白与实黑彼此穿插，保留手工印刷的缺口。",
    "ink": "在生宣上以笔墨重新造型。大面积留纸白，从淡墨积染到干笔皴擦，焦墨只点醒近景，笔锋有飞白与渗化。不要灰度照片或油彩凸纹。",
    "baroque": "以原作的媒材为准。受光处集中清晰笔锋，把暗部概括为相连的大形，阴影边缘融入背景，质感由运笔轻重区分。",
    "renaissance": "以素描确立比例，薄薄罩染出体积，以柔和的轮廓转折和精细的局部排笔塑形。不要粗厚的刮刀痕。",
    "ukiyo": "先以有粗细和顿挫的主版墨线造型，再用有限套色版平涂，远景用手工木版渐层，保留纸白和细微木纹。",
    "bauhaus": "依原作媒材提炼点、线、面，物体重组为相互制衡的几何形状。用色块的边界和留空组织空间。",
    "abstract": "根据原物的边界划分相互咬合的几何平面，用色块的比例与冷暖构成空间，避开机械的像素马赛克。",
    "retro": "重新设计成复古未来主义丝网印刷插画。提炼物体剪影，以套色、半调和流线区分体积与景深。",
    "impasto": IMPASTO,
}


def art_direction(work, style):
    parts = []
    if work:
        parts.append(
            f"第二张图仅为画法参考。想象{work['author']}在《{work['title']}》"
            f"（{work['date']}，{work['movement']}）的创作时期来到第一张图的现场。"
            f"观察其用色、笔触尺度、边缘和疏密关系。{work['brush']}"
            "只迁移画法，不移植参考画里的景物、构图、人物、题字或画框。"
        )
    if style in STYLES:
        parts.append(STYLES[style][0] + "。" + STYLES[style][2])
    parts.append(MEDIA[style])
    return "\n".join(parts)


def repaint_prompt(work, style):
    return "\n".join(
        (
            (
                "从空白画面起稿，完成一幅独立的手绘作品。第一张照片是唯一的取景依据。"
                "沿用照片的横竖比例、取景边界、地平线、透视与主体位置。保留人物身份、神态、姿势，"
                "保留主要物体、动物的数量、比例及现代场景中的真实物件。保持光向和时刻。"
            ),
            art_direction(work, style),
            (
                "先把前、中、远景归纳为几组明暗大形，再按不同物体的结构重新铺色与造型。"
                "天空、背景、主体、边缘都须从头画过。省去镜头记录的碎细节，明暗交界有虚实，"
                "只在关键识别点用细笔。每处纹理都来自其所在的笔画。"
                "禁止保留摄影底层、套滤镜、给照片描边、全图覆盖相同肌理或等距笔刷。"
                "画作铺满画幅。只输出一张成画，不添加文字、签名、相框、边距、对照图或新物件。"
            ),
        )
    )


def canvas_size(photo, model):
    # Keep the composition even when the reference has a different aspect ratio.
    if model != "gpt-image-2":
        return "auto"
    w, h = photo.size
    short = max(512, 16 * round(96 * min(w, h) / max(w, h)))
    return f"1536x{short}" if w >= h else f"{short}x1536"
